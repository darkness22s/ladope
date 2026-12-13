// Shared types for the mod store, the instance file and the settings files.
// Nothing here imports Electron, so every module can be unit-tested with plain Node.

export const MC_VERSION = "1.21.11";
export const MOD_LOADER = "fabric";

export type VersionType = "release" | "beta" | "alpha";
export type DependencyType = "required" | "optional" | "incompatible" | "embedded";

export interface ModFile {
  url: string;
  filename: string;
  primary: boolean;
  size: number;
  sha512: string;
}

export interface ModDependency {
  /** Modrinth project id. Null when the dependency only names a version. */
  projectId: string | null;
  versionId: string | null;
  dependencyType: DependencyType;
}

export interface ModVersion {
  id: string;
  projectId: string;
  name: string;
  versionNumber: string;
  versionType: VersionType;
  datePublished: string;
  dependencies: ModDependency[];
  files: ModFile[];
}

export interface SearchHit {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  downloads: number;
  iconUrl: string | null;
}

export interface SearchPage {
  hits: SearchHit[];
  offset: number;
  totalHits: number;
}

export interface ModProject {
  id: string;
  slug: string;
  title: string;
}

/** One mod recorded in an instance's instance.json. */
export interface InstalledMod {
  projectId: string;
  versionId: string;
  title: string;
  filename: string;
  sha512: string;
  /** Project ids this version declares as incompatible. Checked when another mod is added. */
  incompatibleWith: string[];
  installedAt: string;
}

export interface InstanceSettings {
  /** Null means "use the global value". */
  ramMb: number | null;
  javaPath: string | null;
}

/**
 * Shape of instances/<id>/instance.json. The launcher in electron/ reads the same file (electron/types.ts
 * `Instance`): it needs `name` and `createdAt`, and derives its total from `playtimeByDay`. Both are kept here.
 * Keys this module does not know are kept as they are on every write.
 */
export interface InstanceFile {
  id: string;
  name: string;
  createdAt: string;
  mcVersion: string;
  loader: string;
  /** Total seconds played. Never less than the sum of `playtimeByDay`. */
  playtimeSeconds: number;
  /** Seconds played per local day, keyed "YYYY-MM-DD". Feeds the playtime chart. */
  playtimeByDay: Record<string, number>;
  /** ISO time of the last session start or playtime flush. Null if never played. */
  lastPlayed: string | null;
  settings: InstanceSettings;
  mods: InstalledMod[];
}

/** Shape of settings.json (global). */
export interface GlobalSettings {
  ramMb: number;
  javaPath: string | null;
  theme: string;
  lastInstance: string | null;
}
