// Per-instance state in instances/<id>/instance.json: the mod list, playtime and instance settings.
// Every change goes through `update`, which serializes writes per file and saves at once.

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { readJsonOrNull, serialize, writeJsonAtomic } from "./atomic";
import { MC_VERSION, MOD_LOADER, type InstanceFile, type InstanceSettings } from "./types";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function assertInstanceId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid instance id: ${id}`);
}

export function defaultInstanceSettings(): InstanceSettings {
  return { ramMb: null, javaPath: null };
}

export function newInstance(id: string, name: string): InstanceFile {
  assertInstanceId(id);
  return {
    id,
    name,
    mcVersion: MC_VERSION,
    loader: MOD_LOADER,
    playtimeSeconds: 0,
    lastPlayed: null,
    settings: defaultInstanceSettings(),
    mods: [],
  };
}

/** Checks each field's type. Unknown or wrong fields fall back to their defaults. */
function parseInstance(id: string, raw: unknown): InstanceFile {
  const base = newInstance(id, id);
  if (typeof raw !== "object" || raw === null) return base;
  const r = raw as Record<string, unknown>;
  const s = (typeof r.settings === "object" && r.settings !== null ? r.settings : {}) as Record<string, unknown>;
  return {
    id,
    name: typeof r.name === "string" ? r.name : base.name,
    mcVersion: MC_VERSION,
    loader: MOD_LOADER,
    playtimeSeconds: typeof r.playtimeSeconds === "number" && r.playtimeSeconds >= 0 ? Math.floor(r.playtimeSeconds) : 0,
    lastPlayed: typeof r.lastPlayed === "string" ? r.lastPlayed : null,
    settings: {
      ramMb: typeof s.ramMb === "number" ? s.ramMb : null,
      javaPath: typeof s.javaPath === "string" && s.javaPath.trim() !== "" ? s.javaPath.trim() : null,
    },
    mods: Array.isArray(r.mods) ? (r.mods as InstanceFile["mods"]).filter(isMod) : [],
  };
}

function isMod(m: unknown): m is InstanceFile["mods"][number] {
  if (typeof m !== "object" || m === null) return false;
  const x = m as Record<string, unknown>;
  return typeof x.projectId === "string" && typeof x.filename === "string" && typeof x.sha512 === "string";
}

export class InstanceStore {
  private readonly root: string;

  /** `root` is the `instances` folder. */
  constructor(root: string) {
    this.root = root;
  }

  dirOf(id: string): string {
    assertInstanceId(id);
    return path.join(this.root, id);
  }

  modsDirOf(id: string): string {
    return path.join(this.dirOf(id), "mods");
  }

  fileOf(id: string): string {
    return path.join(this.dirOf(id), "instance.json");
  }

  /** Reads an instance. A missing file gives the defaults for that id. */
  async read(id: string): Promise<InstanceFile> {
    const raw = await readJsonOrNull(this.fileOf(id));
    return parseInstance(id, raw);
  }

  /**
   * Applies `change` to the stored instance and saves the result at once.
   * Calls for the same instance run one after another, so no update is lost.
   */
  update(id: string, change: (current: InstanceFile) => InstanceFile): Promise<InstanceFile> {
    const file = this.fileOf(id);
    return serialize(file, async () => {
      const next = change(parseInstance(id, await readJsonOrNull(file)));
      await writeJsonAtomic(file, next);
      return next;
    });
  }

  /** Every instance folder under the root. A folder without instance.json gives the defaults. */
  async list(): Promise<InstanceFile[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.root);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const ids = entries.filter((e) => ID_PATTERN.test(e));
    const out: InstanceFile[] = [];
    for (const id of ids) out.push(await this.read(id));
    return out;
  }
}

/** Total playtime across instances, in seconds. */
export function totalPlaytimeSeconds(instances: Pick<InstanceFile, "playtimeSeconds">[]): number {
  return instances.reduce((sum, i) => sum + i.playtimeSeconds, 0);
}
