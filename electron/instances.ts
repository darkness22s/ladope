// Instances: each one is a separate game folder under %APPDATA%\Ladope\instances\<id>\,
// with its own mods and logs. Its metadata lives in instance.json next to them.
import { randomBytes } from "node:crypto";
import type { Dirent } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { app, BrowserWindow } from "electron";

import { appRoot, DEFAULT_INSTANCE, writeAtomic } from "./paths";
import { type Instance, IPC } from "./types";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/;
const NAME_MAX = 32;
const TICK_MS = 60_000;

/** `instances/` under the launcher data folder. */
function instancesRoot(): string {
  return path.join(appRoot(), "instances");
}

/** Game folder for an instance id. The id is checked first, so it cannot point outside instances/. */
export function instancePath(id: string): string {
  if (!ID_PATTERN.test(id)) throw new Error(`invalid instance id: ${id}`);
  return path.join(instancesRoot(), id);
}

/** Trims the name, collapses spaces and drops characters that are not letters, digits, space, _ or -. */
export function cleanName(input: string): string {
  const name = String(input ?? "")
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) throw new Error("Give the instance a name.");
  return Array.from(name).slice(0, NAME_MAX).join("");
}

/** Lowercase slug of the name, plus a random suffix so two instances can share a name. */
function newId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  return `${slug || "instance"}-${randomBytes(3).toString("hex")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the fields of instance.json. Returns null when the file is not usable. */
function parse(text: string, id: string): Instance | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  const byDay: Record<string, number> = {};
  if (isRecord(raw.playtimeByDay)) {
    for (const [day, secs] of Object.entries(raw.playtimeByDay)) {
      if (typeof secs === "number" && Number.isFinite(secs) && secs >= 0) byDay[day] = secs;
    }
  }
  if (typeof raw.name !== "string" || typeof raw.createdAt !== "string") return null;
  return {
    id,
    name: raw.name,
    createdAt: raw.createdAt,
    lastPlayed: typeof raw.lastPlayed === "string" ? raw.lastPlayed : null,
    playtimeSeconds: Object.values(byDay).reduce((sum, s) => sum + s, 0),
    playtimeByDay: byDay,
  };
}

async function readInstance(id: string): Promise<Instance | null> {
  let text: string;
  try {
    text = await fs.readFile(path.join(instancePath(id), "instance.json"), "utf8");
  } catch {
    return null;
  }
  return parse(text, id);
}

async function writeInstance(inst: Instance): Promise<void> {
  // playtimeSeconds is derived from the per-day buckets, so only the buckets are stored.
  const { playtimeSeconds: _derived, id: _id, ...stored } = inst;
  const text = JSON.stringify(stored, null, 2);
  await writeAtomic(path.join(instancePath(inst.id), "instance.json"), Buffer.from(text, "utf8"));
}

/**
 * Makes sure the Default instance has a readable record. A read error other than "missing" is thrown,
 * so nothing is overwritten. A record that does not parse is moved aside as instance.json.bad-<time>, where its
 * playtime history stays under a timestamped name, and a fresh record is written in its place.
 */
async function ensureDefault(): Promise<void> {
  const file = path.join(instancePath(DEFAULT_INSTANCE), "instance.json");
  let text = "";
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (text !== "") {
    if (parse(text, DEFAULT_INSTANCE) !== null) return;
    // A unique name keeps every earlier backup. Renaming over an old one would lose its playtime history.
    await fs.rename(file, `${file}.bad-${Date.now()}`);
  }
  await fs.mkdir(path.join(instancePath(DEFAULT_INSTANCE), "mods"), { recursive: true });
  await writeInstance({
    id: DEFAULT_INSTANCE,
    name: "Default",
    createdAt: new Date().toISOString(),
    lastPlayed: null,
    playtimeSeconds: 0,
    playtimeByDay: {},
  });
}

/** All instances, oldest first. The Default instance is always listed. Other folders with a damaged record are listed by folder name. */
export async function listInstances(): Promise<Instance[]> {
  await serialized(DEFAULT_INSTANCE, ensureDefault).catch(() => undefined); // an unreadable Default must not hide the others
  let entries: Dirent[];
  try {
    entries = await fs.readdir(instancesRoot(), { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const found: Instance[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue;
    const inst = await readInstance(entry.name);
    // A damaged record still lists under its folder name, so it can be played or removed. Playtime waits for repair.
    found.push(inst ?? { id: entry.name, name: entry.name, createdAt: "", lastPlayed: null, playtimeSeconds: 0, playtimeByDay: {} });
  }
  return found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Creates the folder and its instance.json. The name is checked before any file is written. */
export async function createInstance(rawName: string): Promise<Instance> {
  const name = cleanName(rawName);
  let id = newId(name);
  for (let attempt = 0; attempt < 5 && (await readInstance(id)) !== null; attempt++) {
    id = newId(name);
  }
  const dir = instancePath(id);
  await fs.mkdir(path.join(dir, "mods"), { recursive: true });
  await fs.mkdir(path.join(dir, "logs"), { recursive: true });
  const inst: Instance = {
    id,
    name,
    createdAt: new Date().toISOString(),
    lastPlayed: null,
    playtimeSeconds: 0,
    playtimeByDay: {},
  };
  await writeInstance(inst);
  return inst;
}

/** Deletes the instance folder, even when its record is damaged. The Default instance stays. */
export async function removeInstance(id: string): Promise<void> {
  if (id === DEFAULT_INSTANCE || !(await fs.stat(instancePath(id)).catch(() => null))?.isDirectory()) throw new Error("Only an instance folder can be removed, not the Default instance.");
  await fs.rm(instancePath(id), { recursive: true, force: true });
}

/** Local day key, "YYYY-MM-DD", for the playtime buckets. */
export function dayKey(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/**
 * Adds played seconds to the day of `at` and sets lastPlayed. The launcher calls this
 * every minute while the game runs, so a crash loses at most that minute.
 */
export function addPlaytime(id: string, seconds: number, at: Date): Promise<void> {
  // Read-modify-write runs one at a time per instance, so two ticks never overwrite each other.
  return serialized(id, async () => {
    const inst = await readInstance(id);
    if (!inst) throw new Error("That instance does not exist.");
    const add = Math.min(Math.max(Math.trunc(seconds), 0), 3600);
    const key = dayKey(at);
    inst.playtimeByDay[key] = (inst.playtimeByDay[key] ?? 0) + add;
    inst.lastPlayed = at.toISOString();
    await writeInstance(inst);
  });
}

const queues = new Map<string, Promise<void>>();

/** Runs `task` after the previous write for the same instance has finished. */
function serialized(id: string, task: () => Promise<void>): Promise<void> {
  const next = (queues.get(id) ?? Promise.resolve()).then(task, task);
  queues.set(id, next.catch(() => undefined));
  return next;
}

/** Instance id -> live game pids whose playtime is counted together. One timer per instance. */
const tracking = new Map<string, Set<number>>();

/** True while a tracked game is running. The app stays open until it exits (see main.ts). */
export function hasTrackedGames(): boolean {
  return tracking.size > 0;
}

/** Tells every window that instance data changed, so the list and chart reload. */
function notifyChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(IPC.instancesChanged);
  }
}

/** True if a process with this id is alive. On Windows, signal 0 only checks that it exists. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Counts playtime for one game process: a tick every minute until the process exits.
 * Ticks are queued so two writes never overlap. A failed write is skipped, not fatal.
 */
export function trackPlaytime(id: string, pid: number): void {
  if (!(pid > 0)) return;
  // A second game of the same instance joins the running timer. Each tick still adds one minute, not one per game.
  const live = tracking.get(id);
  if (live) {
    live.add(pid);
    return;
  }
  const pids = new Set([pid]);
  tracking.set(id, pids);
  const timer = setInterval(() => {
    for (const p of pids) if (!isRunning(p)) pids.delete(p);
    if (pids.size === 0) {
      clearInterval(timer);
      tracking.delete(id);
      // The launcher window may have been closed while the game ran. Quit once nothing is left.
      if (!hasTrackedGames() && BrowserWindow.getAllWindows().length === 0) app.quit();
      return;
    }
    addPlaytime(id, TICK_MS / 1000, new Date())
      .then(notifyChanged)
      .catch(() => undefined);
  }, TICK_MS);
}
