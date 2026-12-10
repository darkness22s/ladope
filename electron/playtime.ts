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

/** True if a process with this id exists. On Windows, signal 0 only checks that it is running. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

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

/** True while at least one game process is being timed. */
export function hasActiveSessions(): boolean {
  return activeSessions > 0;
}

/** Calls `listener` when the last timed game process exits. */
export function onAllSessionsEnded(listener: () => void): void {
  onIdle = listener;
}

/**
 * Counts playtime for one game process until it exits. Stops on its own when the process is gone.
 * The timer lives in this process, so the launcher stays open while a game it started is running.
 */
export function trackPlaytime(gameDir: string, pid: number): void {
  // Windows folder names ignore case, so "Main" and "main" are one file.
  const file = path.join(gameDir, INSTANCE_FILE);
  const key = process.platform === "win32" ? file.toLowerCase() : file;
  activeSessions++;
  const timer = setInterval(() => {
    // Captured now, so a write that waits past midnight is still counted on the day of the tick.
    const at = new Date();
    if (!isRunning(pid)) {
      clearInterval(timer);
      activeSessions--;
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
      .catch(() => undefined);
    queues.set(key, next);
    void next.then(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  }, TICK_MS);
}
