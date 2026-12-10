import { app } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export const APP_DIR_NAME = "Ladope";
export const MC_VERSION = "1.21.11";
export const FABRIC_LOADER = "0.20.1";
export const DEFAULT_INSTANCE = "default";

/** `%APPDATA%\Ladope`. Everything the launcher writes lives under here. */
export function appRoot(): string {
  return path.join(app.getPath("appData"), APP_DIR_NAME);
}

/** Shared cache for the game version, libraries, assets and Java runtime. */
export function cacheDir(): string {
  return path.join(appRoot(), "minecraft");
}

/** The `pack/` folder shipped with the app: `default-pack.json` and its `overrides/`. */
export function packDir(): string {
  return path.join(app.getAppPath(), "pack");
}

/** Game directory for an instance: `instances/<id>`. The id must be a plain folder name. */
export function instanceDir(instanceId: string = DEFAULT_INSTANCE): string {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(instanceId)) throw new Error(`invalid instance id: ${instanceId}`);
  return path.join(appRoot(), "instances", instanceId);
}

/**
 * Writes to a temp file next to `file`, then renames it over `file`.
 * A crash mid-write leaves the old file intact.
 */
export async function writeAtomic(file: string, bytes: Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, bytes);
  await fs.rename(tmp, file);
}
