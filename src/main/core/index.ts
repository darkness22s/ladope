/**
 * Entry point for the main process. Other modules call only this file:
 *
 *   const core = new LadopeCore({ appDataDir: app.getPath("appData") });
 *   core.on("progress", ...); core.on("started", ...); core.on("exited", ...); core.on("failed", ...);
 *   await core.play({ instanceId, gameDir, maxMemoryMb });
 *
 * `play` signs in first, so it fails with LoginNotApprovedError until Mojang approves the app.
 */
import { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type AuthProvider, notApprovedAuth, type Session } from "./auth";
import { buildJavaCommand, type JavaCommand } from "./commandLine";
import { type DownloadDeps, type FetchLike, USER_AGENT } from "./download";
import { spawnGame } from "./launch";
import { type Installation, installGame } from "./install";
import { cachePaths, type CachePaths } from "./paths";

export { type AuthProvider, LoginNotApprovedError, MICROSOFT_NOT_APPROVED, notApprovedAuth, type Session } from "./auth";
export { GAME_EVENTS, type GameExited, type GameFailed, type GameStarted } from "./launch";
export { type Installation } from "./install";

export interface CoreOptions {
  /** `app.getPath("appData")`, so the cache goes to `<appData>\Ladope\`. */
  appDataDir: string;
  auth?: AuthProvider;
  /** Injected for tests. Defaults to the global fetch with the launcher's User-Agent. */
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

export interface PlayRequest {
  instanceId: string;
  /** Game folder for this instance. The caller owns instance.json and creates the instance. */
  gameDir: string;
  maxMemoryMb: number;
  /** Optional user-chosen java.exe / javaw.exe. */
  customJavaPath?: string | null;
}

export interface ProgressEvent {
  instanceId: string;
  stage: string;
  done: number;
  total: number;
}

const defaultFetch: FetchLike = (url) => fetch(url, { headers: { "User-Agent": USER_AGENT } });

/** Checks a custom Java path names an existing java.exe or javaw.exe. The Java version is not checked here. */
export async function checkCustomJava(file: string): Promise<string> {
  const base = path.basename(file).toLowerCase();
  if (base !== "javaw.exe" && base !== "java.exe") throw new Error("custom Java must be java.exe or javaw.exe");
  const st = await fs.stat(file).catch(() => null);
  if (st === null || !st.isFile()) throw new Error(`custom Java not found: ${file}`);
  return file;
}

/**
 * Events: `progress` (ProgressEvent), `started` (GameStarted), `exited` (GameExited), `failed` (GameFailed).
 * One instance of this class per app is enough.
 */
export class LadopeCore extends EventEmitter {
  private readonly cache: CachePaths;
  private readonly deps: DownloadDeps;
  private readonly auth: AuthProvider;

  constructor(opts: CoreOptions) {
    super();
    this.cache = cachePaths(opts.appDataDir);
    this.deps = { fetch: opts.fetch ?? defaultFetch, sleep: opts.sleep };
    this.auth = opts.auth ?? notApprovedAuth;
  }

  /** The cache root, `<appData>\Ladope`. */
  get cacheRoot(): string {
    return this.cache.root;
  }

  /** Signs in. Throws LoginNotApprovedError until the Microsoft app is approved. */
  login(): Promise<Session> {
    return this.auth.login();
  }

  /** Downloads and checks everything the game needs. Does not start anything. */
  install(instanceId: string, customJavaPath: string | null = null): Promise<Installation> {
    return installGame({
      cache: this.cache,
      deps: this.deps,
      customJavaPath,
      progress: (stage, done, total) => this.emit("progress", { instanceId, stage, done, total } satisfies ProgressEvent),
    });
  }

  /**
   * Signs in, installs what is missing, builds the java command and starts the game.
   * Resolves with the process id once the process has spawned. The exit comes later as `exited`.
   */
  async play(req: PlayRequest): Promise<{ pid: number }> {
    // Same rule as electron/paths.ts instanceDir: lower case only, so two ids never name one Windows folder.
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(req.instanceId)) throw new Error(`invalid instance id: ${req.instanceId}`);
    const session = await this.login();
    const customJava = req.customJavaPath ? await checkCustomJava(req.customJavaPath) : null;
    const install = await this.install(req.instanceId, customJava);

    await fs.mkdir(path.join(req.gameDir, "mods"), { recursive: true });
    const cmd: JavaCommand = buildJavaCommand({
      javaPath: install.javaPath,
      version: install.version,
      fabric: install.fabric,
      librariesDir: this.cache.libraries,
      clientJar: this.cache.clientJar,
      nativesDir: this.cache.natives,
      assetsDir: path.dirname(this.cache.assetsIndexes),
      gameDir: req.gameDir,
      logConfigPath: install.logConfigPath,
      session,
      maxMemoryMb: req.maxMemoryMb,
    });
    await fs.mkdir(this.cache.natives, { recursive: true });

    return new Promise((resolve, reject) => {
      const child = spawnGame(cmd, { instanceId: req.instanceId, gameDir: req.gameDir, events: this });
      child.once("spawn", () => resolve({ pid: child.pid ?? -1 }));
      child.once("error", (err) => reject(err));
    });
  }
}
