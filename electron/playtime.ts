import * as fs from "node:fs/promises";
import * as path from "node:path";

import { writeAtomic } from "./paths";

// Playtime is kept in the instance's instance.json. Every TICK_MS while the game process is alive,
// the instance gains TICK_MS / 1000 seconds, so a crash loses at most one tick.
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

/** Adds seconds to the instance record and refreshes lastPlayed. Other fields are kept as they are. */
export async function addPlaytime(gameDir: string, instanceId: string, seconds: number): Promise<void> {
  const file = path.join(gameDir, INSTANCE_FILE);
  let record: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      record = parsed as Record<string, unknown>;
    }
  } catch {
    // No record yet, or unreadable: start a new one.
  }
  const previous = typeof record.playtimeSeconds === "number" ? record.playtimeSeconds : 0;
  const now = new Date().toISOString();
  const next = {
    ...record,
    id: typeof record.id === "string" ? record.id : instanceId,
    name: typeof record.name === "string" ? record.name : instanceId,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : now,
    playtimeSeconds: previous + seconds,
    lastPlayed: now,
  };
  await writeAtomic(file, Buffer.from(JSON.stringify(next, null, 2), "utf8"));
}

/**
 * Counts playtime for one game process until it exits. Writes are queued so two ticks never
 * overlap. Stops on its own when the process is gone.
 */
export function trackPlaytime(gameDir: string, instanceId: string, pid: number): void {
  let queue: Promise<void> = Promise.resolve();
  const timer = setInterval(() => {
    if (!isRunning(pid)) {
      clearInterval(timer);
      return;
    }
    queue = queue
      .then(() => addPlaytime(gameDir, instanceId, TICK_MS / 1000))
      .catch(() => undefined);
  }, TICK_MS);
}
