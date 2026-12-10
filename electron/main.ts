import { app, BrowserWindow, ipcMain, net, protocol } from "electron";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { play } from "./launch";
import { hasActiveSessions, onAllSessionsEnded } from "./playtime";
import { loadSettings, sanitize, saveSettings } from "./settings";
import { IPC, type Progress, type Settings } from "./types";

// The UI is served from a privileged app:// scheme. ES module scripts do not load
// from file:// pages, so this keeps the same build working in Electron.
const SCHEME = "app";
const UI_DIR = path.join(__dirname, "..", "renderer");

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function registerUiProtocol(): void {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const file = path.resolve(UI_DIR, rel);
    if (!file.startsWith(UI_DIR + path.sep)) {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

function registerIpc(): void {
  ipcMain.handle(IPC.getSettings, () => loadSettings());

  ipcMain.handle(IPC.saveSettings, async (_event, input: Settings) => {
    const clean = sanitize(input);
    await saveSettings(clean);
    return clean;
  });

  // Installs anything missing, then starts Minecraft for the instance. Resolves to the process id.
  ipcMain.handle(IPC.play, (event, id: unknown) =>
    play(String(id ?? ""), (progress: Progress) => {
      if (!event.sender.isDestroyed()) event.sender.send(IPC.progress, progress);
    }),
  );
}

function createWindow(): void {
  const win = new BrowserWindow({
    title: "Ladope",
    width: 720,
    height: 640,
    minWidth: 560,
    minHeight: 520,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void win.loadURL(`${SCHEME}://ladope/index.html`);
}

// One launcher at a time. A second start hands over to the open window, so one process counts
// the playtime of every game.
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.exit(0);

app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  onAllSessionsEnded(() => {
    if (BrowserWindow.getAllWindows().length === 0) app.quit();
  });
  registerUiProtocol();
  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// The game keeps running after the window closes, and its playtime is counted here.
// Stay open until the last game exits.
app.on("window-all-closed", () => {
  if (!hasActiveSessions()) app.quit();
});
