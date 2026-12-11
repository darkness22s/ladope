import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type Emit, type Json } from "./download";
import { writeAtomic } from "./paths";

// The default pack: the owner's mods and resource packs, taken from the owner's SK Launcher instance.
// No jar or pack zip is stored in the repo. At build time scripts/fetch-default-pack.mjs downloads them
// from a pinned GitHub release, checks their hashes and unpacks them into pack/mods/ and
// pack/resourcepacks/, which the installer ships. The `download` data is a Modrinth reference only.
// Nothing is downloaded at install time.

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
  /** Set for files with no Modrinth match, or ones DESIGN.md says to review. They are installed like any other file. */
  needsReview: boolean;
  note: string | null;
  project: { id: string; slug: string; title: string } | null;
  version: { id: string; number: string } | null;
  /** Modrinth match for the file, if there is one. Reference only, not used to install. */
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
 * Copies the default pack into the instance from the bundled `pack/` folder. Runs fully on the first
 * install, and again only if `packVersion` changes. Each file keeps its own name, so a disabled mod
 * (`.jar.disabled`) stays disabled. Every bundled file is installed, including entries flagged `needsReview`.
 * Every file is tried. If any fails, one error lists them all. The install is marked done only when all
 * files succeed, so the next launch tries again. `packRoot` is the shipped `pack/` folder.
 */
export async function installDefaultPack(packRoot: string, gameDir: string, emit: Emit): Promise<void> {
  const manifest = parseManifest(
    JSON.parse(await fs.readFile(path.join(packRoot, MANIFEST_FILE), "utf8")),
  );
  const statePath = path.join(gameDir, STATE_FILE);
  const installed = await readInstalledVersion(statePath);
  if (installed === manifest.packVersion) return;

  const work = manifest.entries;
  const failures: string[] = [];
  let done = 0;
  for (const entry of work) {
    const folder = entry.kind === "mod" ? "mods" : "resourcepacks";
    try {
      const bytes = await fs.readFile(path.join(packRoot, folder, entry.file));
      await writeAtomic(path.join(gameDir, folder, entry.file), bytes);
    } catch (err) {
      failures.push(`${folder}/${entry.file} (${err instanceof Error ? err.message : String(err)})`);
    }
    done += 1;
    emit("Mods and resource packs", done, work.length);
  }
  if (failures.length > 0) {
    throw new Error(
      `default pack: ${failures.length} of ${work.length} files could not be installed: ${failures.join("; ")}`,
    );
  }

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

async function readInstalledVersion(file: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8"));
    return typeof parsed?.packVersion === "string" ? parsed.packVersion : null;
  } catch {
    return null;
  }
}
