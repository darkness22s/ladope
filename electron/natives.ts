import * as fs from "node:fs/promises";
import * as path from "node:path";
import { inflateRawSync } from "node:zlib";

// LWJGL loads its .dll files from java.library.path, so the native jars must be unpacked
// before the game starts. This is a small zip reader that needs no dependency: it reads the
// central directory, then stores (method 0) or inflates (method 8) each entry.

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

/** Lists the entries of a zip archive from its central directory. Zip64 archives are not supported. */
export function listZipEntries(buf: Buffer): ZipEntry[] {
  let eocd = -1;
  const lowest = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip archive");

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== CENTRAL_SIG) throw new Error("bad zip central directory");
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    entries.push({
      name: buf.toString("utf8", p + 46, p + 46 + nameLen),
      method: buf.readUInt16LE(p + 10),
      compressedSize: buf.readUInt32LE(p + 20),
      uncompressedSize: buf.readUInt32LE(p + 24),
      localOffset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Returns the decompressed bytes of one entry. */
export function readZipEntry(buf: Buffer, entry: ZipEntry): Buffer {
  if (buf.readUInt32LE(entry.localOffset) !== LOCAL_SIG) throw new Error(`bad local header for ${entry.name}`);
  // The local header has its own name and extra lengths, which can differ from the central ones.
  const nameLen = buf.readUInt16LE(entry.localOffset + 26);
  const extraLen = buf.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRawSync(raw);
  throw new Error(`unsupported zip method ${entry.method} for ${entry.name}`);
}

/** Turns an archive name into a relative path under the destination. Rejects absolute paths and `..`. */
function safeRelative(name: string): string {
  const parts = name.split("/");
  if (name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name) || parts.includes("..")) {
    throw new Error(`unsafe path in native jar: ${name}`);
  }
  return parts.join(path.sep);
}

async function hasSize(file: string, size: number): Promise<boolean> {
  try {
    return (await fs.stat(file)).size === size;
  } catch {
    return false;
  }
}

/**
 * Unpacks every native jar into `dest`, leaving out META-INF as Mojang's launcher does.
 * A file that already exists with the same size is kept. A DLL that is loaded by a running
 * game cannot be overwritten on Windows, so existing files are not rewritten.
 */
export async function extractNatives(jars: string[], dest: string): Promise<void> {
  await fs.mkdir(dest, { recursive: true });
  for (const jar of jars) {
    const buf = await fs.readFile(jar);
    for (const entry of listZipEntries(buf)) {
      if (entry.name.endsWith("/") || entry.name.startsWith("META-INF/")) continue;
      const target = path.join(dest, safeRelative(entry.name));
      if (await hasSize(target, entry.uncompressedSize)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, readZipEntry(buf, entry));
    }
  }
}
