// Atomic file writes. Bytes go to a unique temp file beside the target, then the temp file is renamed over it.
// A crash or error before the rename leaves the old file intact.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export interface FileOps {
  writeFile(file: string, bytes: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(file: string): Promise<void>;
}

export const realFileOps: FileOps = {
  writeFile: (file, bytes) => fs.writeFile(file, bytes, { flag: "wx" }),
  rename: (from, to) => fs.rename(from, to),
  remove: (file) => fs.rm(file, { force: true }),
};

export function tempPathFor(file: string): string {
  return `${file}.${randomBytes(6).toString("hex")}.tmp`;
}

export async function writeAtomic(file: string, bytes: Uint8Array, ops: FileOps = realFileOps): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = tempPathFor(file);
  try {
    await ops.writeFile(tmp, bytes);
    await ops.rename(tmp, file);
  } catch (err) {
    await ops.remove(tmp).catch(() => undefined);
    throw err;
  }
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Runs tasks for one key one after another. Read-modify-write cycles on the same file
 * (two playtime flushes, or a mod install and a settings change) cannot lose each other's update.
 */
export function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  const tail = run.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

/** Reads a JSON file. Returns null if it is missing. A file that is not valid JSON is renamed to `.bad`, and null is returned. */
export async function readJsonOrNull(file: string): Promise<unknown | null> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    await fs.rename(file, `${file}.bad`).catch(() => undefined);
    return null;
  }
}

export async function writeJsonAtomic(file: string, value: unknown, ops: FileOps = realFileOps): Promise<void> {
  await writeAtomic(file, Buffer.from(JSON.stringify(value, null, 2), "utf8"), ops);
}
