// Preload script. It runs sandboxed, so it may only use the electron module at runtime.
// The channel names must match IPC in types.ts.
import { contextBridge, ipcRenderer } from "electron";

import type { LadopeApi, Progress, Settings } from "./types";

const api: LadopeApi = {
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<Settings>,
  saveSettings: (settings: Settings) =>
    ipcRenderer.invoke("settings:save", settings) as Promise<Settings>,
  play: (instanceId: string) => ipcRenderer.invoke("game:play", instanceId) as Promise<number>,
  onInstallProgress: (listener: (progress: Progress) => void) => {
    ipcRenderer.on("install-progress", (_event, progress: Progress) => listener(progress));
  },
};

contextBridge.exposeInMainWorld("ladope", api);
