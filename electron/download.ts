import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { writeAtomic } from "./paths";

/** Parsed JSON from Mojang or Fabric. Shape is checked where it is used. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

/** One file to fetch. With `sha1` set, the bytes must match or the file is rejected. */
export interface Job {
  url: string;
  path: string;
  sha1: string | null;
}

/** A library on the class path, with the key used to drop duplicates. */
export interface Lib {
  key: string;
  path: string;
}

/** Progress callback: stage name, files done, files total. */
export type Emit = (stage: string, done: number, total: number) => void;

const USER_AGENT = "Ladope/0.1 (+https://github.com/darkness22s/ladope)";
const WORKERS = 8;

export function sha1Hex(bytes: Uint8Array): string {
  return createHash("sha1").update(bytes).digest("hex");
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Downloads a URL, retrying up to three times. */
export async function getBytes(url: string): Promise<Buffer> {
  let lastErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = `${url}: ${String(err)}`;
      await sleep(500 * attempt);
    }
  }
  throw new Error(lastErr);
}

export async function getJson(url: string): Promise<Json> {
  const bytes = await getBytes(url);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch (err) {
    throw new Error(`${url}: ${String(err)}`);
  }
}

/** Makes sure the file exists and matches its SHA-1. Existing good files are not downloaded again. */
export async function ensureFile(job: Job): Promise<void> {
  try {
    const existing = await fs.readFile(job.path);
    if (job.sha1 === null || sha1Hex(existing) === job.sha1) return;
  } catch {
    // Missing or unreadable: download it below.
  }
  const bytes = await getBytes(job.url);
  if (job.sha1 !== null) {
    const got = sha1Hex(bytes);
    if (got !== job.sha1) throw new Error(`checksum mismatch for ${job.url} (got ${got})`);
  }
  await writeAtomic(job.path, bytes);
}

/** Runs `ensureFile` on every job across 8 workers, each handling one contiguous chunk. */
export async function fetchAll(
  jobs: Job[],
  progress: (done: number, total: number) => void,
): Promise<void> {
  const total = jobs.length;
  if (total === 0) return;
  let done = 0;
  const chunk = Math.ceil(total / WORKERS);
  const workers: Promise<void>[] = [];
  for (let start = 0; start < total; start += chunk) {
    const part = jobs.slice(start, start + chunk);
    workers.push(
      (async () => {
        for (const job of part) {
          await ensureFile(job);
          done += 1;
          progress(done, total);
        }
      })(),
    );
  }
  const results = await Promise.allSettled(workers);
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

/** Converts a Maven coordinate like `g:a:v[:classifier]` to its repository path. */
export function mavenPath(name: string): string | null {
  const parts = name.split(":");
  if (parts.length < 3) return null;
  const [group, artifact, version, classifier] = parts;
  const file =
    classifier !== undefined
      ? `${artifact}-${version}-${classifier}.jar`
      : `${artifact}-${version}.jar`;
  return `${group.replace(/\./g, "/")}/${artifact}/${version}/${file}`;
}

/** `group:artifact` key, used to drop duplicate libraries on the class path. */
export function gaKey(name: string): string {
  return name.split(":").slice(0, 2).join(":");
}

/**
 * Evaluates Mojang-style `rules`. Missing rules allow. The last matching rule wins.
 * Only Windows is supported, and feature-gated rules never match.
 */
export function rulesAllow(rules: Json): boolean {
  if (!Array.isArray(rules)) return true;
  let allowed = false;
  for (const entry of rules) {
    const rule: Json = typeof entry === "object" && entry !== null ? entry : {};
    if ("features" in rule) continue;
    let matches: boolean;
    if (!("os" in rule)) {
      matches = true;
    } else {
      // We ship 64-bit only, so a rule that names an arch never matches.
      const os: Json = rule.os ?? {};
      matches = os.name === "windows" && !("arch" in os);
    }
    if (matches) allowed = rule.action === "allow";
  }
  return allowed;
}
