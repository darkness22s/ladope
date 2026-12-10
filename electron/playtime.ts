import * as fs from "node:fs/promises";
import * as path from "node:path";

import { writeAtomic } from "./paths";

// Playtime is kept in the instance's instance.json as playtimeByDay: seconds per local day,
// keyed "YYYY-MM-DD". Every TICK_MS while the game process is alive, today's bucket gains
// TICK_MS / 1000 seconds, so a crash loses at most one tick. The UI derives the total and the chart.
const TICK_MS = 60_000;
const INSTANCE_FILE = "instance.json";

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
 */
export async function addPlaytime(gameDir: string, seconds: number, now: Date = new Date()): Promise<void> {
  const file = path.join(gameDir, INSTANCE_FILE);
  let record: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      record = parsed as Record<string, unknown>;
    }
  } catch {
    // No record yet, or unreadable: start a new bucket map.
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

/**
 * Counts playtime for one game process until it exits. Writes are queued so two ticks never
 * overlap. Stops on its own when the process is gone.
 */
export function trackPlaytime(gameDir: string, pid: number): void {
  let queue: Promise<void> = Promise.resolve();
  const timer = setInterval(() => {
    if (!isRunning(pid)) {
      clearInterval(timer);
      return;
    }
    queue = queue.then(() => addPlaytime(gameDir, TICK_MS / 1000)).catch(() => undefined);
  }, TICK_MS);
}
