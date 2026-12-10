// Types and IPC channel names shared by the main process, the preload script and the UI.
// This file has no runtime imports from Electron, so the UI can import it safely.

export interface Settings {
  username: string;
  ramMb: number;
  javaPath: string | null;
  theme: string;
}

export interface Progress {
  stage: string;
  done: number;
  total: number;
}

/** One instance (a separate game folder with its own mods). Stored in instances/<id>/instance.json. */
export interface Instance {
  id: string;
  name: string;
  createdAt: string;
  lastPlayed: string | null;
  playtimeSeconds: number;
  /** Seconds played per local day, keyed "YYYY-MM-DD". Feeds the playtime chart. */
  playtimeByDay: Record<string, number>;
}

// The API the preload script exposes as window.ladope.
export interface LadopeApi {
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  /** Boot popup: stores the offline testing username and opens the main window. */
  submitUsername(username: string): Promise<Settings>;
  listInstances(): Promise<Instance[]>;
  createInstance(name: string): Promise<Instance>;
  removeInstance(id: string): Promise<void>;
  play(instanceId: string): Promise<number>;
  onInstallProgress(listener: (progress: Progress) => void): void;
  /** Called after playtime is written, so the list and chart reload. */
  onInstancesChanged(listener: () => void): void;
}

// The preload script is sandboxed and cannot import this module at runtime,
// so it repeats these strings. Keep the two lists in sync.
export const IPC = {
  getSettings: "settings:get",
  saveSettings: "settings:save",
  bootSubmit: "boot:submit",
  listInstances: "instances:list",
  createInstance: "instances:create",
  removeInstance: "instances:remove",
  play: "game:play",
  progress: "install-progress",
  instancesChanged: "instances-changed",
} as const;
