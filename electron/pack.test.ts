import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { installDefaultPack, parseManifest } from "./pack";

const SHA512 = "a".repeat(128);
const SHA1 = "b".repeat(40);

function entry(over: Record<string, unknown>): Record<string, unknown> {
  return {
    kind: "mod",
    file: "example-1.0.jar",
    enabled: true,
    needsReview: false,
    project: null,
    version: null,
    download: { url: "https://cdn.modrinth.com/data/abc/versions/def/example-1.0.jar", size: 1, sha1: SHA1, sha512: SHA512 },
    ...over,
  };
}

function manifest(entries: Record<string, unknown>[]): Record<string, unknown> {
  return { schema: 1, name: "Default", packVersion: "1", minecraft: "1.21.11", loader: "fabric", loaderVersion: "0.20.1", entries };
}

test("accepts a valid manifest, including a disabled mod", () => {
  const m = parseManifest(manifest([entry({}), entry({ file: "other.jar.disabled", enabled: false })]));
  assert.equal(m.entries.length, 2);
  assert.equal(m.entries[1].enabled, false);
});

test("rejects a path instead of a plain file name", () => {
  assert.throws(() => parseManifest(manifest([entry({ file: "../evil.jar" })])), /plain file name/);
});

test("rejects a mod whose name does not match its enabled flag", () => {
  assert.throws(() => parseManifest(manifest([entry({ enabled: false })])), /enabled flag/);
});

test("accepts an entry with no Modrinth download, because the bundle is the source", () => {
  const m = parseManifest(manifest([entry({ download: null })]));
  assert.equal(m.entries[0].download, null);
});

test("rejects downloads that do not come from the Modrinth CDN", () => {
  const bad = entry({ download: { url: "https://example.com/x.jar", size: 1, sha1: SHA1, sha512: SHA512 } });
  assert.throws(() => parseManifest(manifest([bad])), /Modrinth CDN/);
});

test("rejects a malformed hash", () => {
  const bad = entry({ download: { url: "https://cdn.modrinth.com/x.jar", size: 1, sha1: SHA1, sha512: "XYZ" } });
  assert.throws(() => parseManifest(manifest([bad])), /sha512/);
});

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** A bundled pack with an enabled mod, a disabled mod, a mod flagged needsReview (still bundled) and a resource pack. */
async function fixture(): Promise<{ base: string; packRoot: string; gameDir: string }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-pack-test-"));
  const packRoot = path.join(base, "pack");
  const gameDir = path.join(base, "instance");
  for (const dir of ["mods", "resourcepacks", "overrides"]) {
    await fs.mkdir(path.join(packRoot, dir), { recursive: true });
  }
  await fs.mkdir(gameDir, { recursive: true });

  const listed = (kind: string, file: string, enabled: boolean, needsReview: boolean) => ({
    kind,
    file,
    enabled,
    needsReview,
    note: null,
    project: null,
    version: null,
    download: null,
  });
  const pack = {
    schema: 1,
    name: "Default",
    packVersion: "7",
    minecraft: "1.21.11",
    loader: "fabric",
    loaderVersion: "0.20.1",
    entries: [
      listed("mod", "on.jar", true, false),
      listed("mod", "off.jar.disabled", false, false),
      listed("mod", "held.jar", true, true),
      listed("resourcepack", "pack.zip", true, false),
    ],
  };
  await fs.writeFile(path.join(packRoot, "default-pack.json"), JSON.stringify(pack));
  await fs.writeFile(path.join(packRoot, "overrides", "options.txt"), "");
  await fs.writeFile(path.join(packRoot, "mods", "on.jar"), "on");
  await fs.writeFile(path.join(packRoot, "mods", "off.jar.disabled"), "off");
  await fs.writeFile(path.join(packRoot, "mods", "held.jar"), "held");
  await fs.writeFile(path.join(packRoot, "resourcepacks", "pack.zip"), "pack");
  return { base, packRoot, gameDir };
}

test("installs every bundled file, including needsReview ones, keeps disabled mods disabled, copies resource packs", async () => {
  const { base, packRoot, gameDir } = await fixture();
  try {
    await installDefaultPack(packRoot, gameDir, () => {});
    assert.equal(await fs.readFile(path.join(gameDir, "mods", "on.jar"), "utf8"), "on");
    assert.equal(await fs.readFile(path.join(gameDir, "mods", "off.jar.disabled"), "utf8"), "off");
    assert.equal(await exists(path.join(gameDir, "mods", "off.jar")), false);
    assert.equal(await fs.readFile(path.join(gameDir, "mods", "held.jar"), "utf8"), "held");
    assert.equal(await fs.readFile(path.join(gameDir, "resourcepacks", "pack.zip"), "utf8"), "pack");
    assert.equal(await exists(path.join(gameDir, "options.txt")), true);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("reports every bundled file that cannot be copied, and does not mark the install done", async () => {
  const { base, packRoot, gameDir } = await fixture();
  try {
    await fs.rm(path.join(packRoot, "mods", "on.jar"));
    await fs.rm(path.join(packRoot, "resourcepacks", "pack.zip"));
    await assert.rejects(
      installDefaultPack(packRoot, gameDir, () => {}),
      /mods\/on\.jar[\s\S]*resourcepacks\/pack\.zip/,
    );
    assert.equal(await exists(path.join(gameDir, "default-pack.state.json")), false);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("does nothing on a second run with the same packVersion", async () => {
  const { base, packRoot, gameDir } = await fixture();
  try {
    await installDefaultPack(packRoot, gameDir, () => {});
    await fs.rm(path.join(gameDir, "mods", "on.jar"));
    await installDefaultPack(packRoot, gameDir, () => {});
    assert.equal(await exists(path.join(gameDir, "mods", "on.jar")), false);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
