// Vite builds two pages into build/renderer: the main window (index.html) and the boot
// username popup (boot.html). base "./" makes the asset paths relative, so the pages work
// when Electron loads them from the app:// protocol.
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  base: "./",
  build: {
    outDir: "build/renderer",
    emptyOutDir: true,
    target: "es2020",
    rollupOptions: {
      input: {
        index: page("index.html"),
        boot: page("boot.html"),
      },
    },
  },
});
