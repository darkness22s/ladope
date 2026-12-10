// Preload for the boot popup only: settings read and username submit, nothing else.
import { contextBridge, ipcRenderer } from "electron";

import type { Settings } from "./types";

const api = {
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<Settings>,
  submitUsername: (username: string) =>
    ipcRenderer.invoke("boot:submit", { username }) as Promise<Settings>,
};

contextBridge.exposeInMainWorld("ladope", api);
