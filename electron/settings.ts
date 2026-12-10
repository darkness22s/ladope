import * as fs from "node:fs/promises";
import * as path from "node:path";

import { appRoot, writeAtomic } from "./paths";
import type { Settings } from "./types";

const DEFAULT_RAM_MB = 4096;

function defaults(): Settings {
  return { username: "Player", ramMb: DEFAULT_RAM_MB, javaPath: null, theme: "light" };
}

/** Brings values from the UI into the allowed range before they are saved. */
export function sanitize(input: Settings): Settings {
  const ram = Number.isFinite(input.ramMb) ? Math.trunc(input.ramMb) : DEFAULT_RAM_MB;
  const ramMb = Math.min(Math.max(ram, 1024), 65536);
  const name = Array.from(String(input.username ?? ""))
    .filter((c) => /^[A-Za-z0-9_]$/.test(c))
    .slice(0, 16)
    .join("");
  const javaPath = typeof input.javaPath === "string" ? input.javaPath.trim() : "";
  return {
    username: name || "Player",
    ramMb,
    javaPath: javaPath || null,
    theme: input.theme,
  };
}

function settingsFile(): string {
  return path.join(appRoot(), "settings.json");
}

/** Reads the settings file and checks each field's type. Returns null if the file is not valid. */
function parse(text: string): Settings | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const d = defaults();
  const username = r.username ?? d.username;
  const ramMb = r.ramMb ?? d.ramMb;
  const javaPath = r.javaPath ?? null;
  const theme = r.theme ?? d.theme;
  if (typeof username !== "string" || typeof ramMb !== "number") return null;
  if (javaPath !== null && typeof javaPath !== "string") return null;
  if (typeof theme !== "string") return null;
  return { username, ramMb, javaPath, theme };
}

/**
 * Loads settings. A missing file gives the defaults. A corrupt file is kept
 * as `settings.json.bad`, and the defaults are used.
 */
export async function loadSettings(): Promise<Settings> {
  const file = settingsFile();
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return defaults();
    throw new Error(`read settings: ${String(err)}`);
  }
  const parsed = parse(text);
  if (parsed) return parsed;
  await fs.rename(file, `${file}.bad`).catch(() => undefined);
  return defaults();
}

export async function saveSettings(settings: Settings): Promise<void> {
  const text = JSON.stringify(settings, null, 2);
  await writeAtomic(settingsFile(), Buffer.from(text, "utf8"));
}
