import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import * as path from "node:path";
import type { EventEmitter } from "node:events";

import type { JavaCommand } from "./commandLine";

/** Event names emitted on the core's event emitter. The playtime tracker listens to these. */
export const GAME_EVENTS = {
  started: "started",
  exited: "exited",
  failed: "failed",
} as const;

export interface GameStarted {
  instanceId: string;
  pid: number;
  startedAt: number;
}

export interface GameExited extends GameStarted {
  endedAt: number;
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface GameFailed {
  instanceId: string;
  error: string;
}

/**
 * Starts the game process. Its stdout and stderr go to `<gameDir>/logs/ladobe-launch.log`.
 * Emits `started` once the OS reports the spawn, `exited` when the process ends (with the time), or
 * `failed` if it cannot start. Returns the child process.
 */
export function spawnGame(
  cmd: JavaCommand,
  opts: { instanceId: string; gameDir: string; events: EventEmitter; now?: () => number },
): ChildProcess {
  const now = opts.now ?? Date.now;
  const logDir = path.join(opts.gameDir, "logs");
  mkdirSync(logDir, { recursive: true });
  const fd = openSync(path.join(logDir, "ladobe-launch.log"), "w");

  let child: ChildProcess;
  try {
    child = spawn(cmd.file, cmd.args, { cwd: opts.gameDir, stdio: ["ignore", fd, fd] });
  } catch (err) {
    closeSync(fd);
    opts.events.emit(GAME_EVENTS.failed, { instanceId: opts.instanceId, error: String(err) } satisfies GameFailed);
    throw err;
  }
  // The child keeps its own copy of the descriptor; the parent does not need it.
  closeSync(fd);

  let startedAt = 0;
  let didStart = false;
  child.once("spawn", () => {
    didStart = true;
    startedAt = now();
    opts.events.emit(GAME_EVENTS.started, {
      instanceId: opts.instanceId,
      pid: child.pid ?? -1,
      startedAt,
    } satisfies GameStarted);
  });
  child.once("error", (err) => {
    if (didStart) return;
    opts.events.emit(GAME_EVENTS.failed, { instanceId: opts.instanceId, error: err.message } satisfies GameFailed);
  });
  child.once("exit", (code, signal) => {
    if (!didStart) return;
    opts.events.emit(GAME_EVENTS.exited, {
      instanceId: opts.instanceId,
      pid: child.pid ?? -1,
      startedAt,
      endedAt: now(),
      code,
      signal,
    } satisfies GameExited);
  });
  return child;
}
