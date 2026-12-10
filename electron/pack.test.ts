import assert from "node:assert/strict";
import { test } from "node:test";

import { parseManifest } from "./pack";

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

test("rejects an entry with no download unless it is marked for review", () => {
  assert.throws(() => parseManifest(manifest([entry({ download: null })])), /needs a download/);
  const m = parseManifest(manifest([entry({ download: null, needsReview: true })]));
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
