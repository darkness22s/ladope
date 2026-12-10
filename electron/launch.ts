import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import * as fs from "node:fs/promises";
import { createHash } from "node:crypto";
import * as path from "node:path";

import { type Emit, type Json, rulesAllow } from "./download";
import { type Fabric, install as installFabric } from "./fabric";
import { extractNatives } from "./natives";
import { installDefaultPack } from "./pack";
import { install as installVanilla, type Vanilla } from "./mojang";
import { cacheDir, DEFAULT_INSTANCE, instanceDir, MC_VERSION, packDir, writeAtomic } from "./paths";
import { trackPlaytime } from "./playtime";
import { loadSettings } from "./settings";
import type { Progress, Settings } from "./types";

const LAUNCHER_NAME = "Ladope";
const LAUNCHER_VERSION = "0.1.0";
// Instance ids become folder names, so only plain names are allowed.
const INSTANCE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Installs anything missing, then starts Minecraft for one instance. Resolves to the process id.
 * `report` receives a stage line at each step, so the UI always shows what is happening.
 */
export async function play(instanceId: string, report: (progress: Progress) => void): Promise<number> {
  if (!INSTANCE_ID.test(instanceId)) throw new Error(`invalid instance id: ${instanceId}`);
  // Windows folders ignore case, so "Default" would reach the default folder without its pack step.
  if (instanceId.toLowerCase() === DEFAULT_INSTANCE && instanceId !== DEFAULT_INSTANCE) {
    throw new Error(`invalid instance id: ${instanceId}`);
  }
  report({ stage: "Starting", done: 0, total: 0 });

  const settings = await loadSettings();
  const root = cacheDir();
  const gameDir = instanceDir(instanceId);
  await registerOnce(instanceId, gameDir);
  await fs.mkdir(path.join(gameDir, "mods"), { recursive: true });
  await fs.mkdir(path.join(gameDir, "logs"), { recursive: true });

  const emit: Emit = (stage, done, total) => report({ stage, done, total });
  const vanilla = await installVanilla(root, emit);
  const fabric = await installFabric(root, emit);
  // Only the Default instance gets the shipped pack. Other instances start with their own mods.
  if (instanceId === DEFAULT_INSTANCE) await installDefaultPack(packDir(), gameDir, emit);

  // LWJGL reads its native libraries from java.library.path, so they are unpacked before launch.
  report({ stage: "Unpacking natives", done: 0, total: vanilla.natives.length });
  await extractNatives(vanilla.natives, nativesDir(root));
  report({ stage: "Starting Minecraft", done: 0, total: 0 });

  const java = settings.javaPath ?? vanilla.java;
  if (!existsSync(java)) throw new Error(`Java not found at ${java}`);
  return spawnGame(java, root, gameDir, settings, vanilla, fabric);
}

/**
 * An instance must be registered (its instance.json exists) before it can be played. Only the default
 * instance is created on first play. Anything else that is not registered is an error, and nothing is written.
 */
async function ensureRegistered(instanceId: string, gameDir: string): Promise<void> {
  if (existsSync(path.join(gameDir, "instance.json"))) return;
  if (instanceId !== DEFAULT_INSTANCE) throw new Error(`instance ${instanceId} does not exist`);
  const record = { name: "Default", createdAt: new Date().toISOString(), lastPlayed: null, playtimeByDay: {} };
  await writeAtomic(path.join(gameDir, "instance.json"), Buffer.from(JSON.stringify(record, null, 2), "utf8"));
}

// Registrations run one at a time, so two first plays cannot write the same instance.json.tmp.
let registrations: Promise<unknown> = Promise.resolve();
function registerOnce(instanceId: string, gameDir: string): Promise<void> {
  const run = registrations.then(() => ensureRegistered(instanceId, gameDir));
  registrations = run.catch(() => undefined);
  return run;
}

/** Folder the native libraries are unpacked to. The game points java.library.path here. */
function nativesDir(root: string): string {
  return path.join(root, "natives", MC_VERSION);
}

/** Offline UUID, the same way Minecraft derives it: MD5 of "OfflinePlayer:<name>", as a version 3 UUID. */
export function offlineUuid(name: string): string {
  const bytes = createHash("md5").update(`OfflinePlayer:${name}`).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

/** Turns Mojang argument entries (plain strings, or objects with `rules`) into a list. */
function pushArgs(list: Json, out: string[]): void {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (typeof item === "string") {
      out.push(item);
    } else if (rulesAllow(item?.rules)) {
      const value = item?.value;
      if (typeof value === "string") {
        out.push(value);
      } else if (Array.isArray(value)) {
        for (const v of value) {
          if (typeof v === "string") out.push(v);
        }
      }
    }
  }
}

function substitute(arg: string, vars: Map<string, string>): string {
  let out = arg;
  for (const [key, value] of vars) {
    out = out.split("${" + key + "}").join(value);
  }
  return out;
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

function spawnGame(
  java: string,
  root: string,
  gameDir: string,
  settings: Settings,
  vanilla: Vanilla,
  fabric: Fabric,
): Promise<number> {
  // Class path: Fabric libraries first, so their versions win. Duplicates are dropped by group:artifact.
  const seen = new Set<string>();
  const classPath: string[] = [];
  for (const lib of [...fabric.libraries, ...vanilla.libraries]) {
    if (!seen.has(lib.key)) {
      seen.add(lib.key);
      classPath.push(lib.path);
    }
  }
  classPath.push(vanilla.clientJar);
  const classPathValue = classPath.join(";");

  const natives = nativesDir(root);
  const assetIndex = str(vanilla.version?.assetIndex?.id) ?? "legacy";
  const fabricId = str(fabric.profile?.id) ?? MC_VERSION;
  const vars = new Map<string, string>([
    // The boot username is the offline session name. Its UUID is derived from it.
    ["auth_player_name", settings.username],
    ["version_name", fabricId],
    ["game_directory", gameDir],
    ["assets_root", path.join(root, "assets")],
    ["assets_index_name", assetIndex],
    ["auth_uuid", offlineUuid(settings.username)],
    ["auth_access_token", "0"],
    ["auth_xuid", "0"],
    ["clientid", ""],
    ["user_type", "legacy"],
    ["user_properties", "{}"],
    ["version_type", "release"],
    ["natives_directory", natives],
    ["launcher_name", LAUNCHER_NAME],
    ["launcher_version", LAUNCHER_VERSION],
    ["classpath", classPathValue],
    ["classpath_separator", ";"],
    ["library_directory", path.join(root, "libraries")],
    ["resolution_width", "854"],
    ["resolution_height", "480"],
  ]);

  // Vanilla arguments first, then the Fabric additions. Placeholders are filled last.
  const jvm: string[] = [];
  pushArgs(vanilla.version?.arguments?.jvm, jvm);
  // Fabric's profile carries a "-DFabricMcEmu=" marker meant for the vanilla launcher. It is not needed here.
  pushArgs(fabric.profile?.arguments?.jvm, jvm);
  const jvmArgs = jvm.filter((a) => !a.includes("FabricMcEmu"));
  const game: string[] = [];
  pushArgs(vanilla.version?.arguments?.game, game);
  pushArgs(fabric.profile?.arguments?.game, game);

  const mainClass = str(fabric.profile?.mainClass);
  if (mainClass === null) return Promise.reject(new Error("Fabric profile has no mainClass"));

  const args = [
    `-Xmx${settings.ramMb}M`,
    ...jvmArgs.map((a) => substitute(a, vars)),
    mainClass,
    ...game.map((a) => substitute(a, vars)),
  ];

  return (async () => {
    await fs.mkdir(natives, { recursive: true });
    // Game output goes to logs/latest.log, so a crash can be read afterwards.
    const logFd = openSync(path.join(gameDir, "logs", "latest.log"), "w");

    return new Promise<number>((resolve, reject) => {
      let started = false;
      const child = spawn(java, args, {
        cwd: gameDir,
        stdio: ["ignore", logFd, logFd],
      });
      child.once("error", (err) => {
        if (!started) {
          closeSync(logFd);
          reject(new Error(`could not start Java: ${err.message}`));
        }
      });
      child.once("spawn", () => {
        started = true;
        // The parent's copy of the log handle is no longer needed. The child keeps its own.
        closeSync(logFd);
        // The game keeps running after the launcher window closes.
        child.unref();
        const pid = child.pid ?? 0;
        if (pid > 0) trackPlaytime(gameDir, child);
        resolve(pid);
      });
    });
  })();
}
