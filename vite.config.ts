// Vite settings for the Tauri shell. Port 1420 matches devUrl in src-tauri/tauri.conf.json.
export default {
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    target: "es2020",
  },
};
