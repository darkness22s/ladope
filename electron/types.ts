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

// The API the preload script exposes as window.ladope.
export interface LadopeApi {
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<Settings>;
  play(instanceId: string): Promise<number>;
  onInstallProgress(listener: (progress: Progress) => void): void;
}

// The preload script is sandboxed and cannot import this module at runtime,
// so it repeats these strings. Keep the two lists in sync.
export const IPC = {
  getSettings: "settings:get",
  saveSettings: "settings:save",
  play: "game:play",
  progress: "install-progress",
} as const;
