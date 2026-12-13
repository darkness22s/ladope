import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import { FLUSH_INTERVAL_MS, gameEventsFromCore, type GameProcessEvents, PlaytimeTracker, wholeSecondsBetween } from "./playtime";

/** Fake clock and timers. The tests move time forward and fire the interval by hand. */
function harness() {
  let now = 1_000_000;
  const intervals = new Map<number, { cb: () => void; ms: number }>();
  let nextId = 1;
  const written: Array<{ instanceId: string; seconds: number; at: number }> = [];
  let failNext = false;
  const timers = {
    setInterval: (cb: () => void, ms: number) => {
      const id = nextId++;
      intervals.set(id, { cb, ms });
      return id;
    },
    clearInterval: (handle: unknown) => {
      intervals.delete(handle as number);
    },
  };
  const sink = {
    addPlaytime: async (instanceId: string, seconds: number, at: number) => {
      if (failNext) {
        failNext = false;
        throw new Error("write failed");
      }
      written.push({ instanceId, seconds, at });
    },
  };
  const errors: unknown[] = [];
  const tracker = new PlaytimeTracker(sink, { clock: () => now, timers, onError: (e) => errors.push(e) });
  return {
    tracker,
    written,
    errors,
    intervals,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
    tick: () => {
      for (const i of [...intervals.values()]) i.cb();
    },
    failNextWrite: () => {
      failNext = true;
    },
    total: () => written.reduce((sum, w) => sum + w.seconds, 0),
  };
}

const flushAll = () => new Promise((resolve) => setImmediate(resolve));

test("the flush interval is 60 seconds", () => {
  assert.equal(FLUSH_INTERVAL_MS, 60_000);
});

test("wholeSecondsBetween drops only the fraction and never goes negative", () => {
  assert.equal(wholeSecondsBetween(0, 59_999), 59);
  assert.equal(wholeSecondsBetween(0, 60_000), 60);
  assert.equal(wholeSecondsBetween(100, 50), 0);
});

test("each 60 second tick adds the whole elapsed seconds and saves lastPlayed", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.advance(60_000);
  h.tick();
  await flushAll();
  assert.deepEqual(h.written, [{ instanceId: "default", seconds: 60, at: h.now() }]);
});

test("a fraction of a second is carried, so the total never drifts", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.advance(90_500);
  await h.tracker.flush("default");
  assert.equal(h.total(), 90);
  h.advance(500);
  await h.tracker.flush("default");
  assert.equal(h.total(), 91);
});

test("stop counts the remaining seconds up to the exit time and ends the timer", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.advance(150_000);
  h.tick();
  await flushAll();
  h.advance(45_000);
  await h.tracker.stop("default", h.now());
  assert.equal(h.total(), 195);
  assert.equal(h.intervals.size, 0);
  assert.equal(h.tracker.isRunning("default"), false);
});

test("a session shorter than one second adds nothing", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.advance(400);
  await h.tracker.stop("default", h.now());
  assert.equal(h.written.length, 0);
});

test("a second start for a running instance is ignored", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.tracker.start("default", h.now() + 10_000);
  assert.equal(h.intervals.size, 1);
  h.advance(60_000);
  await h.tracker.stop("default", h.now());
  assert.equal(h.total(), 60);
});

test("a failed write puts the checkpoint back, so the seconds are counted on the next flush", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.advance(60_000);
  h.failNextWrite();
  await assert.rejects(h.tracker.flush("default"), /write failed/);
  assert.equal(h.total(), 0);
  h.advance(10_000);
  await h.tracker.flush("default");
  assert.equal(h.total(), 70);
});

test("a timer flush error goes to onError and does not stop the session", async () => {
  const h = harness();
  h.tracker.start("default", h.now());
  h.advance(60_000);
  h.failNextWrite();
  h.tick();
  await flushAll();
  assert.equal(h.errors.length, 1);
  assert.equal(h.tracker.isRunning("default"), true);
});

test("attach wires start and exit events from a stub, and detach removes both", async () => {
  const h = harness();
  const listeners: { start: Array<(e: { instanceId: string; startedAt: number }) => void>; exit: Array<(e: { instanceId: string; exitedAt: number }) => void> } = { start: [], exit: [] };
  const offStart: string[] = [];
  const stub: GameProcessEvents = {
    onStart: (l) => {
      listeners.start.push(l);
      return () => offStart.push("start");
    },
    onExit: (l) => {
      listeners.exit.push(l);
      return () => offStart.push("exit");
    },
  };
  const detach = h.tracker.attach(stub);
  listeners.start[0]({ instanceId: "default", startedAt: h.now() });
  assert.equal(h.tracker.isRunning("default"), true);
  h.advance(120_000);
  listeners.exit[0]({ instanceId: "default", exitedAt: h.now() });
  await flushAll();
  assert.equal(h.total(), 120);
  detach();
  assert.deepEqual(offStart.sort(), ["exit", "start"]);
});

test("gameEventsFromCore maps ladope-core's started/exited events and unsubscribes", () => {
  const core = new EventEmitter();
  const seen: unknown[] = [];
  const events = gameEventsFromCore(core);
  const offStart = events.onStart((e) => seen.push(e));
  const offExit = events.onExit((e) => seen.push(e));
  core.emit("started", { instanceId: "default", pid: 7, startedAt: 1000 });
  core.emit("exited", { instanceId: "default", pid: 7, startedAt: 1000, endedAt: 5000, code: 0, signal: null });
  assert.deepEqual(seen, [
    { instanceId: "default", startedAt: 1000 },
    { instanceId: "default", exitedAt: 5000 },
  ]);
  offStart();
  offExit();
  assert.equal(core.listenerCount("started") + core.listenerCount("exited"), 0);
});
