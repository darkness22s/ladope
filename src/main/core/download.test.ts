import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { ChecksumError, ensureFile, type FetchLike, sha1Hex, sha1Matches, verifySha1 } from "./download";
import { withMavenSha1 } from "./install";

// These tests use fixtures and a fake fetch. Nothing is downloaded from Mojang.
const ABC_SHA1 = "a9993e364706816aba3e25717850c26c9cd0d89d";
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function fakeFetch(body: Uint8Array, status = 200): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    };
  };
  return { fetch, calls };
}

const noSleep = async (): Promise<void> => {};

test("sha1Hex matches the known digest of 'abc'", () => {
  assert.equal(sha1Hex(enc("abc")), ABC_SHA1);
});

test("sha1Matches ignores hex case and rejects other digests", () => {
  assert.equal(sha1Matches(enc("abc"), ABC_SHA1.toUpperCase()), true);
  assert.equal(sha1Matches(enc("abd"), ABC_SHA1), false);
});

test("verifySha1: null skips the check, a mismatch throws ChecksumError", () => {
  verifySha1("https://example.test/x", enc("abc"), null);
  verifySha1("https://example.test/x", enc("abc"), ABC_SHA1);
  assert.throws(
    () => verifySha1("https://example.test/x", enc("abd"), ABC_SHA1),
    (err: unknown) => err instanceof ChecksumError && err.code === "CHECKSUM_MISMATCH",
  );
});

test("ensureFile writes a file whose SHA-1 matches and skips it on the next call", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ladope-core-"));
  try {
    const file = path.join(dir, "nested", "x.txt");
    const { fetch, calls } = fakeFetch(enc("abc"));
    const job = { url: "https://example.test/x.txt", path: file, sha1: ABC_SHA1 };

    assert.equal(await ensureFile(job, { fetch, sleep: noSleep }), true);
    assert.equal(await readFile(file, "utf8"), "abc");
    assert.equal(await ensureFile(job, { fetch, sleep: noSleep }), false);
    assert.equal(calls.length, 1, "an existing matching file must not be downloaded again");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensureFile rejects a bad download and leaves no file behind", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ladope-core-"));
  try {
    const file = path.join(dir, "x.txt");
    const { fetch } = fakeFetch(enc("tampered"));
    await assert.rejects(
      ensureFile({ url: "https://example.test/x.txt", path: file, sha1: ABC_SHA1 }, { fetch, sleep: noSleep }),
      ChecksumError,
    );
    await assert.rejects(stat(file));
    assert.deepEqual(await readdir(dir), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensureFile replaces a corrupted existing file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "ladope-core-"));
  try {
    const file = path.join(dir, "x.txt");
    await writeFile(file, "damaged");
    const { fetch } = fakeFetch(enc("abc"));
    assert.equal(await ensureFile({ url: "https://example.test/x", path: file, sha1: ABC_SHA1 }, { fetch, sleep: noSleep }), true);
    assert.equal(await readFile(file, "utf8"), "abc");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("withMavenSha1 fills a missing Fabric SHA-1 from the Maven .sha1 file and refuses a bad one", async () => {
  const lib = { key: "net.fabricmc:x", name: "net.fabricmc:x:1", path: "net/fabricmc/x/1/x-1.jar", url: "https://maven.fabricmc.net/net/fabricmc/x/1/x-1.jar", sha1: null };
  const seen: string[] = [];
  const ok: FetchLike = async (url) => {
    seen.push(url);
    return { ok: true, status: 200, arrayBuffer: async () => enc(`${ABC_SHA1.toUpperCase()}  x-1.jar\n`).buffer as ArrayBuffer };
  };
  const [filled] = await withMavenSha1([lib], { fetch: ok, sleep: noSleep });
  assert.equal(filled.sha1, ABC_SHA1);
  assert.deepEqual(seen, [`${lib.url}.sha1`]);
  const bad: FetchLike = async () => ({ ok: true, status: 200, arrayBuffer: async () => enc("<html>").buffer as ArrayBuffer });
  await assert.rejects(withMavenSha1([lib], { fetch: bad, sleep: noSleep }), /no usable SHA-1/);
});
