import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type FabricProfile, FABRIC_MAVEN_URL, parseFabricProfile } from "./fabric";
import { dedupeLibraries } from "./commandLine";
import { type DownloadDeps, ensureAll, ensureFile, getBytes, getJson } from "./download";
import {
  ASSET_BASE_URL,
  findVersionEntry,
  JAVA_PLATFORM,
  JAVA_RUNTIME_INDEX_URL,
  type LibraryFile,
  parseAssetIndex,
  parseRuntimeManifest,
  parseVersionJson,
  pickJavaRuntime,
  type VersionInfo,
  VERSION_MANIFEST_URL,
} from "./manifest";
import { type CachePaths, FABRIC_LOADER_VERSION, MC_VERSION } from "./paths";

export type StageFn = (stage: string, done: number, total: number) => void;

export interface Installation {
  version: VersionInfo;
  fabric: FabricProfile;
  /** Libraries on the class path, Fabric first, duplicates removed. Paths are relative to `cache.libraries`. */
  libraries: LibraryFile[];
  /** Java executable: the managed runtime, or the custom path when one was given. */
  javaPath: string;
  logConfigPath: string | null;
}

export interface InstallOptions {
  cache: CachePaths;
  deps: DownloadDeps;
  progress: StageFn;
  /** A user-chosen java.exe / javaw.exe. When set, the managed Java 21 runtime is not downloaded. */
  customJavaPath?: string | null;
  fabricProfileUrl?: string;
}

export const fabricProfileUrl = (): string =>
  `https://meta.fabricmc.net/v2/versions/loader/${MC_VERSION}/${FABRIC_LOADER_VERSION}/profile/json`;

/**
 * A Fabric profile may leave out a library's SHA-1. Maven publishes one next to every jar (`<jar>.sha1`),
 * so it is read from there and every jar is still checked. A library with no hash at all is refused.
 */
export async function withMavenSha1(libs: LibraryFile[], deps: DownloadDeps): Promise<LibraryFile[]> {
  return Promise.all(
    libs.map(async (lib) => {
      if (lib.sha1 !== null) return lib;
      const text = (await getBytes(`${lib.url}.sha1`, deps)).toString("utf8").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (!/^[0-9a-f]{40}$/.test(text)) throw new Error(`no usable SHA-1 for ${lib.name}`);
      return { ...lib, sha1: text };
    }),
  );
}

/** Downloads and checks everything needed to start Minecraft 1.21.11 with Fabric 0.20.1. */
export async function installGame(opts: InstallOptions): Promise<Installation> {
  const { cache, deps, progress } = opts;

  // 1. Version JSON, found through Mojang's version manifest. Its SHA-1 comes from that manifest.
  const manifest = await getJson(VERSION_MANIFEST_URL, deps);
  const entry = findVersionEntry(manifest, MC_VERSION);
  await ensureFile({ url: entry.url, path: cache.versionJson, sha1: entry.sha1 }, deps);
  const version = parseVersionJson(JSON.parse(await fs.readFile(cache.versionJson, "utf8")));

  // 2. Client jar.
  await ensureFile({ url: version.clientUrl, path: cache.clientJar, sha1: version.clientSha1 }, deps);

  // 3. Fabric profile and its libraries. Fabric wins over vanilla for the same artifact.
  const fabricJson = await getJson(opts.fabricProfileUrl ?? fabricProfileUrl(), deps);
  const fabric = parseFabricProfile(fabricJson, FABRIC_MAVEN_URL);
  const libraries = await withMavenSha1(dedupeLibraries(fabric.libraries, version.libraries), deps);
  await ensureAll(
    libraries.map((lib) => ({ url: lib.url, path: path.join(cache.libraries, ...lib.path.split("/")), sha1: lib.sha1 })),
    deps,
    (d, t) => progress("Libraries", d, t),
  );

  // 4. Asset index, then every object under its own SHA-1.
  const indexPath = path.join(cache.assetsIndexes, `${version.assetIndexId}.json`);
  await ensureFile({ url: version.assetIndexUrl, path: indexPath, sha1: version.assetIndexSha1 }, deps);
  const objects = parseAssetIndex(JSON.parse(await fs.readFile(indexPath, "utf8")));
  await ensureAll(
    objects.map((o) => ({
      url: `${ASSET_BASE_URL}/${o.hash.slice(0, 2)}/${o.hash}`,
      path: path.join(cache.assetsObjects, o.hash.slice(0, 2), o.hash),
      sha1: o.hash,
    })),
    deps,
    (d, t) => progress("Assets", d, t),
  );

  // 5. Logging configuration named by the version JSON.
  let logConfigPath: string | null = null;
  if (version.logging !== null) {
    logConfigPath = path.join(cache.logConfigs, version.logging.fileId);
    await ensureFile({ url: version.logging.url, path: logConfigPath, sha1: version.logging.sha1 }, deps);
  }

  // 6. Java 21: Mojang's runtime index gives each manifest's SHA-1, and the manifest gives each file's.
  let javaPath: string;
  if (opts.customJavaPath) {
    javaPath = opts.customJavaPath;
  } else {
    const index = await getJson(JAVA_RUNTIME_INDEX_URL, deps);
    const runtime = pickJavaRuntime(index, version.javaComponent);
    const runtimeManifestPath = path.join(cache.runtimeRoot, version.javaComponent, `${version.javaComponent}-manifest.json`);
    await ensureFile({ url: runtime.url, path: runtimeManifestPath, sha1: runtime.sha1 }, deps);
    const files = parseRuntimeManifest(JSON.parse(await fs.readFile(runtimeManifestPath, "utf8")));
    const base = path.join(cache.runtimeRoot, version.javaComponent, JAVA_PLATFORM, version.javaComponent);
    await ensureAll(
      files.map((f) => ({ url: f.url, path: path.join(base, ...f.rel.split("/")), sha1: f.sha1 })),
      deps,
      (d, t) => progress("Java", d, t),
    );
    javaPath = path.join(base, "bin", "javaw.exe");
  }

  return { version, fabric, libraries, javaPath, logConfigPath };
}
