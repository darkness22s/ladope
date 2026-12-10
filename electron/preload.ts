// Preload script. It runs sandboxed, so it may only use the electron module at runtime.
// The channel names must match IPC in types.ts.
import { contextBridge, ipcRenderer } from "electron";

import type { Instance, LadopeApi, Progress, Settings } from "./types";

const api: LadopeApi = {
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<Settings>,
  saveSettings: (settings: Settings) =>
    ipcRenderer.invoke("settings:save", settings) as Promise<Settings>,
  submitUsername: (username: string) =>
    ipcRenderer.invoke("boot:submit", { username }) as Promise<Settings>,
  listInstances: () => ipcRenderer.invoke("instances:list") as Promise<Instance[]>,
  createInstance: (name: string) =>
    ipcRenderer.invoke("instances:create", name) as Promise<Instance>,
  removeInstance: (id: string) => ipcRenderer.invoke("instances:remove", id) as Promise<void>,
  play: (instanceId: string) => ipcRenderer.invoke("game:play", instanceId) as Promise<number>,
  onInstallProgress: (listener: (progress: Progress) => void) => {
    ipcRenderer.on("install-progress", (_event, progress: Progress) => listener(progress));
  },
  onInstancesChanged: (listener: () => void) => {
    ipcRenderer.on("instances-changed", () => listener());
  },
};

contextBridge.exposeInMainWorld("ladope", api);
