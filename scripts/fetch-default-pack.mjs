// Build-time step (Windows CI): downloads the owner's default pack from the public GitHub release
// `bundled-pack-v1`, checks each zip's size and SHA-256 before it is used, and unpacks it into
// pack/mods/ and pack/resourcepacks/ so the installer ships them. The zips are only ever written to a
// temp folder, and the unpacked files are gitignored. Any failure exits non-zero and stops the build.
//
// The files come from the owner's SK Launcher instance. Every file name must be listed in
// pack/default-pack.json, and every listed file that is not flagged needsReview must be present.
//
// Usage: node scripts/fetch-default-pack.mjs   (uses Windows' built-in tar.exe to unpack, so Windows only)

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(ROOT, "pack", "default-pack.json");
const RELEASE_BASE = "https://github.com/darkness22s/ladope/releases/download/bundled-pack-v1/";
const USER_AGENT = "Ladope/0.1 (+https://github.com/darkness22s/ladope)";
const ATTEMPTS = 3;

// Pinned release assets. If a file in the release changes, the build fails until these are updated on purpose.
const BUNDLES = [
  {
    zip: "default-mods.zip",
    size: 44376386,
    sha256: "ce5801d3550d91a8d4ae9ee1731cde7e6963382924b4c9af3f2c233b358e3910",
    kind: "mod",
    folder: "mods",
    count: 45,
    allowed: (name) => name.endsWith(".jar") || name.endsWith(".jar.disabled"),
  },
  {
    zip: "default-resourcepacks.zip",
    size: 8742733,
    sha256: "6047d5bfffb4ef0ac9f19a5bdfa74e637e8bc0e54f6d1ee2515cb04729564c20",
    kind: "resourcepack",
    folder: "resourcepacks",
    count: 12,
    allowed: (name) => name.endsWith(".zip"),
  },
];

const manifest = JSON.parse(await fs.readFile(MANIFEST, "utf8"));
if (manifest.schema !== 1 || !Array.isArray(manifest.entries)) {
  throw new Error("default-pack.json: unsupported schema or no entries list");
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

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

async function listFiles(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full)));
    else if (entry.isFile()) out.push(full);
    else throw new Error(`${full}: not a regular file`);
  }
  return out;
}

function unzip(zipPath, dest) {
  // Expand-Archive failed on the CI runner ("Cannot find an overload for ExtractToDirectory") and exited 0,
  // which left the folder empty. bsdtar (System32\tar.exe, Windows 10+) reads zip files and reports real
  // failures through its exit code. Use the absolute path so a GNU tar earlier on PATH is never picked up.
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const result = spawnSync(tar, ["-xf", zipPath, "-C", dest], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`could not unpack ${path.basename(zipPath)}`);
}

async function installBundle(bundle, tmp) {
  const bytes = await download(RELEASE_BASE + bundle.zip);
  if (bytes.length !== bundle.size) {
    throw new Error(`${bundle.zip}: size ${bytes.length}, expected ${bundle.size}`);
  }
  const got = sha256(bytes);
  if (got !== bundle.sha256) throw new Error(`${bundle.zip}: sha256 mismatch (got ${got})`);
  console.log(`${bundle.zip}: size and sha256 verified`);

  const zipPath = path.join(tmp, bundle.zip);
  await fs.writeFile(zipPath, bytes);
  const dest = path.join(tmp, bundle.folder);
  await fs.mkdir(dest);
  unzip(zipPath, dest);

  // Keyed by file name, since the installer copies each file under its own name.
  const found = new Map();
  for (const full of await listFiles(dest)) {
    const name = path.basename(full);
    if (!bundle.allowed(name)) throw new Error(`${bundle.zip}: unexpected file ${JSON.stringify(name)}`);
    if (found.has(name)) throw new Error(`${bundle.zip}: duplicate file ${JSON.stringify(name)}`);
    found.set(name, full);
  }
  if (found.size !== bundle.count) {
    throw new Error(`${bundle.zip}: ${found.size} files, expected ${bundle.count}`);
  }

  const listed = new Map(manifest.entries.filter((e) => e.kind === bundle.kind).map((e) => [e.file, e]));
  for (const name of found.keys()) {
    const entry = listed.get(name);
    if (!entry) throw new Error(`${bundle.zip}: ${name} is not listed in default-pack.json`);
    // A disabled mod must keep its .disabled name, so the installer never turns it on.
    if (bundle.kind === "mod" && name.endsWith(".disabled") === entry.enabled) {
      throw new Error(`${bundle.zip}: ${name} does not match its enabled flag in default-pack.json`);
    }
    if (entry.needsReview) console.log(`bundled and installed on first launch (needsReview): ${bundle.kind} ${name}`);
  }
  for (const [name, entry] of listed) {
    if (!found.has(name) && !entry.needsReview) {
      throw new Error(`${bundle.zip}: ${name} is listed in default-pack.json but missing from the zip`);
    }
  }

  const out = path.join(ROOT, "pack", bundle.folder);
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  for (const [name, full] of found) await fs.copyFile(full, path.join(out, name));
  console.log(`unpacked and verified ${found.size} ${bundle.kind} files into pack/${bundle.folder}/`);
}

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-pack-"));
try {
  for (const bundle of BUNDLES) await installBundle(bundle, tmp);
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}
console.log("default pack ready in pack/mods/ and pack/resourcepacks/");
