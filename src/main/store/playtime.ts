// Playtime. A timer runs from the game process start to its exit. Every 60 seconds the elapsed
// whole seconds are added to playtimeSeconds and lastPlayed is saved, so a crash loses at most one minute.
//
// The process events come from the game launcher (ladope-core). This module only depends on the
// GameProcessEvents interface below, so tests pass a fake.

export const FLUSH_INTERVAL_MS = 60_000;

export interface GameProcessStart {
  instanceId: string;
  /** Epoch milliseconds when the Java process started. */
  startedAt: number;
}

export interface GameProcessExit {
  instanceId: string;
  /** Epoch milliseconds when the Java process exited. */
  exitedAt: number;
}

/** Subscribe functions. Each returns an unsubscribe function. */
export interface GameProcessEvents {
  onStart(listener: (event: GameProcessStart) => void): () => void;
  onExit(listener: (event: GameProcessExit) => void): () => void;
}

/** The part of an EventEmitter the adapter below needs. */
export interface EmitterLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (...args: any[]) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(event: string, listener: (...args: any[]) => void): unknown;
}

/**
 * Adapts ladope-core's emitter (`started` {instanceId, startedAt}, `exited` {instanceId, endedAt}) to
 * GameProcessEvents:  createModStore({ ..., events: gameEventsFromCore(core) }).
 */
export function gameEventsFromCore(core: EmitterLike): GameProcessEvents {
  return {
    onStart(listener) {
      const l = (e: { instanceId: string; startedAt: number }): void => listener({ instanceId: e.instanceId, startedAt: e.startedAt });
      core.on("started", l);
      return () => void core.off("started", l);
    },
    onExit(listener) {
      const l = (e: { instanceId: string; endedAt: number }): void => listener({ instanceId: e.instanceId, exitedAt: e.endedAt });
      core.on("exited", l);
      return () => void core.off("exited", l);
    },
  };
}

/** Writes playtime. `at` is the time the seconds were counted up to. */
export interface PlaytimeSink {
  addPlaytime(instanceId: string, seconds: number, at: number): Promise<void>;
}

export interface Timers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const systemTimers: Timers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

interface Session {
  /** Time up to which whole seconds have been counted. Always moves in whole-second steps. */
  checkpoint: number;
  timer: unknown;
  /** Serializes flushes so two of them cannot both count the same seconds. */
  chain: Promise<void>;
}

/** Whole seconds between two instants. The fraction is not lost: it is carried into the next flush. */
export function wholeSecondsBetween(from: number, to: number): number {
  return Math.max(0, Math.floor((to - from) / 1000));
}

export class PlaytimeTracker {
  private readonly sessions = new Map<string, Session>();
  private readonly sink: PlaytimeSink;
  private readonly clock: () => number;
  private readonly timers: Timers;
  private readonly onError: (err: unknown) => void;

  constructor(sink: PlaytimeSink, options: { clock?: () => number; timers?: Timers; onError?: (err: unknown) => void } = {}) {
    this.sink = sink;
    this.clock = options.clock ?? Date.now;
    this.timers = options.timers ?? systemTimers;
    this.onError = options.onError ?? (() => undefined);
  }

  /** Subscribes to the game process events. Returns a function that unsubscribes both. */
  attach(events: GameProcessEvents): () => void {
    const offStart = events.onStart((e) => this.start(e.instanceId, e.startedAt));
    const offExit = events.onExit((e) => {
      this.stop(e.instanceId, e.exitedAt).catch(this.onError);
    });
    return () => {
      offStart();
      offExit();
    };
  }

  /** Starts a session. A second start for an instance that is already running is ignored. */
  start(instanceId: string, startedAt: number): void {
    if (this.sessions.has(instanceId)) return;
    const session: Session = { checkpoint: startedAt, timer: null, chain: Promise.resolve() };
    session.timer = this.timers.setInterval(() => {
      this.flush(instanceId).catch(this.onError);
    }, FLUSH_INTERVAL_MS);
    this.sessions.set(instanceId, session);
  }

  /** Counts the seconds up to now and saves them. Called by the timer. */
  flush(instanceId: string): Promise<void> {
    const session = this.sessions.get(instanceId);
    if (!session) return Promise.resolve();
    return this.enqueue(session, () => this.countUpTo(instanceId, session, this.clock()));
  }

  /** Counts the last seconds, then ends the session. Called when the process exits. */
  async stop(instanceId: string, exitedAt: number): Promise<void> {
    const session = this.sessions.get(instanceId);
    if (!session) return;
    this.sessions.delete(instanceId);
    this.timers.clearInterval(session.timer);
    await this.enqueue(session, () => this.countUpTo(instanceId, session, exitedAt));
  }

  isRunning(instanceId: string): boolean {
    return this.sessions.has(instanceId);
  }

  private enqueue(session: Session, task: () => Promise<void>): Promise<void> {
    const run = session.chain.then(task);
    session.chain = run.catch(() => undefined);
    return run;
  }

  /**
   * Adds the whole seconds between the checkpoint and `to`, then moves the checkpoint forward by
   * exactly those seconds. If the write fails, the checkpoint is put back so the seconds are counted again later.
   */
  private async countUpTo(instanceId: string, session: Session, to: number): Promise<void> {
    const seconds = wholeSecondsBetween(session.checkpoint, to);
    if (seconds === 0) return;
    const previous = session.checkpoint;
    session.checkpoint += seconds * 1000;
    try {
      await this.sink.addPlaytime(instanceId, seconds, to);
    } catch (err) {
      session.checkpoint = previous;
      throw err;
    }
  }
}
