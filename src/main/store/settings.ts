// Global settings in <appRoot>/settings.json. Every change is saved at once, through a temp file and a rename.

import * as path from "node:path";

import { readJsonOrNull, serialize, writeJsonAtomic } from "./atomic";
import type { GlobalSettings } from "./types";

export const RAM_MIN_MB = 1024;
export const RAM_MAX_MB = 65536;
export const DEFAULT_RAM_MB = 4096;

export function defaultGlobalSettings(): GlobalSettings {
  return { ramMb: DEFAULT_RAM_MB, javaPath: null, theme: "dark", lastInstance: null };
}

/** Brings a partial or hand-edited value into the allowed range. Unknown or wrong values become defaults. */
export function sanitizeGlobal(input: Partial<GlobalSettings>): GlobalSettings {
  const d = defaultGlobalSettings();
  const ram = typeof input.ramMb === "number" && Number.isFinite(input.ramMb) ? Math.trunc(input.ramMb) : d.ramMb;
  const javaPath = typeof input.javaPath === "string" && input.javaPath.trim() !== "" ? input.javaPath.trim() : null;
  const theme = typeof input.theme === "string" && input.theme !== "" ? input.theme : d.theme;
  const lastInstance = typeof input.lastInstance === "string" && input.lastInstance !== "" ? input.lastInstance : null;
  return {
    ramMb: Math.min(Math.max(ram, RAM_MIN_MB), RAM_MAX_MB),
    javaPath,
    theme,
    lastInstance,
  };
}

export class GlobalSettingsStore {
  private readonly file: string;

  constructor(appRoot: string) {
    this.file = path.join(appRoot, "settings.json");
  }

  async get(): Promise<GlobalSettings> {
    const raw = await readJsonOrNull(this.file);
    return sanitizeGlobal(typeof raw === "object" && raw !== null ? (raw as Partial<GlobalSettings>) : {});
  }

  /** Merges `patch` into the stored settings and saves at once. Returns the saved result. */
  update(patch: Partial<GlobalSettings>): Promise<GlobalSettings> {
    return serialize(this.file, async () => {
      const raw = await readJsonOrNull(this.file);
      const kept = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const current = sanitizeGlobal(kept as Partial<GlobalSettings>);
      const next = sanitizeGlobal({ ...current, ...patch });
      // Keys this store does not own (electron/settings.ts keeps `username` here) are written back unchanged.
      await writeJsonAtomic(this.file, { ...kept, ...next });
      return next;
    });
  }
}
