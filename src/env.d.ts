import type { LadopeApi } from "../electron/types";

declare global {
  interface Window {
    // Exposed by electron/preload.ts through contextBridge.
    ladope: LadopeApi;
  }
}

export {};
