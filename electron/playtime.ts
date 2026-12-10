import type { ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { writeAtomic } from "./paths";

// Playtime is kept in the instance's instance.json as playtimeByDay: seconds per local day,
// keyed "YYYY-MM-DD". Every TICK_MS while the game process is alive, today's bucket gains
// TICK_MS / 1000 seconds, so a crash loses at most one tick. The UI derives the total and the chart.
const TICK_MS = 60_000;
const INSTANCE_FILE = "instance.json";

// Writes to one instance.json are queued, so two game processes on the same instance never interleave.
const queues = new Map<string, Promise<void>>();
let activeSessions = 0;
let onIdle: (() => void) | null = null;
let onWritten: (() => void) | null = null;
// Game folders with a live timed process. Keyed like the instance file, so removal can check it.
const playing = new Map<string, number>();

/** Local calendar day as "YYYY-MM-DD", the key used by playtimeByDay. */
export function localDay(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Adds seconds to today's bucket and refreshes lastPlayed. Every other field of instance.json
 * is kept as it is, so the UI's name, createdAt and older days are not lost.
 * A file that exists but cannot be parsed is left alone: this throws rather than overwrite it.
 */
export async function addPlaytime(gameDir: string, seconds: number, now: Date = new Date()): Promise<void> {
  const file = path.join(gameDir, INSTANCE_FILE);
  let record: Record<string, unknown> = {};
  let text: string | null = null;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (text !== null) {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(`${file} is not a JSON object`);
    }
    record = parsed as Record<string, unknown>;
  }
  const byDay: Record<string, number> = {};
  if (typeof record.playtimeByDay === "object" && record.playtimeByDay !== null) {
    for (const [day, secs] of Object.entries(record.playtimeByDay as Record<string, unknown>)) {
      if (typeof secs === "number" && Number.isFinite(secs) && secs >= 0) byDay[day] = secs;
    }
  }
  const key = localDay(now);
  byDay[key] = (byDay[key] ?? 0) + seconds;
  const next = { ...record, playtimeByDay: byDay, lastPlayed: now.toISOString() };
  await writeAtomic(file, Buffer.from(JSON.stringify(next, null, 2), "utf8"));
}

/** True while a timed game process is running in this game folder. */
export function isPlaying(gameDir: string): boolean {
  return (playing.get(folderKey(gameDir)) ?? 0) > 0;
}

function folderKey(gameDir: string): string {
  const dir = path.resolve(gameDir);
  return process.platform === "win32" ? dir.toLowerCase() : dir;
}

/** True while at least one game process is being timed. */
export function hasActiveSessions(): boolean {
  return activeSessions > 0;
}

/** Calls `listener` when the last timed game process exits. */
export function onAllSessionsEnded(listener: () => void): void {
  onIdle = listener;
}

/** Calls `listener` after each playtime tick is saved, so the UI can reload its list and chart. */
export function onPlaytimeWritten(listener: () => void): void {
  onWritten = listener;
}

/**
 * Counts playtime for one game process until it exits. Stops on its own when the process is gone.
 * The timer lives in this process, so the launcher stays open while a game it started is running.
 */
export function trackPlaytime(gameDir: string, child: ChildProcess): void {
  // Windows folder names ignore case, so "Main" and "main" are one file.
  const file = path.join(gameDir, INSTANCE_FILE);
  const key = process.platform === "win32" ? file.toLowerCase() : file;
  activeSessions++;
  const folder = folderKey(gameDir);
  playing.set(folder, (playing.get(folder) ?? 0) + 1);
  // The running count drops once, when the process exits, not at the next tick.
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    const left = (playing.get(folder) ?? 1) - 1;
    if (left > 0) playing.set(folder, left);
    else playing.delete(folder);
  };
  child.once("exit", release);
  if (child.exitCode !== null || child.signalCode !== null) release();
  const timer = setInterval(() => {
    // Captured now, so a write that waits past midnight is still counted on the day of the tick.
    const at = new Date();
    // The child this launcher spawned. Its exit code is set once it has exited, so a reused PID cannot fool it.
    if (child.exitCode !== null || child.signalCode !== null) {
      clearInterval(timer);
      activeSessions--;
      release();
      if (activeSessions === 0) {
        // Report idle only after this instance's queued writes have finished.
        void (queues.get(key) ?? Promise.resolve()).then(() => {
          if (activeSessions === 0) onIdle?.();
        });
      }
      return;
    }
    const prev = queues.get(key) ?? Promise.resolve();
    const next = prev
      .then(() => addPlaytime(gameDir, TICK_MS / 1000, at))
      .then(() => onWritten?.())
      .catch(() => undefined);
    queues.set(key, next);
    void next.then(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  }, TICK_MS);
}
