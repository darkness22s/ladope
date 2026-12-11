// Build-time step: downloads every mod jar in pack/default-pack.json into pack/mods/, so the
// installer ships them. Each jar is checked against the manifest's size, SHA-1 and SHA-512 before
// it is written. Any failure exits non-zero and the build stops.
//
// Mods are fetched when they are installable at first launch: not `needsReview`, with a download.
// That is the same set electron/pack.ts installs, including disabled mods (`enabled: false`).
// Entries left out here are printed, never dropped silently.
//
// Usage: node scripts/fetch-default-mods.mjs

import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(ROOT, "pack", "default-pack.json");
const OUT_DIR = path.join(ROOT, "pack", "mods");
const MODRINTH_CDN = "https://cdn.modrinth.com/";
const USER_AGENT = "Ladope/0.1 (+https://github.com/darkness22s/ladope)";
const ATTEMPTS = 3;

const manifest = JSON.parse(await fs.readFile(MANIFEST, "utf8"));
if (manifest.schema !== 1 || !Array.isArray(manifest.entries)) {
  throw new Error("default-pack.json: unsupported schema or no entries list");
}

const mods = manifest.entries.filter((e) => e.kind === "mod");
const wanted = [];
for (const entry of mods) {
  if (entry.needsReview || !entry.download) {
    console.log(`not bundled (needs review or no Modrinth download): ${entry.file}`);
    continue;
  }
  const d = entry.download;
  if (typeof d.url !== "string" || !d.url.startsWith(MODRINTH_CDN)) {
    throw new Error(`${entry.file}: download url is not on the Modrinth CDN`);
  }
  if (!/^[0-9a-f]{40}$/.test(d.sha1) || !/^[0-9a-f]{128}$/.test(d.sha512)) {
    throw new Error(`${entry.file}: sha1 or sha512 is malformed`);
  }
  if (path.basename(entry.file) !== entry.file || entry.file.startsWith(".")) {
    throw new Error(`${entry.file}: file must be a plain file name`);
  }
  wanted.push(entry);
}

const names = new Set(wanted.map((e) => e.file));
if (names.size !== wanted.length) throw new Error("default-pack.json: duplicate mod file names");

const sha = (algo, bytes) => createHash(algo).update(bytes).digest("hex");

async function download(url) {
  let lastErr = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = `${url}: ${String(err)}`;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw new Error(lastErr);
}

await fs.mkdir(OUT_DIR, { recursive: true });

let count = 0;
for (const entry of wanted) {
  const { download: d } = entry;
  const bytes = await download(d.url);
  if (d.size && bytes.length !== d.size) {
    throw new Error(`${entry.file}: size ${bytes.length}, manifest says ${d.size}`);
  }
  const got1 = sha("sha1", bytes);
  if (got1 !== d.sha1) throw new Error(`${entry.file}: sha1 mismatch (got ${got1})`);
  const got512 = sha("sha512", bytes);
  if (got512 !== d.sha512) throw new Error(`${entry.file}: sha512 mismatch (got ${got512})`);

  const target = path.join(OUT_DIR, entry.file);
  const tmp = `${target}.tmp`;
  await fs.writeFile(tmp, bytes);
  await fs.rename(tmp, target);
  count += 1;
  console.log(`bundled ${entry.file} (${bytes.length} bytes)`);
}

console.log(`fetched and verified ${count} mod jars into pack/mods/`);
