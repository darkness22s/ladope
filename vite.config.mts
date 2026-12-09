// Vite builds the UI into build/renderer. base "./" makes the asset paths relative,
// so the page works when Electron loads it from the app:// protocol.
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    outDir: "build/renderer",
    emptyOutDir: true,
    target: "es2020",
  },
});
