import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import * as fs from "node:fs/promises";
import { createHash } from "node:crypto";
import * as path from "node:path";

import { type Emit, type Json, rulesAllow } from "./download";
import { type Fabric, install as installFabric } from "./fabric";
import { installDefaultPack } from "./pack";
import { install as installVanilla, type Vanilla } from "./mojang";
import { cacheDir, DEFAULT_INSTANCE, instanceDir, MC_VERSION, packDir } from "./paths";
import { trackPlaytime } from "./instances";
import { loadSettings } from "./settings";
import type { Progress, Settings } from "./types";

const LAUNCHER_NAME = "Ladope";
const LAUNCHER_VERSION = "0.1.0";

/**
 * Installs anything missing, then starts Minecraft for one instance. Resolves to the process id.
 * `report` receives install progress. Playtime is counted until the game exits.
 */
export async function play(instanceId: string, report: (progress: Progress) => void): Promise<number> {
  const settings = await loadSettings();
  const root = cacheDir();
  const gameDir = instanceDir(instanceId);
  await fs.mkdir(path.join(gameDir, "mods"), { recursive: true });
  await fs.mkdir(path.join(gameDir, "logs"), { recursive: true });

  const emit: Emit = (stage, done, total) => report({ stage, done, total });
  const vanilla = await installVanilla(root, emit);
  const fabric = await installFabric(root, emit);
  // The shipped pack (mods, resource packs, settings) belongs to the Default instance only.
  // Other instances start from Fabric alone, so they stay empty until the user adds mods.
  if (instanceId === DEFAULT_INSTANCE) await installDefaultPack(packDir(), gameDir, emit);

  const java = settings.javaPath ?? vanilla.java;
  if (!existsSync(java)) throw new Error(`Java not found at ${java}`);
  const pid = await spawnGame(java, root, gameDir, settings, vanilla, fabric);
  if (pid > 0) trackPlaytime(instanceId, pid);
  return pid;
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

  const natives = path.join(root, "natives", MC_VERSION);
  const assetIndex = str(vanilla.version?.assetIndex?.id) ?? "legacy";
  const fabricId = str(fabric.profile?.id) ?? MC_VERSION;
  const vars = new Map<string, string>([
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
  pushArgs(fabric.profile?.arguments?.jvm, jvm);
  const game: string[] = [];
  pushArgs(vanilla.version?.arguments?.game, game);
  pushArgs(fabric.profile?.arguments?.game, game);

  const mainClass = str(fabric.profile?.mainClass);
  if (mainClass === null) return Promise.reject(new Error("Fabric profile has no mainClass"));

  const args = [
    `-Xmx${settings.ramMb}M`,
    ...jvm.map((a) => substitute(a, vars)),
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
        resolve(child.pid ?? 0);
      });
    });
  })();
}
