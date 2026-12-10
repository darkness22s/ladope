import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { deflateRawSync } from "node:zlib";

import { extractNatives, listZipEntries, readZipEntry } from "./natives";

// Builds a small zip in memory. Entries are stored, or deflated when `deflate` is set.
function makeZip(entries: { name: string; data: Buffer; deflate: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const body = e.deflate ? deflateRawSync(e.data) : e.data;
    const method = e.deflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);

    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test("lists stored and deflated entries and reads both back", () => {
  const text = Buffer.from("hello natives ".repeat(20));
  const zip = makeZip([
    { name: "lwjgl.dll", data: Buffer.from("MZ-stored"), deflate: false },
    { name: "glfw/glfw.dll", data: text, deflate: true },
  ]);
  const entries = listZipEntries(zip);
  assert.deepEqual(
    entries.map((e) => e.name),
    ["lwjgl.dll", "glfw/glfw.dll"],
  );
  assert.equal(readZipEntry(zip, entries[0]).toString("utf8"), "MZ-stored");
  assert.equal(readZipEntry(zip, entries[1]).equals(text), true);
});

test("rejects bytes that are not a zip archive", () => {
  assert.throws(() => listZipEntries(Buffer.from("not a zip at all, just text")), /not a zip archive/);
});

test("extracts natives and leaves out META-INF", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-natives-"));
  try {
    const jar = path.join(dir, "lwjgl-natives.jar");
    await fs.writeFile(
      jar,
      makeZip([
        { name: "META-INF/MANIFEST.MF", data: Buffer.from("Manifest-Version: 1.0"), deflate: false },
        { name: "lwjgl.dll", data: Buffer.from("dll-bytes"), deflate: true },
        { name: "sub/", data: Buffer.alloc(0), deflate: false },
      ]),
    );
    const dest = path.join(dir, "natives");
    await extractNatives([jar], dest);
    assert.equal(await fs.readFile(path.join(dest, "lwjgl.dll"), "utf8"), "dll-bytes");
    await assert.rejects(fs.stat(path.join(dest, "META-INF")));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("refuses entries that escape the natives folder", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ladope-natives-"));
  try {
    const jar = path.join(dir, "evil.jar");
    await fs.writeFile(jar, makeZip([{ name: "../evil.dll", data: Buffer.from("x"), deflate: false }]));
    await assert.rejects(extractNatives([jar], path.join(dir, "natives")), /unsafe path/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
