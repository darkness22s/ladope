// Preload for the boot popup only. The popup can read settings and submit the username, and nothing else.
// It must not reach play, settings:save or the instance calls, which the main window's preload exposes.
// The channel names must match IPC in types.ts.
import { contextBridge, ipcRenderer } from "electron";

import type { Settings } from "./types";

const api = {
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<Settings>,
  submitUsername: (username: string) =>
    ipcRenderer.invoke("boot:submit", { username }) as Promise<Settings>,
};

contextBridge.exposeInMainWorld("ladope", api);
