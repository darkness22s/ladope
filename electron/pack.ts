import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type Emit, getBytes, type Json } from "./download";
import { writeAtomic } from "./paths";

// The default pack: the user's own mods and resource packs, listed by Modrinth project, version and hash.
// No mod jar is stored in the repo. At build time scripts/fetch-default-mods.mjs fetches the mods into
// pack/mods/ and the installer ships them. On first install a file is taken from that bundle when it
// matches, and downloaded from Modrinth only when it is missing or wrong.

export interface PackDownload {
  url: string;
  size: number;
  sha1: string;
  sha512: string;
}

export interface PackEntry {
  kind: "mod" | "resourcepack";
  /** File name as it appears in the instance. Disabled mods end in `.disabled`. */
  file: string;
  enabled: boolean;
  /** Set for files with no Modrinth match, or ones DESIGN.md says to review. These are not installed. */
  needsReview: boolean;
  note: string | null;
  project: { id: string; slug: string; title: string } | null;
  version: { id: string; number: string } | null;
  download: PackDownload | null;
}

export interface PackManifest {
  schema: 1;
  name: string;
  packVersion: string;
  minecraft: string;
  loader: string;
  loaderVersion: string;
  entries: PackEntry[];
}

const MANIFEST_FILE = "default-pack.json";
/** Written into the instance after a successful install. Its absence marks a first install. */
const STATE_FILE = "default-pack.state.json";
const MODRINTH_CDN = "https://cdn.modrinth.com/";
const DOWNLOAD_WORKERS = 4;

/** Checks the manifest and throws on anything unexpected, so a bad entry never reaches the disk. */
export function parseManifest(input: Json): PackManifest {
  if (typeof input !== "object" || input === null) {
    throw new Error("default pack: manifest is not an object");
  }
  if (input.schema !== 1) throw new Error(`default pack: unsupported schema ${String(input.schema)}`);
  for (const key of ["name", "packVersion", "minecraft", "loader", "loaderVersion"]) {
    if (typeof input[key] !== "string") throw new Error(`default pack: ${key} must be a string`);
  }
  if (!Array.isArray(input.entries)) throw new Error("default pack: entries must be a list");
  return {
    schema: 1,
    name: input.name,
    packVersion: input.packVersion,
    minecraft: input.minecraft,
    loader: input.loader,
    loaderVersion: input.loaderVersion,
    entries: input.entries.map(parseEntry),
  };
}

function parseEntry(raw: Json, index: number): PackEntry {
  const fail = (msg: string): never => {
    throw new Error(`default pack entry ${index + 1}: ${msg}`);
  };
  if (typeof raw !== "object" || raw === null) return fail("not an object");
  if (raw.kind !== "mod" && raw.kind !== "resourcepack") return fail("kind must be mod or resourcepack");

  const file: unknown = raw.file;
  if (typeof file !== "string" || file === "" || path.basename(file) !== file || file.startsWith(".")) {
    return fail("file must be a plain file name");
  }
  if (typeof raw.enabled !== "boolean" || typeof raw.needsReview !== "boolean") {
    return fail("enabled and needsReview must be booleans");
  }
  const disabledName = file.endsWith(".disabled");
  if (raw.kind === "mod" && raw.enabled === disabledName) {
    return fail("file name does not match enabled flag");
  }

  let download: PackDownload | null = null;
  if (raw.download !== null && raw.download !== undefined) {
    const d = raw.download;
    if (typeof d.url !== "string" || !d.url.startsWith(MODRINTH_CDN)) {
      return fail("download url must be on the Modrinth CDN");
    }
    if (typeof d.sha512 !== "string" || !/^[0-9a-f]{128}$/.test(d.sha512)) return fail("sha512 is not valid");
    if (typeof d.sha1 !== "string" || !/^[0-9a-f]{40}$/.test(d.sha1)) return fail("sha1 is not valid");
    download = { url: d.url, size: Number(d.size), sha1: d.sha1, sha512: d.sha512 };
  }
  if (download === null && raw.needsReview !== true) {
    return fail("needs a download or needsReview");
  }

  return {
    kind: raw.kind,
    file,
    enabled: raw.enabled,
    needsReview: raw.needsReview,
    note: typeof raw.note === "string" ? raw.note : null,
    project: raw.project ?? null,
    version: raw.version ?? null,
    download,
  };
}

/**
 * Makes the instance match the default pack. Runs fully on the first install, and again only if
 * `packVersion` changes. Existing files with the right SHA-512 are kept. Next come the copies bundled
 * under `pack/` in the installer, if they match. Anything still missing is downloaded from Modrinth
 * and checked before it is written. `packRoot` is the shipped `pack/` folder.
 */
export async function installDefaultPack(packRoot: string, gameDir: string, emit: Emit): Promise<void> {
  const manifest = parseManifest(
    JSON.parse(await fs.readFile(path.join(packRoot, MANIFEST_FILE), "utf8")),
  );
  const statePath = path.join(gameDir, STATE_FILE);
  const installed = await readInstalledVersion(statePath);
  if (installed === manifest.packVersion) return;

  const work = manifest.entries.filter((entry) => !entry.needsReview && entry.download !== null);
  let done = 0;
  await runPool(work, DOWNLOAD_WORKERS, async (entry) => {
    if (entry.download === null) return;
    const folder = entry.kind === "mod" ? "mods" : "resourcepacks";
    await ensureVerified(
      path.join(gameDir, folder, entry.file),
      path.join(packRoot, folder, entry.file),
      entry.download,
    );
    done += 1;
    emit("Mods and resource packs", done, work.length);
  });

  // Configs and options.txt (which lists the active packs) are copied on the first install only.
  // After that the user's own edits are kept.
  // A failure here throws, so the UI shows it and the state file is not written. The next launch retries.
  if (installed === null) {
    const src = path.join(packRoot, "overrides");
    try {
      await fs.cp(src, gameDir, { recursive: true, force: true });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`default pack: could not copy configs and options from ${src}: ${reason}`);
    }
  }
  await writeAtomic(statePath, Buffer.from(JSON.stringify({ packVersion: manifest.packVersion }, null, 2)));
}

async function ensureVerified(target: string, bundled: string, download: PackDownload): Promise<void> {
  if ((await sha512Of(target)) === download.sha512) return;
  const fromPack = await readIfSha512(bundled, download.sha512);
  if (fromPack !== null) {
    await writeAtomic(target, fromPack);
    return;
  }
  const bytes = await getBytes(download.url);
  const got = createHash("sha512").update(bytes).digest("hex");
  if (got !== download.sha512) {
    throw new Error(`default pack: checksum mismatch for ${path.basename(target)} (got ${got})`);
  }
  await writeAtomic(target, bytes);
}

/** SHA-512 of a file as lowercase hex, or null if it cannot be read. */
async function sha512Of(file: string): Promise<string | null> {
  try {
    return createHash("sha512").update(await fs.readFile(file)).digest("hex");
  } catch {
    return null;
  }
}

/** The file's bytes if its SHA-512 matches `sha512`, otherwise null (missing, unreadable or wrong). */
async function readIfSha512(file: string, sha512: string): Promise<Buffer | null> {
  try {
    const bytes = await fs.readFile(file);
    return createHash("sha512").update(bytes).digest("hex") === sha512 ? bytes : null;
  } catch {
    return null;
  }
}

async function readInstalledVersion(file: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8"));
    return typeof parsed?.packVersion === "string" ? parsed.packVersion : null;
  } catch {
    return null;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. Rejects on the first failure. */
async function runPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await fn(item);
    }
  });
  await Promise.all(workers);
}
