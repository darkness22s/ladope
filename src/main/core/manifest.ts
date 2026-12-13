import { mavenKey, mavenRelPath } from "./paths";
import { type Rule, rulesAllow, WINDOWS_X64 } from "./rules";

export const VERSION_MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
/** Mojang's Java runtime index. Each entry names a manifest, and that manifest's SHA-1 is in the index. */
export const JAVA_RUNTIME_INDEX_URL =
  "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
export const JAVA_PLATFORM = "windows-x64";
export const ASSET_BASE_URL = "https://resources.download.minecraft.net";
export const LIBRARY_BASE_URL = "https://libraries.minecraft.net/";

/** A jvm or game argument: its value(s), kept only when its rules allow it on this machine. */
export interface Argument {
  values: string[];
  rules?: Rule[];
}

export interface LibraryFile {
  /** `group:artifact` (plus classifier) key, used to drop duplicates. */
  key: string;
  name: string;
  /** Path relative to the libraries folder, forward slashes. */
  path: string;
  url: string;
  sha1: string | null;
}

export interface VersionInfo {
  id: string;
  type: string;
  mainClass: string;
  clientUrl: string;
  clientSha1: string | null;
  libraries: LibraryFile[];
  assetIndexId: string;
  assetIndexUrl: string;
  assetIndexSha1: string | null;
  javaComponent: string;
  javaMajorVersion: number | null;
  jvm: Argument[];
  game: Argument[];
  logging: { argument: string; fileId: string; url: string; sha1: string | null } | null;
}

export interface AssetObject {
  hash: string;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Finds a version in Mojang's version manifest. Returns its JSON URL and SHA-1. */
export function findVersionEntry(manifest: unknown, id: string): { url: string; sha1: string | null } {
  const entry = arr(isObj(manifest) ? manifest.versions : undefined).find(
    (v): v is Obj => isObj(v) && v.id === id,
  );
  const url = str(entry?.url);
  if (entry === undefined || url === null) throw new Error(`${id} is not in Mojang's version manifest`);
  return { url, sha1: str(entry.sha1) };
}

function parseRules(v: unknown): Rule[] | undefined {
  return Array.isArray(v) ? (v as Rule[]) : undefined;
}

export function parseArguments(list: unknown[]): Argument[] {
  const out: Argument[] = [];
  for (const item of list) {
    if (typeof item === "string") {
      out.push({ values: [item] });
    } else if (isObj(item)) {
      const raw = item.value;
      const values = typeof raw === "string" ? [raw] : arr(raw).filter((x): x is string => typeof x === "string");
      out.push({ values, rules: parseRules(item.rules) });
    }
  }
  return out;
}

/**
 * Reads a version JSON (for example 1.21.11). Libraries are reduced to the ones allowed on Windows x64.
 * Natives that use the old `natives` field are rejected: 1.21.11 never ships them, so one would be a mistake.
 */
export function parseVersionJson(json: unknown, ctx = WINDOWS_X64): VersionInfo {
  if (!isObj(json)) throw new Error("version JSON is not an object");
  const id = str(json.id);
  const mainClass = str(json.mainClass);
  const client = isObj(json.downloads) && isObj(json.downloads.client) ? json.downloads.client : null;
  const clientUrl = str(client?.url);
  const assetIndex = isObj(json.assetIndex) ? json.assetIndex : null;
  if (id === null || mainClass === null) throw new Error("version JSON is missing id or mainClass");
  if (clientUrl === null) throw new Error(`${id}: no client download`);
  if (assetIndex === null || str(assetIndex.id) === null || str(assetIndex.url) === null) {
    throw new Error(`${id}: no asset index`);
  }

  const libraries: LibraryFile[] = [];
  for (const lib of arr(json.libraries)) {
    if (!isObj(lib) || !rulesAllow(parseRules(lib.rules), ctx)) continue;
    const name = str(lib.name) ?? "";
    if (isObj(lib.natives) && str(lib.natives.windows) !== null) {
      throw new Error(`${id}: old-style natives entry ${name} is not supported by this core`);
    }
    const downloads = isObj(lib.downloads) ? lib.downloads : {};
    const artifact = isObj(downloads.artifact) ? downloads.artifact : null;
    const rel = str(artifact?.path) ?? mavenRelPath(name);
    const url = str(artifact?.url) ?? (rel === null ? null : `${LIBRARY_BASE_URL}${rel}`);
    const key = mavenKey(name);
    if (rel === null || url === null || key === null) throw new Error(`${id}: bad library ${name}`);
    libraries.push({
      key,
      name,
      path: rel,
      url,
      sha1: str(artifact?.sha1),
    });
  }

  const logging = isObj(json.logging) && isObj(json.logging.client) ? json.logging.client : null;
  const logFile = logging && isObj(logging.file) ? logging.file : null;
  const logArg = str(logging?.argument);
  const logUrl = str(logFile?.url);
  const javaVersion = isObj(json.javaVersion) ? json.javaVersion : {};

  return {
    id,
    type: str(json.type) ?? "release",
    mainClass,
    clientUrl,
    clientSha1: str(client?.sha1),
    libraries,
    assetIndexId: str(assetIndex.id) as string,
    assetIndexUrl: str(assetIndex.url) as string,
    assetIndexSha1: str(assetIndex.sha1),
    javaComponent: str(javaVersion.component) ?? "jre-legacy",
    javaMajorVersion: typeof javaVersion.majorVersion === "number" ? javaVersion.majorVersion : null,
    jvm: parseArguments(arr(isObj(json.arguments) ? json.arguments.jvm : undefined)),
    game: parseArguments(arr(isObj(json.arguments) ? json.arguments.game : undefined)),
    logging:
      logArg !== null && logUrl !== null && str(logFile?.id) !== null
        ? { argument: logArg, fileId: str(logFile?.id) as string, url: logUrl, sha1: str(logFile?.sha1) }
        : null,
  };
}

/** Reads an asset index into a list of distinct object hashes. Each object is stored under its own SHA-1. */
export function parseAssetIndex(json: unknown): AssetObject[] {
  const objects = isObj(json) && isObj(json.objects) ? json.objects : {};
  // Many asset names share one object, so each hash is listed once.
  const seen = new Set<string>();
  for (const v of Object.values(objects)) {
    const hash = isObj(v) ? str(v.hash) : null;
    if (hash === null || !/^[0-9a-f]{40}$/.test(hash)) throw new Error("asset index has a bad hash");
    seen.add(hash);
  }
  return [...seen].map((hash) => ({ hash }));
}

/** Picks the Java 21 runtime component for Windows x64 out of Mojang's runtime index. */
export function pickJavaRuntime(index: unknown, component: string): { url: string; sha1: string } {
  const entries = isObj(index) && isObj(index[JAVA_PLATFORM]) ? (index[JAVA_PLATFORM] as Obj)[component] : undefined;
  const first = arr(entries)[0];
  const manifest = isObj(first) && isObj(first.manifest) ? first.manifest : null;
  const url = str(manifest?.url);
  const sha1 = str(manifest?.sha1);
  if (url === null || sha1 === null) throw new Error(`no ${component} runtime for ${JAVA_PLATFORM}`);
  return { url, sha1 };
}

export interface RuntimeFile {
  /** Path relative to the runtime root, e.g. `bin/javaw.exe`. */
  rel: string;
  url: string;
  sha1: string;
}

/** Lists the regular files in a runtime manifest. Folders and links are rebuilt or skipped, not downloaded. */
export function parseRuntimeManifest(json: unknown): RuntimeFile[] {
  const files = isObj(json) && isObj(json.files) ? json.files : {};
  const out: RuntimeFile[] = [];
  for (const [rel, entry] of Object.entries(files)) {
    if (!isObj(entry) || entry.type !== "file") continue;
    const raw = isObj(entry.downloads) && isObj(entry.downloads.raw) ? entry.downloads.raw : null;
    const url = str(raw?.url);
    const sha1 = str(raw?.sha1);
    if (url === null || sha1 === null) throw new Error(`runtime file ${rel} has no raw download`);
    out.push({ rel, url, sha1 });
  }
  return out;
}
