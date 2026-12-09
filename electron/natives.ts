import { inflateRawSync } from "node:zlib";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/**
 * Extracts a native library jar (such as lwjgl-3.3.3-natives-windows.jar) into `dest`.
 * Skips META-INF and directory entries, the same way the vanilla launcher does.
 * Uses only Node's built-in zlib, so no zip dependency is needed.
 */
export async function extractNatives(jar: string, dest: string): Promise<void> {
  const data = await fs.readFile(jar);
  await fs.mkdir(dest, { recursive: true });
  const resolvedDest = path.resolve(dest);

  // End of central directory record: search backwards, it sits within the last 64 KiB plus 22 bytes.
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`not a zip file: ${jar}`);

  const count = data.readUInt16LE(eocd + 10);
  let pos = data.readUInt32LE(eocd + 16);

  for (let n = 0; n < count; n++) {
    if (data.readUInt32LE(pos) !== CENTRAL_SIG) throw new Error(`bad central directory in ${jar}`);
    const method = data.readUInt16LE(pos + 10);
    const compSize = data.readUInt32LE(pos + 20);
    const nameLen = data.readUInt16LE(pos + 28);
    const extraLen = data.readUInt16LE(pos + 30);
    const commentLen = data.readUInt16LE(pos + 32);
    const localOffset = data.readUInt32LE(pos + 42);
    const name = data.toString("utf8", pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || name.startsWith("META-INF/")) continue;

    const target = path.resolve(resolvedDest, name);
    // Refuse entries that would land outside the natives folder.
    if (target !== resolvedDest && !target.startsWith(resolvedDest + path.sep)) continue;

    if (data.readUInt32LE(localOffset) !== LOCAL_SIG) throw new Error(`bad local header in ${jar}`);
    const localNameLen = data.readUInt16LE(localOffset + 26);
    const localExtraLen = data.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const raw = data.subarray(start, start + compSize);

    let bytes: Buffer;
    if (method === 0) {
      bytes = Buffer.from(raw);
    } else if (method === 8) {
      bytes = inflateRawSync(raw);
    } else {
      throw new Error(`unsupported zip method ${method} for ${name} in ${jar}`);
    }

    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
}
