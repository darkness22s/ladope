import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { assertSha512, installJar, IntegrityError, jarFileName, sha512Hex } from "./download";
import { realFileOps, type FileOps, writeAtomic } from "./atomic";

// SHA-512 of the empty string, from FIPS 180-4.
const EMPTY_SHA512 =
  "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e";

test("sha512Hex matches the known digest of empty input", () => {
  assert.equal(sha512Hex(new Uint8Array()), EMPTY_SHA512);
});

test("assertSha512 accepts a matching digest in any letter case", () => {
  assert.doesNotThrow(() => assertSha512(new Uint8Array(), EMPTY_SHA512.toUpperCase()));
});

test("assertSha512 rejects a different digest", () => {
  const bytes = Buffer.from("tampered jar");
  assert.throws(() => assertSha512(bytes, EMPTY_SHA512), IntegrityError);
});

test("jarFileName refuses paths, traversal and non-jar names", () => {
  assert.equal(jarFileName("sodium-0.6.13.jar"), "sodium-0.6.13.jar");
  for (const bad of ["../x.jar", "a/b.jar", "a\\b.jar", "C:x.jar", ".hidden.jar", "mod.zip", "x..jar"]) {
    assert.throws(() => jarFileName(bad), /unsafe|Refusing/, bad);
  }
});

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "ladope-dl-"));
}

test("installJar writes the verified bytes to the final name and leaves no temp file", async () => {
  const dir = await tempDir();
  const bytes = new Uint8Array(Buffer.from("jar bytes"));
  const file = { filename: "m.jar", sha512: sha512Hex(bytes) };
  const target = await installJar(dir, file, bytes);
  assert.equal(target, path.join(dir, "m.jar"));
  assert.deepEqual(new Uint8Array(await fs.readFile(target)), bytes);
  assert.deepEqual(await fs.readdir(dir), ["m.jar"]);
});

test("installJar on a hash mismatch writes nothing and keeps an existing file", async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, "m.jar"), "old");
  await assert.rejects(installJar(dir, { filename: "m.jar", sha512: EMPTY_SHA512 }, new Uint8Array(Buffer.from("new"))), IntegrityError);
  assert.equal(await fs.readFile(path.join(dir, "m.jar"), "utf8"), "old");
  assert.deepEqual(await fs.readdir(dir), ["m.jar"]);
});

test("writeAtomic: a failed rename leaves the old file intact and removes the temp file", async () => {
  const dir = await tempDir();
  const target = path.join(dir, "settings.json");
  await fs.writeFile(target, "old");
  const failingRename: FileOps = { ...realFileOps, rename: async () => { throw new Error("disk gone"); } };
  await assert.rejects(writeAtomic(target, Buffer.from("new"), failingRename), /disk gone/);
  assert.equal(await fs.readFile(target, "utf8"), "old");
  assert.deepEqual(await fs.readdir(dir), ["settings.json"]);
});

test("writeAtomic writes through a temp file, so the temp file is what gets renamed", async () => {
  const dir = await tempDir();
  const target = path.join(dir, "instance.json");
  const seen: Array<[string, string]> = [];
  const spy: FileOps = {
    ...realFileOps,
    rename: async (from, to) => {
      seen.push([path.basename(from), path.basename(to)]);
      await realFileOps.rename(from, to);
    },
  };
  await writeAtomic(target, Buffer.from("{}"), spy);
  assert.equal(seen.length, 1);
  assert.match(seen[0][0], /^instance\.json\.[0-9a-f]+\.tmp$/);
  assert.equal(seen[0][1], "instance.json");
  assert.equal(await fs.readFile(target, "utf8"), "{}");
});
