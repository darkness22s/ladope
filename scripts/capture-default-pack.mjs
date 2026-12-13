// One-off capture: reads the owner's SK Launcher instance and writes a Modrinth pack (.mrpack layout)
// into pack/. Run by hand on the owner's machine, never in CI. It only reads mods/, resourcepacks/,
// config/ and options.txt. Nothing else in the instance is read or copied (no versions/, libraries/,
// assets/, bundled Java, logs, saves or token files).
//
// Each mod and resource pack is hashed (SHA-1 and SHA-512) and looked up on Modrinth with
// POST /v2/version_files. A match is listed in modrinth.index.json by URL and hash, so no jar is stored.
// Disabled mods (`.jar.disabled`) keep their file name and get `enabled: false`.
// A file with no match is flagged in capture-report.json. It is copied into overrides/ only when its
// name is in the `--allow` list (the user's own files, or mods the owner has cleared for the bundle).
//
// Usage:
//   node scripts/capture-default-pack.mjs --source <SK Launcher game folder> [--out pack] [--allow <list.json>] [--force]
//
// --force replaces an existing modrinth.index.json and overrides/ in the output folder. Without it the
// script stops before touching either (pack/overrides/ is committed and holds the owner's own files).

import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export const MODRINTH_API = "https://api.modrinth.com/v2/";
const USER_AGENT = "Ladope/0.1 (+https://github.com/darkness22s/ladope)";
const MC_VERSION = "1.21.11";
const LOADER_VERSION = "0.20.1";
const BATCH = 100;
const ATTEMPTS = 4;
/**
 * Config files that may hold tokens, sessions or accounts are never copied, even inside config/. Any path
 * part counts, so a whole `tokens/` or `auth/` folder is skipped too. Leaving out too much is the safe side.
 */
const SECRET_NAME = /(^|[\\/])[^\\/]*(account|auth|token|session|credential|secret|password)[^\\/]*([\\/]|$)|\.(key|pem)$/i;

export const sha1Hex = (bytes) => createHash("sha1").update(bytes).digest("hex");
export const sha512Hex = (bytes) => createHash("sha512").update(bytes).digest("hex");

/** Modrinth's client_side / server_side values map to the .mrpack env values. */
function envValue(side) {
  return side === "optional" || side === "unsupported" ? side : "required";
}

/**
 * Pure mapping from Modrinth lookups to index entries.
 *
 * @param files          [{kind: "mod"|"resourcepack", file, sha1, sha512, size, enabled}], from readSource
 * @param versionsByHash Modrinth /version_files response: {[sha1]: version}
 * @param projectsById   Modrinth /projects response keyed by project id: {[id]: project}
 * @returns {{ entries: object[], flagged: object[] }}
 *   entries: one per matched file, in .mrpack form. flagged: files with no match, with a reason.
 */
export function matchFiles(files, versionsByHash, projectsById) {
  const entries = [];
  const flagged = [];
  for (const f of files) {
    const version = versionsByHash[f.sha1];
    // The file is matched by SHA-1 and must agree on SHA-512 too. Modrinth may list several files per version.
    const target = version?.files?.find((x) => x.hashes?.sha1 === f.sha1);
    if (!target) {
      flagged.push({ kind: f.kind, file: f.file, sha1: f.sha1, enabled: f.enabled, reason: "no Modrinth match" });
      continue;
    }
    if (target.hashes?.sha512 !== f.sha512) {
      flagged.push({ kind: f.kind, file: f.file, sha1: f.sha1, enabled: f.enabled, reason: "SHA-1 matched but SHA-512 differs" });
      continue;
    }
    const project = projectsById[version.project_id];
    const folder = f.kind === "mod" ? "mods" : "resourcepacks";
    entries.push({
      path: `${folder}/${f.file}`,
      enabled: f.enabled,
      hashes: { sha1: target.hashes.sha1, sha512: target.hashes.sha512 },
      env: {
        client: envValue(project?.client_side),
        server: envValue(project?.server_side ?? "unsupported"),
      },
      downloads: [target.url],
      fileSize: target.size,
      project: project ? { id: project.id, slug: project.slug, title: project.title } : null,
      version: { id: version.id, number: version.version_number },
    });
  }
  return { entries, flagged };
}

/** Builds modrinth.index.json. Kept separate so the shape can be tested without I/O. */
export function buildIndex(entries, name) {
  return {
    formatVersion: 1,
    game: "minecraft",
    versionId: "1",
    name,
    dependencies: { minecraft: MC_VERSION, "fabric-loader": LOADER_VERSION },
    files: entries,
  };
}

async function fetchWithRetry(url, init, fetchImpl) {
  let lastErr = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetchImpl(url, {
        ...init,
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json", ...(init.headers ?? {}) },
      });
      if (res.status === 429 || res.status >= 500) {
        lastErr = `HTTP ${res.status}`;
        // Retry-After, else Modrinth's X-Ratelimit-Reset (seconds), else a growing delay.
        const header = (name) => Number(res.headers?.get?.(name)) * 1000;
        const wait = header("retry-after") || header("x-ratelimit-reset") || 1000 * attempt;
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.json();
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw new Error(`Modrinth request failed after ${ATTEMPTS} attempts: ${lastErr}`);
}

/** Looks up SHA-1 hashes in batches. Returns {[sha1]: version}. */
export async function lookupVersions(sha1s, fetchImpl = fetch) {
  const out = {};
  for (let i = 0; i < sha1s.length; i += BATCH) {
    const chunk = sha1s.slice(i, i + BATCH);
    const res = await fetchWithRetry(
      MODRINTH_API + "version_files",
      { method: "POST", body: JSON.stringify({ hashes: chunk, algorithm: "sha1" }) },
      fetchImpl,
    );
    Object.assign(out, res);
  }
  return out;
}

/** Looks up projects by id. Returns {[id]: project}. */
export async function lookupProjects(ids, fetchImpl = fetch) {
  const out = {};
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += BATCH) {
    const chunk = unique.slice(i, i + BATCH);
    const url = `${MODRINTH_API}projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`;
    const list = await fetchWithRetry(url, { method: "GET" }, fetchImpl);
    for (const p of list) out[p.id] = p;
  }
  return out;
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Plain files in a folder (not recursive). Missing folder gives an empty list. */
async function listPlain(dir) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
}

/** Every file under a folder, relative to it. Skips secrets. Missing folder gives an empty list. */
async function listTree(dir, rel = "") {
  let entries;
  try {
    entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
  const out = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...(await listTree(dir, r)));
    else if (e.isFile() && !SECRET_NAME.test(r)) out.push(r);
  }
  return out;
}

/** Reads the SK Launcher folder once: hashes every mod and resource pack. */
export async function readSource(source) {
  const files = [];
  for (const [kind, folder, ok] of [
    ["mod", "mods", (n) => n.endsWith(".jar") || n.endsWith(".jar.disabled")],
    ["resourcepack", "resourcepacks", (n) => n.endsWith(".zip")],
  ]) {
    for (const name of await listPlain(path.join(source, folder))) {
      if (!ok(name)) continue;
      const bytes = await fs.readFile(path.join(source, folder, name));
      files.push({
        kind,
        file: name,
        sha1: sha1Hex(bytes),
        sha512: sha512Hex(bytes),
        size: bytes.length,
        enabled: !name.endsWith(".disabled"),
      });
    }
  }
  return files;
}

/**
 * Writes the pack. Overrides get config/ (minus secrets), options.txt, and any flagged file on the allow list.
 * Refuses to overwrite an existing index unless `force` is set.
 */
export async function writePack({ source, out, name, allow, force, fetchImpl = fetch }) {
  const indexPath = path.join(out, "modrinth.index.json");
  const overrides = path.join(out, "overrides");
  if (!force) {
    for (const p of [indexPath, overrides]) {
      if (await exists(p)) throw new Error(`${p} already exists. Pass --force to replace it.`);
    }
  }
  const files = await readSource(source);
  const versions = await lookupVersions(files.map((f) => f.sha1), fetchImpl);
  const projectIds = Object.values(versions).map((v) => v?.project_id).filter(Boolean);
  const projects = await lookupProjects(projectIds, fetchImpl);
  const { entries, flagged } = matchFiles(files, versions, projects);

  await fs.rm(overrides, { recursive: true, force: true }); // reached only with --force, or when it is absent
  const allowed = new Set(allow);
  const shipped = [];
  const held = [];
  for (const f of flagged) {
    const folder = f.kind === "mod" ? "mods" : "resourcepacks";
    if (!allowed.has(f.file)) {
      held.push(f.file);
      continue;
    }
    await copyFile(path.join(source, folder, f.file), path.join(overrides, folder, f.file));
    shipped.push(`${folder}/${f.file}`);
  }

  for (const rel of await listTree(path.join(source, "config"))) {
    await copyFile(path.join(source, "config", rel), path.join(overrides, "config", rel));
  }
  if (await exists(path.join(source, "options.txt"))) {
    await copyFile(path.join(source, "options.txt"), path.join(overrides, "options.txt"));
  }

  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(indexPath, JSON.stringify(buildIndex(entries, name), null, 2) + "\n");
  await fs.writeFile(
    path.join(out, "capture-report.json"),
    JSON.stringify({ matched: entries.length, flagged, shipped, held }, null, 2) + "\n",
  );
  return { matched: entries.length, flagged, shipped, held };
}

async function copyFile(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.copyFile(from, to);
}

function parseArgs(argv) {
  const opts = { out: "pack", name: "Default", force: false, allow: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--source") opts.source = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--allow") opts.allowFile = argv[++i];
    else if (a === "--force") opts.force = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!opts.source) throw new Error("--source <SK Launcher game folder> is required");
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.allowFile) opts.allow = JSON.parse(await fs.readFile(opts.allowFile, "utf8"));
  if (!Array.isArray(opts.allow) || !opts.allow.every((n) => typeof n === "string")) {
    throw new Error("--allow must be a JSON list of file names");
  }
  const result = await writePack(opts);
  console.log(`matched on Modrinth: ${result.matched}`);
  console.log(`flagged (no match): ${result.flagged.length}`);
  console.log(`copied into overrides/ from the allow list: ${result.shipped.length}`);
  console.log(`held back (not on allow list): ${result.held.join(", ") || "none"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
