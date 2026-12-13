import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export const USER_AGENT = "Ladope/0.1 (desktop launcher)";

/** The subset of `fetch` the core needs. Injected so tests never touch the network. */
export type FetchLike = (url: string) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface DownloadJob {
  url: string;
  path: string;
  /** Expected SHA-1 (hex, any case). Null only where the upstream gives none. */
  sha1: string | null;
}

export type ProgressFn = (done: number, total: number) => void;

export class ChecksumError extends Error {
  readonly code = "CHECKSUM_MISMATCH";
  constructor(
    readonly url: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`checksum mismatch for ${url}: expected ${expected}, got ${actual}`);
  }
}

export function sha1Hex(bytes: Uint8Array): string {
  return createHash("sha1").update(bytes).digest("hex");
}

/** True when the bytes hash to `expected`. Hex case is ignored. */
export function sha1Matches(bytes: Uint8Array, expected: string): boolean {
  return sha1Hex(bytes) === expected.toLowerCase();
}

/** Throws ChecksumError unless the bytes match. A null expectation skips the check. */
export function verifySha1(url: string, bytes: Uint8Array, expected: string | null): void {
  if (expected === null) return;
  const actual = sha1Hex(bytes);
  if (actual !== expected.toLowerCase()) throw new ChecksumError(url, expected, actual);
}

export interface DownloadDeps {
  fetch: FetchLike;
  /** Delay between retries. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Fetches a URL and returns its bytes, retrying transient failures. A checksum mismatch is not retried. */
export async function getBytes(url: string, deps: DownloadDeps): Promise<Buffer> {
  const attempts = deps.attempts ?? 3;
  const sleep = deps.sleep ?? realSleep;
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await deps.fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
      if (attempt < attempts) await sleep(500 * attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`download failed: ${url}`);
}

export async function getJson(url: string, deps: DownloadDeps): Promise<unknown> {
  const bytes = await getBytes(url, deps);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch (err) {
    throw new Error(`${url} is not valid JSON: ${String(err)}`);
  }
}

/**
 * Writes to a uniquely named temp file beside `file`, then renames it over `file`. A crash leaves the old
 * file intact, and two writers of the same path never share (and clobber) one temp file.
 */
export async function writeAtomic(file: string, bytes: Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, bytes, { flag: "wx" });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function existingMatches(file: string, sha1: string | null): Promise<boolean> {
  try {
    const bytes = await fs.readFile(file);
    return sha1 === null ? true : sha1Matches(bytes, sha1);
  } catch {
    return false;
  }
}

/**
 * Makes sure `job.path` exists with the expected SHA-1. A file that already matches is left alone.
 * Otherwise the file is downloaded, checked, and only then written into place.
 * Returns true when bytes were downloaded.
 */
export async function ensureFile(job: DownloadJob, deps: DownloadDeps): Promise<boolean> {
  if (await existingMatches(job.path, job.sha1)) return false;
  const bytes = await getBytes(job.url, deps);
  verifySha1(job.url, bytes, job.sha1);
  await writeAtomic(job.path, bytes);
  return true;
}

/**
 * Runs ensureFile over every job with a fixed number of workers. Stops at the first error.
 * Jobs for the same path are run once: the asset index lists many names that share one object,
 * and two workers writing one file at the same time fail on Windows.
 */
export async function ensureAll(
  allJobs: DownloadJob[],
  deps: DownloadDeps,
  progress: ProgressFn,
  workers = 8,
): Promise<void> {
  const byPath = new Map<string, DownloadJob>();
  for (const job of allJobs) if (!byPath.has(job.path)) byPath.set(job.path, job);
  const jobs = [...byPath.values()];
  let next = 0;
  let done = 0;
  let failure: unknown = null;
  const worker = async (): Promise<void> => {
    while (failure === null && next < jobs.length) {
      const job = jobs[next++];
      try {
        await ensureFile(job, deps);
      } catch (err) {
        failure = err;
        return;
      }
      done++;
      progress(done, jobs.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, () => worker()));
  if (failure !== null) throw failure;
}
