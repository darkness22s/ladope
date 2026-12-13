import * as path from "node:path";

export const MC_VERSION = "1.21.11";
export const FABRIC_LOADER_VERSION = "0.20.1";
/** Folder under %APPDATA% that holds every cache file. The repo never receives these. */
export const APP_DIR_NAME = "Ladope";

/**
 * Cache layout under `<appData>\Ladope\minecraft\`. Shared by every instance, and the same layout and folder
 * the existing launcher in electron/ uses, so the two never download the same files twice.
 */
export interface CachePaths {
  root: string;
  versionDir: string;
  versionJson: string;
  clientJar: string;
  libraries: string;
  assetsIndexes: string;
  assetsObjects: string;
  logConfigs: string;
  runtimeRoot: string;
  natives: string;
}

export function cachePaths(appDataDir: string): CachePaths {
  const root = path.join(appDataDir, APP_DIR_NAME);
  const cache = path.join(root, "minecraft");
  const versionDir = path.join(cache, "versions", MC_VERSION);
  return {
    root,
    versionDir,
    versionJson: path.join(versionDir, `${MC_VERSION}.json`),
    clientJar: path.join(versionDir, `${MC_VERSION}.jar`),
    libraries: path.join(cache, "libraries"),
    assetsIndexes: path.join(cache, "assets", "indexes"),
    assetsObjects: path.join(cache, "assets", "objects"),
    logConfigs: path.join(cache, "assets", "log_configs"),
    runtimeRoot: path.join(cache, "runtime"),
    natives: path.join(cache, "natives", MC_VERSION),
  };
}

export interface MavenName {
  group: string;
  artifact: string;
  version: string;
  classifier: string | null;
}

/** Parses `group:artifact:version[:classifier]`. Returns null when the name is malformed. */
export function parseMavenName(name: string): MavenName | null {
  const parts = name.split(":");
  if (parts.length < 3 || parts.length > 4 || parts.some((p) => p.length === 0)) return null;
  return {
    group: parts[0],
    artifact: parts[1],
    version: parts[2],
    classifier: parts[3] ?? null,
  };
}

/** Relative jar path inside a Maven repository, e.g. `org/ow2/asm/asm/9.10.1/asm-9.10.1.jar`. */
export function mavenRelPath(name: string): string | null {
  const m = parseMavenName(name);
  if (m === null) return null;
  const suffix = m.classifier === null ? "" : `-${m.classifier}`;
  return `${m.group.split(".").join("/")}/${m.artifact}/${m.version}/${m.artifact}-${m.version}${suffix}.jar`;
}

/** Key used to drop duplicate libraries. Two jars with the same key cannot both be on the class path. */
export function mavenKey(name: string): string | null {
  const m = parseMavenName(name);
  if (m === null) return null;
  return m.classifier === null ? `${m.group}:${m.artifact}` : `${m.group}:${m.artifact}:${m.classifier}`;
}
