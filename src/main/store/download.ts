// Mod file download and install. The bytes are checked against SHA-512 before anything is written.

import { createHash } from "node:crypto";
import * as path from "node:path";

import { writeAtomic, type FileOps, realFileOps } from "./atomic";
import type { HttpGet } from "./http";
import { USER_AGENT } from "./modrinth";

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

export function sha512Hex(bytes: Uint8Array): string {
  return createHash("sha512").update(bytes).digest("hex");
}

/** Throws IntegrityError unless the bytes hash to `expected` (hex, any case). */
export function assertSha512(bytes: Uint8Array, expected: string): void {
  const actual = sha512Hex(bytes);
  if (actual !== expected.trim().toLowerCase()) {
    throw new IntegrityError(`SHA-512 mismatch: expected ${expected.trim().toLowerCase()}, got ${actual}`);
  }
}

/** Accepts a plain `.jar` file name. Anything with a path part, a drive, or `..` is refused. */
export function jarFileName(name: string): string {
  const unsafe = name !== path.basename(name) || /[\\/:\0]/.test(name) || name.includes("..") || name.startsWith(".");
  if (unsafe || !/\.jar$/i.test(name)) throw new Error(`Refusing unsafe mod file name: ${name}`);
  return name;
}

export async function downloadBytes(http: HttpGet, url: string): Promise<Uint8Array> {
  if (!url.startsWith("https://")) throw new Error(`Refusing non-HTTPS download: ${url}`);
  const res = await http(url, { "User-Agent": USER_AGENT });
  if (res.status < 200 || res.status >= 300) throw new Error(`Download failed with HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Verifies the bytes, then writes them to `<modsDir>/<filename>` through a temp file and a rename.
 * Returns the final path. On a hash mismatch nothing is written.
 */
export async function installJar(
  modsDir: string,
  file: { filename: string; sha512: string },
  bytes: Uint8Array,
  ops: FileOps = realFileOps,
): Promise<string> {
  assertSha512(bytes, file.sha512);
  const target = path.join(modsDir, jarFileName(file.filename));
  await writeAtomic(target, bytes, ops);
  return target;
}
