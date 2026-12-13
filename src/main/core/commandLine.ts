import * as path from "node:path";

import type { Session } from "./auth";
import type { FabricProfile } from "./fabric";
import type { Argument, LibraryFile, VersionInfo } from "./manifest";
import { rulesAllow, WINDOWS_X64 } from "./rules";

export const MIN_MEMORY_MB = 512;
export const LAUNCHER_NAME = "Ladope";
export const LAUNCHER_VERSION = "0.1.0";

export interface CommandInput {
  javaPath: string;
  version: VersionInfo;
  /** Null only for a vanilla launch. The Fabric profile supplies the main class and extra libraries. */
  fabric: FabricProfile | null;
  librariesDir: string;
  clientJar: string;
  nativesDir: string;
  assetsDir: string;
  gameDir: string;
  /** Absolute path of the logging XML, when the version JSON has one. */
  logConfigPath: string | null;
  session: Session;
  maxMemoryMb: number;
}

export interface JavaCommand {
  file: string;
  args: string[];
}

/**
 * Fabric libraries go first, so they win over vanilla copies of the same artifact (for example ASM).
 * Each artifact (group, artifact, classifier) appears once.
 */
export function dedupeLibraries(fabric: LibraryFile[], vanilla: LibraryFile[]): LibraryFile[] {
  const seen = new Set<string>();
  const out: LibraryFile[] = [];
  for (const lib of [...fabric, ...vanilla]) {
    if (seen.has(lib.key)) continue;
    seen.add(lib.key);
    out.push(lib);
  }
  return out;
}

/** Windows class path: libraries in order, then the client jar last. Paths use Windows separators. */
export function buildClasspath(libs: LibraryFile[], librariesDir: string, clientJar: string): string {
  const entries = libs.map((lib) => path.win32.join(librariesDir, ...lib.path.split("/")));
  entries.push(clientJar);
  return entries.join(";");
}

/** Replaces `${name}` placeholders. An unknown name is an error, so it never reaches the game as literal text. */
export function substitute(template: string, vars: Record<string, string>): string {
  return template.replace(/\$\{([A-Za-z_]+)\}/g, (_m, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) throw new Error(`unknown launch placeholder: ${name}`);
    return vars[name];
  });
}

/** Keeps the arguments whose rules allow them on Windows x64, then fills in their placeholders. */
export function expandArguments(args: Argument[], vars: Record<string, string>): string[] {
  const out: string[] = [];
  for (const arg of args) {
    if (!rulesAllow(arg.rules, WINDOWS_X64)) continue;
    for (const value of arg.values) out.push(substitute(value, vars));
  }
  return out;
}

/** Hides the access token in a command line so it can be logged safely. */
export function redactArgs(args: string[], token: string): string[] {
  return token === "" ? args : args.map((a) => a.split(token).join("<redacted>"));
}

/**
 * Builds the java command that starts Minecraft with Fabric. The order is: -Xmx, the version's jvm
 * arguments (with the class path if the version does not give one), the Fabric jvm arguments, the main
 * class, then the game arguments. Throws on bad input rather than starting a broken game.
 */
export function buildJavaCommand(input: CommandInput): JavaCommand {
  if (!Number.isInteger(input.maxMemoryMb) || input.maxMemoryMb < MIN_MEMORY_MB) {
    throw new Error(`maxMemoryMb must be a whole number of at least ${MIN_MEMORY_MB}`);
  }
  if (input.javaPath.trim() === "") throw new Error("javaPath is empty");
  if (input.session.accessToken === "") throw new Error("a signed-in session with an access token is required");

  const fabricLibs = input.fabric?.libraries ?? [];
  const libs = dedupeLibraries(fabricLibs, input.version.libraries);
  const classpath = buildClasspath(libs, input.librariesDir, input.clientJar);

  const vars: Record<string, string> = {
    auth_player_name: input.session.username,
    version_name: input.version.id,
    version_type: input.version.type,
    game_directory: input.gameDir,
    assets_root: input.assetsDir,
    assets_index_name: input.version.assetIndexId,
    auth_uuid: input.session.uuid,
    auth_access_token: input.session.accessToken,
    auth_xuid: "",
    clientid: "",
    user_type: input.session.userType,
    user_properties: "{}",
    natives_directory: input.nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: LAUNCHER_VERSION,
    library_directory: input.librariesDir,
    classpath,
    classpath_separator: ";",
    resolution_width: "854",
    resolution_height: "480",
    path: input.logConfigPath ?? "",
  };

  const versionJvm = expandArguments(input.version.jvm, vars);
  const hasClasspathArg = input.version.jvm.some((a) => a.values.some((v) => v.includes("${classpath}")));
  const jvm = [
    `-Xmx${input.maxMemoryMb}M`,
    ...(hasClasspathArg ? [] : ["-cp", classpath]),
    ...versionJvm,
    ...expandArguments(input.fabric?.jvm ?? [], vars),
  ];
  if (input.version.logging !== null && input.logConfigPath !== null) {
    jvm.push(substitute(input.version.logging.argument, vars));
  }

  const mainClass = input.fabric?.mainClass ?? input.version.mainClass;
  const game = [
    ...expandArguments(input.version.game, vars),
    ...expandArguments(input.fabric?.game ?? [], vars),
  ];

  return { file: input.javaPath, args: [...jvm, mainClass, ...game] };
}
