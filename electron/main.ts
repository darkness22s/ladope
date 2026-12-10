import { app, BrowserWindow, type BrowserWindowConstructorOptions, ipcMain, net, protocol } from "electron";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { createInstance, hasTrackedGames, listInstances, removeInstance } from "./instances";
import { play } from "./launch";
import { loadSettings, sanitize, saveSettings } from "./settings";
import { IPC, type Progress } from "./types";

// The UI is served from a privileged app:// scheme. ES module scripts do not load
// from file:// pages, so this keeps the same build working in Electron.
const SCHEME = "app";
const UI_DIR = path.join(__dirname, "..", "renderer");
const USERNAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Boot order: the small username popup comes first. The main window opens only after it is submitted.
let bootDone = false;
let bootWin: BrowserWindow | null = null;
let mainWin: BrowserWindow | null = null;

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

  ipcMain.handle(IPC.saveSettings, async (_event, input: unknown) => {
    const clean = sanitize(input as Parameters<typeof sanitize>[0]);
    await saveSettings(clean);
    return clean;
  });

  // The boot popup's submit. Stores the offline username, then opens the main window.
  ipcMain.handle(IPC.bootSubmit, async (_event, input: { username?: unknown }) => {
    const name = typeof input?.username === "string" ? input.username : "";
    if (!USERNAME_PATTERN.test(name)) {
      throw new Error("Use 1 to 16 letters, digits or underscores.");
    }
    const current = await loadSettings();
    const clean = sanitize({ ...current, username: name });
    await saveSettings(clean);
    bootDone = true;
    if (!mainWin) createMainWindow();
    bootWin?.close();
    return clean;
  });

  ipcMain.handle(IPC.listInstances, () => listInstances());
  ipcMain.handle(IPC.createInstance, (_event, name: unknown) => createInstance(String(name ?? "")));
  ipcMain.handle(IPC.removeInstance, (_event, id: unknown) => removeInstance(String(id ?? "")));

  // Installs anything missing, then starts Minecraft for the instance. Resolves to the process id.
  ipcMain.handle(IPC.play, (event, id: unknown) =>
    play(String(id ?? ""), (progress: Progress) => {
      if (!event.sender.isDestroyed()) event.sender.send(IPC.progress, progress);
    }),
  );
}

// The boot popup gets its own preload, which exposes only the username calls (see preload-boot.ts).
function webPreferences(preload: string = "preload.js"): BrowserWindowConstructorOptions["webPreferences"] {
  return {
    preload: path.join(__dirname, preload),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
}

/** The small popup that asks for the offline testing username. */
function createBootWindow(): void {
  bootWin = new BrowserWindow({
    title: "Ladope",
    width: 380,
    height: 280,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: webPreferences("preload-boot.js"),
  });
  bootWin.once("ready-to-show", () => bootWin?.show());
  bootWin.on("closed", () => {
    bootWin = null;
  });
  void bootWin.loadURL(`${SCHEME}://ladope/boot.html`);
}

function createMainWindow(): void {
  mainWin = new BrowserWindow({
    title: "Ladope",
    width: 960,
    height: 640,
    minWidth: 720,
    minHeight: 520,
    autoHideMenuBar: true,
    show: false,
    webPreferences: webPreferences(),
  });
  mainWin.once("ready-to-show", () => mainWin?.show());
  mainWin.on("closed", () => {
    mainWin = null;
  });
  void mainWin.loadURL(`${SCHEME}://ladope/index.html`);
}

app.whenReady().then(() => {
  registerUiProtocol();
  registerIpc();
  createBootWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (bootDone) createMainWindow();
      else createBootWindow();
    }
  });
});

app.on("window-all-closed", () => {
  // A running game keeps counting playtime after the window closes, so the app stays up until it exits.
  if (!hasTrackedGames()) app.quit();
});
