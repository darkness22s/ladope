import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { readJsonOrNull, serialize, writeJsonAtomic } from "./atomic";
import { InstanceStore, localDay, newInstance, totalPlaytimeSeconds, withPlaytime } from "./instances";
import { GlobalSettingsStore, sanitizeGlobal, RAM_MAX_MB, RAM_MIN_MB } from "./settings";

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "ladope-store-"));
}

test("serialize runs tasks for one key in order, even when the first is slow", async () => {
  const order: string[] = [];
  const slow = serialize("k", async () => {
    await new Promise((r) => setTimeout(r, 20));
    order.push("first");
  });
  const fast = serialize("k", async () => {
    order.push("second");
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ["first", "second"]);
});

test("concurrent instance updates do not lose each other's changes", async () => {
  const dir = await tempDir();
  const store = new InstanceStore(path.join(dir, "instances"));
  await writeJsonAtomic(store.fileOf("default"), newInstance("default", "Default"));
  await Promise.all([
    store.update("default", (c) => ({ ...c, playtimeSeconds: c.playtimeSeconds + 60 })),
    store.update("default", (c) => ({ ...c, playtimeSeconds: c.playtimeSeconds + 60 })),
    store.update("default", (c) => ({ ...c, mods: [...c.mods, { projectId: "p", versionId: "v", title: "P", filename: "p.jar", sha512: "00", incompatibleWith: [], installedAt: "t" }] })),
  ]);
  const read = await store.read("default");
  assert.equal(read.playtimeSeconds, 120);
  assert.equal(read.mods.length, 1);
  assert.deepEqual(await fs.readdir(store.dirOf("default")), ["instance.json"]);
});

test("a missing instance reads as defaults, and corrupt JSON is kept as .bad", async () => {
  const dir = await tempDir();
  const store = new InstanceStore(path.join(dir, "instances"));
  const missing = await store.read("new-one");
  assert.equal(missing.playtimeSeconds, 0);
  assert.deepEqual(missing.mods, []);

  await fs.mkdir(store.dirOf("broken"), { recursive: true });
  await fs.writeFile(store.fileOf("broken"), "{not json");
  assert.equal((await store.read("broken")).playtimeSeconds, 0);
  assert.equal(await fs.readFile(`${store.fileOf("broken")}.bad`, "utf8"), "{not json");
});

test("an instance id that could escape the folder is refused", () => {
  const store = new InstanceStore("/root/instances");
  assert.throws(() => store.dirOf("../etc"), /Invalid instance id/);
  assert.throws(() => store.dirOf("a/b"), /Invalid instance id/);
});

test("totalPlaytimeSeconds adds the instances together", () => {
  assert.equal(totalPlaytimeSeconds([{ playtimeSeconds: 10 }, { playtimeSeconds: 32 }]), 42);
});

test("global settings save at once and merge partial changes", async () => {
  const dir = await tempDir();
  const settings = new GlobalSettingsStore(dir);
  const first = await settings.update({ ramMb: 6144 });
  assert.equal(first.ramMb, 6144);
  const second = await settings.update({ theme: "light" });
  assert.equal(second.ramMb, 6144);
  assert.equal(second.theme, "light");
  assert.deepEqual(await settings.get(), second);
  assert.deepEqual(await fs.readdir(dir), ["settings.json"]);
});

test("sanitizeGlobal clamps RAM and replaces bad values with defaults", () => {
  assert.equal(sanitizeGlobal({ ramMb: 10 }).ramMb, RAM_MIN_MB);
  assert.equal(sanitizeGlobal({ ramMb: 10_000_000 }).ramMb, RAM_MAX_MB);
  assert.equal(sanitizeGlobal({ ramMb: Number.NaN }).ramMb, 4096);
  assert.equal(sanitizeGlobal({ javaPath: "   " }).javaPath, null);
});

test("readJsonOrNull returns null for a missing file", async () => {
  const dir = await tempDir();
  assert.equal(await readJsonOrNull(path.join(dir, "none.json")), null);
});

test("instance updates keep keys other code wrote, and playtime lands in the day bucket too", async () => {
  const dir = await tempDir();
  const store = new InstanceStore(path.join(dir, "instances"));
  await fs.mkdir(store.dirOf("default"), { recursive: true });
  // Written by electron/instances.ts: no playtimeSeconds, a per-day map, and a key this store does not know.
  await fs.writeFile(
    store.fileOf("default"),
    JSON.stringify({ name: "Default", createdAt: "2026-01-01T00:00:00Z", lastPlayed: null, playtimeByDay: { "2026-01-02": 90 }, extra: 1 }),
  );
  assert.equal((await store.read("default")).playtimeSeconds, 90, "the total is never below the day buckets");
  const at = new Date(2026, 0, 3, 12).getTime();
  await store.update("default", (c) => withPlaytime(c, 60, at));
  const raw = JSON.parse(await fs.readFile(store.fileOf("default"), "utf8"));
  assert.equal(raw.extra, 1);
  assert.equal(raw.createdAt, "2026-01-01T00:00:00Z");
  assert.deepEqual(raw.playtimeByDay, { "2026-01-02": 90, [localDay(new Date(at))]: 60 });
  assert.equal(raw.playtimeSeconds, 150);
  assert.equal(raw.lastPlayed, new Date(at).toISOString());
});

test("instance ids follow electron/paths.ts: lower case only", () => {
  const store = new InstanceStore("/root/instances");
  assert.throws(() => store.dirOf("Default"), /Invalid instance id/);
  assert.ok(store.dirOf("my-pack-2").endsWith("my-pack-2"));
});

test("a settings change keeps keys this store does not own, such as the player name", async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, "settings.json"), JSON.stringify({ username: "Alex", ramMb: 4096, javaPath: null, theme: "dark" }));
  await new GlobalSettingsStore(dir).update({ ramMb: 6144 });
  const raw = JSON.parse(await fs.readFile(path.join(dir, "settings.json"), "utf8"));
  assert.equal(raw.username, "Alex");
  assert.equal(raw.ramMb, 6144);
});
