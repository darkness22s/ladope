// Fixture tests for the default-pack capture. The fixture is a temporary SK Launcher-style folder with
// real bytes. Modrinth is replaced by an in-memory fake, so no network is used.
// Run: node --test scripts/capture-default-pack.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { matchFiles, writePack } from "./capture-default-pack.mjs";

const sha1 = (b) => createHash("sha1").update(b).digest("hex");
const sha512 = (b) => createHash("sha512").update(b).digest("hex");
const CDN = "https://cdn.modrinth.com/data/";

/** A Modrinth version whose primary file is the given bytes (or another file, when `extra` is set). */
function versionFor(bytes, { projectId, versionId, sha512Override, extra = [] } = {}) {
  const url = `${CDN}${projectId}/versions/${versionId}/${versionId}.jar`;
  return {
    id: versionId,
    project_id: projectId,
    version_number: "1.0.0",
    files: [
      ...extra,
      {
        url,
        size: bytes.length,
        hashes: { sha1: sha1(bytes), sha512: sha512Override ?? sha512(bytes) },
      },
    ],
  };
}

function fileRow(kind, name, bytes) {
  return { kind, file: name, sha1: sha1(bytes), sha512: sha512(bytes), size: bytes.length, enabled: !name.endsWith(".disabled") };
}

const ALPHA = Buffer.from("alpha mod bytes");
const BETA = Buffer.from("beta mod bytes, disabled");
const PACK = Buffer.from("resource pack bytes");

test("matches by SHA-1 among several files in one version, and records disabled mods with enabled false", () => {
  const otherFile = { url: `${CDN}x/other.jar`, size: 3, hashes: { sha1: "0".repeat(40), sha512: "0".repeat(128) } };
  const versions = {
    [sha1(ALPHA)]: versionFor(ALPHA, { projectId: "aaa", versionId: "v-alpha", extra: [otherFile] }),
    [sha1(BETA)]: versionFor(BETA, { projectId: "bbb", versionId: "v-beta" }),
  };
  const projects = {
    aaa: { id: "aaa", slug: "alpha", title: "Alpha", client_side: "required", server_side: "unsupported" },
    bbb: { id: "bbb", slug: "beta", title: "Beta", client_side: "optional", server_side: "required" },
  };
  const { entries, flagged } = matchFiles(
    [fileRow("mod", "alpha-1.0.jar", ALPHA), fileRow("mod", "beta-2.0.jar.disabled", BETA)],
    versions,
    projects,
  );
  assert.deepEqual(flagged, []);
  assert.equal(entries.length, 2);

  const alpha = entries[0];
  assert.equal(alpha.path, "mods/alpha-1.0.jar");
  assert.equal(alpha.enabled, true);
  assert.equal(alpha.hashes.sha1, sha1(ALPHA));
  assert.equal(alpha.hashes.sha512, sha512(ALPHA));
  assert.deepEqual(alpha.downloads, [`${CDN}aaa/versions/v-alpha/v-alpha.jar`]);
  assert.deepEqual(alpha.env, { client: "required", server: "unsupported" });

  const beta = entries[1];
  assert.equal(beta.path, "mods/beta-2.0.jar.disabled");
  assert.equal(beta.enabled, false);
  assert.equal(beta.fileSize, BETA.length);
  assert.deepEqual(beta.env, { client: "optional", server: "required" });
});

test("flags a file whose SHA-1 matches but whose SHA-512 does not", () => {
  const versions = { [sha1(ALPHA)]: versionFor(ALPHA, { projectId: "aaa", versionId: "v1", sha512Override: "f".repeat(128) }) };
  const { entries, flagged } = matchFiles([fileRow("mod", "alpha.jar", ALPHA)], versions, {});
  assert.equal(entries.length, 0);
  assert.equal(flagged[0].file, "alpha.jar");
  assert.match(flagged[0].reason, /SHA-512/);
});

test("flags a file with no Modrinth match, and keeps the enabled flag on it", () => {
  const { entries, flagged } = matchFiles([fileRow("mod", "home-made.jar.disabled", BETA)], {}, {});
  assert.equal(entries.length, 0);
  assert.deepEqual(flagged, [
    { kind: "mod", file: "home-made.jar.disabled", sha1: sha1(BETA), enabled: false, reason: "no Modrinth match" },
  ]);
});

/** A fake Modrinth: answers version_files for known hashes and projects for known ids. Records every request. */
function fakeModrinth(versions, projects) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body });
    let body;
    if (url.endsWith("/version_files")) {
      const { hashes, algorithm } = JSON.parse(init.body);
      assert.equal(algorithm, "sha1");
      body = Object.fromEntries(hashes.filter((h) => versions[h]).map((h) => [h, versions[h]]));
    } else if (url.includes("/projects?ids=")) {
      const ids = JSON.parse(decodeURIComponent(new URL(url).searchParams.get("ids")));
      body = ids.filter((id) => projects[id]).map((id) => projects[id]);
    } else {
      throw new Error(`unexpected request ${url}`);
    }
    return { ok: true, status: 200, headers: new Headers(), json: async () => body };
  };
  return { fetchImpl, calls };
}

async function fixture() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-capture-test-"));
  const source = path.join(base, "sk");
  const out = path.join(base, "pack");
  const write = async (rel, data) => {
    await fs.mkdir(path.dirname(path.join(source, rel)), { recursive: true });
    await fs.writeFile(path.join(source, rel), data);
  };
  await write("mods/alpha-1.0.jar", ALPHA);
  await write("mods/beta-2.0.jar.disabled", BETA);
  await write("mods/own-mod.jar", "own mod bytes");
  await write("mods/unknown.jar", "unknown bytes");
  await write("resourcepacks/pack.zip", PACK);
  await write("config/mod.json", "{}");
  await write("config/accounts.json", "secret");
  await write("config/deep/tokens.token", "secret");
  await write("config/auth/state.dat", "secret");
  await write("config/somemod/session-cache.json", "secret");
  await write("options.txt", "lang:en_us");
  // Never copied, even though they sit in the same folder:
  await write("versions/1.21.11/1.21.11.jar", "client");
  await write("libraries/lib.jar", "lib");
  await write("assets/indexes/1.json", "{}");
  await write("logs/latest.log", "log");
  await write("saves/world/level.dat", "save");
  return { base, source, out };
}

test("writes an .mrpack index, copies only the allowed files and never copies game or account files", async () => {
  const { base, source, out } = await fixture();
  try {
    const versions = {
      [sha1(ALPHA)]: versionFor(ALPHA, { projectId: "aaa", versionId: "v-alpha" }),
      [sha1(BETA)]: versionFor(BETA, { projectId: "bbb", versionId: "v-beta" }),
      [sha1(PACK)]: versionFor(PACK, { projectId: "ccc", versionId: "v-pack" }),
    };
    const projects = {
      aaa: { id: "aaa", slug: "alpha", title: "Alpha", client_side: "required", server_side: "unsupported" },
      bbb: { id: "bbb", slug: "beta", title: "Beta", client_side: "required", server_side: "unsupported" },
      ccc: { id: "ccc", slug: "pack", title: "Pack", client_side: "required", server_side: "unsupported" },
    };
    const { fetchImpl, calls } = fakeModrinth(versions, projects);

    const result = await writePack({
      source,
      out,
      name: "Default",
      allow: ["own-mod.jar"],
      force: false,
      fetchImpl,
    });

    // Lookups: one SHA-1 batch, then one project batch.
    assert.equal(calls.filter((c) => c.url.endsWith("/version_files")).length, 1);
    const lookedUp = JSON.parse(calls[0].body).hashes.sort();
    assert.deepEqual(lookedUp, [sha1(ALPHA), sha1(BETA), sha1(PACK), sha1("own mod bytes"), sha1("unknown bytes")].sort());

    const index = JSON.parse(await fs.readFile(path.join(out, "modrinth.index.json"), "utf8"));
    assert.equal(index.formatVersion, 1);
    assert.equal(index.name, "Default");
    assert.deepEqual(index.dependencies, { minecraft: "1.21.11", "fabric-loader": "0.20.1" });
    assert.deepEqual(index.files.map((f) => f.path).sort(), [
      "mods/alpha-1.0.jar",
      "mods/beta-2.0.jar.disabled",
      "resourcepacks/pack.zip",
    ]);
    const beta = index.files.find((f) => f.path === "mods/beta-2.0.jar.disabled");
    assert.equal(beta.enabled, false);
    assert.equal(index.files.find((f) => f.path === "mods/alpha-1.0.jar").enabled, true);

    assert.equal(result.matched, 3);
    assert.deepEqual(result.shipped, ["mods/own-mod.jar"]);
    assert.deepEqual(result.held, ["unknown.jar"]);
    const report = JSON.parse(await fs.readFile(path.join(out, "capture-report.json"), "utf8"));
    assert.deepEqual(report.flagged.map((f) => f.file), ["own-mod.jar", "unknown.jar"]);

    // Overrides: config (minus secrets), options.txt, the allowed flagged mod. Nothing else.
    const overrides = path.join(out, "overrides");
    assert.equal(await fs.readFile(path.join(overrides, "config", "mod.json"), "utf8"), "{}");
    assert.equal(await fs.readFile(path.join(overrides, "options.txt"), "utf8"), "lang:en_us");
    assert.equal(await fs.readFile(path.join(overrides, "mods", "own-mod.jar"), "utf8"), "own mod bytes");
    const all = await listAll(overrides);
    assert.deepEqual(all.sort(), ["config/mod.json", "mods/own-mod.jar", "options.txt"]);
    assert.equal(await exists(path.join(out, "mods")), false, "matched jars are never stored");
    assert.equal(await exists(path.join(out, "resourcepacks")), false, "matched packs are never stored");
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("refuses to replace an existing index unless forced", async () => {
  const { base, source, out } = await fixture();
  try {
    const { fetchImpl } = fakeModrinth({}, {});
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, "modrinth.index.json"), "{}");
    await assert.rejects(writePack({ source, out, name: "Default", allow: [], force: false, fetchImpl }), /--force/);
    assert.equal(await fs.readFile(path.join(out, "modrinth.index.json"), "utf8"), "{}");
    await writePack({ source, out, name: "Default", allow: [], force: true, fetchImpl });
    assert.notEqual(await fs.readFile(path.join(out, "modrinth.index.json"), "utf8"), "{}");
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("never deletes an existing overrides/ folder without --force, even with no index yet", async () => {
  const { base, source, out } = await fixture();
  try {
    const { fetchImpl } = fakeModrinth({}, {});
    const own = path.join(out, "overrides", "resourcepacks", "mine.zip");
    await fs.mkdir(path.dirname(own), { recursive: true });
    await fs.writeFile(own, "owner's pack");
    await assert.rejects(writePack({ source, out, name: "Default", allow: [], force: false, fetchImpl }), /--force/);
    assert.equal(await fs.readFile(own, "utf8"), "owner's pack");
    assert.equal(await exists(path.join(out, "modrinth.index.json")), false);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function listAll(dir, rel = "") {
  const out = [];
  for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...(await listAll(dir, r)));
    else out.push(r.split(path.sep).join("/"));
  }
  return out;
}
