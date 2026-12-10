import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { addPlaytime, localDay } from "./playtime";

test("localDay gives the local calendar day with zero padding", () => {
  assert.equal(localDay(new Date(2026, 0, 5, 12)), "2026-01-05");
  assert.equal(localDay(new Date(2026, 11, 31, 23)), "2026-12-31");
});

test("addPlaytime adds to today's bucket and keeps the other fields", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-playtime-"));
  try {
    const before = {
      name: "Main",
      createdAt: "2026-01-01T00:00:00.000Z",
      lastPlayed: null,
      playtimeByDay: { "2026-01-04": 100 },
    };
    await fs.writeFile(path.join(dir, "instance.json"), JSON.stringify(before), "utf8");

    const now = new Date(2026, 0, 5, 10, 0, 0);
    await addPlaytime(dir, 60, now);
    await addPlaytime(dir, 60, now);

    const after = JSON.parse(await fs.readFile(path.join(dir, "instance.json"), "utf8"));
    assert.deepEqual(after.playtimeByDay, { "2026-01-04": 100, "2026-01-05": 120 });
    assert.equal(after.name, "Main");
    assert.equal(after.createdAt, "2026-01-01T00:00:00.000Z");
    assert.equal(after.lastPlayed, now.toISOString());
    assert.equal("playtimeSeconds" in after, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("addPlaytime leaves an unreadable instance.json alone", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-playtime-"));
  try {
    const file = path.join(dir, "instance.json");
    await fs.writeFile(file, "{ not json", "utf8");
    await assert.rejects(addPlaytime(dir, 60, new Date(2026, 0, 5, 10)));
    assert.equal(await fs.readFile(file, "utf8"), "{ not json");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
