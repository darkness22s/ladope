import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";

import type { Session } from "./auth";
import { buildClasspath, buildJavaCommand, dedupeLibraries, expandArguments, redactArgs, substitute } from "./commandLine";
import { parseFabricProfile } from "./fabric";
import { parseVersionJson } from "./manifest";

// Fixtures only. No Mojang or Fabric file is read.
const version = parseVersionJson({
  id: "1.21.11",
  type: "release",
  mainClass: "net.minecraft.client.main.Main",
  downloads: { client: { sha1: "00", url: "https://piston-meta.mojang.com/client.jar" } },
  assetIndex: { id: "17", sha1: "11", url: "https://piston-meta.mojang.com/index.json" },
  javaVersion: { component: "java-runtime-delta", majorVersion: 21 },
  arguments: {
    jvm: [
      { rules: [{ action: "allow", os: { name: "windows" } }], value: "-Dos.name=Windows" },
      { rules: [{ action: "allow", os: { name: "osx" } }], value: "-XstartOnFirstThread" },
      "-Djava.library.path=${natives_directory}",
      "-cp",
      "${classpath}",
    ],
    game: [
      "--username",
      "${auth_player_name}",
      "--version",
      "${version_name}",
      "--gameDir",
      "${game_directory}",
      "--assetsDir",
      "${assets_root}",
      "--assetIndex",
      "${assets_index_name}",
      "--accessToken",
      "${auth_access_token}",
      { rules: [{ action: "allow", features: { is_demo_user: true } }], value: "--demo" },
    ],
  },
  libraries: [
    { name: "org.ow2.asm:asm:9.8", downloads: { artifact: { path: "org/ow2/asm/asm/9.8/asm-9.8.jar", sha1: "aa", size: 1, url: "https://libraries.minecraft.net/a.jar" } } },
    { name: "com.mojang:logging:1.2.7", downloads: { artifact: { path: "com/mojang/logging/1.2.7/logging-1.2.7.jar", sha1: "bb", size: 1, url: "https://libraries.minecraft.net/b.jar" } } },
  ],
});

const fabric = parseFabricProfile({
  mainClass: "net.fabricmc.loader.impl.launch.knot.KnotClient",
  libraries: [
    { name: "net.fabricmc:fabric-loader:0.20.1", url: "https://maven.fabricmc.net/" },
    { name: "org.ow2.asm:asm:9.9", url: "https://maven.fabricmc.net/" },
  ],
  arguments: { jvm: ["-DFabricMcEmu=true"], game: [] },
});

const session: Session = { username: "Steve", uuid: "0123", accessToken: "tok-secret", userType: "msa" };
const LIBS = "C:\\cache\\libraries";
const CLIENT = "C:\\cache\\versions\\1.21.11\\1.21.11.jar";
const NATIVES = "C:\\cache\\natives\\1.21.11";
const BASE = {
  javaPath: "C:\\cache\\runtime\\java-runtime-delta\\windows-x64\\java-runtime-delta\\bin\\javaw.exe",
  version,
  librariesDir: LIBS,
  clientJar: CLIENT,
  nativesDir: NATIVES,
  assetsDir: "C:\\cache\\assets",
  gameDir: "C:\\cache\\instances\\default",
  logConfigPath: null,
  session,
  maxMemoryMb: 4096,
  fabric: null,
};

test("dedupeLibraries keeps Fabric's copy and drops the vanilla duplicate", () => {
  const f = [{ key: "org.ow2.asm:asm", name: "f", path: "f.jar", url: "u", sha1: null }];
  const v = [
    { key: "org.ow2.asm:asm", name: "v", path: "v.jar", url: "u", sha1: null },
    { key: "com.mojang:logging", name: "l", path: "l.jar", url: "u", sha1: null },
  ];
  assert.deepEqual(dedupeLibraries(f, v).map((l) => l.name), ["f", "l"]);
});

test("buildClasspath joins Windows paths with ';' and puts the client jar last", () => {
  const cp = buildClasspath([{ key: "a", name: "a", path: "x/y/z.jar", url: "", sha1: null }], LIBS, CLIENT);
  assert.equal(cp, `C:\\cache\\libraries\\x\\y\\z.jar;${CLIENT}`);
});

test("substitute fills known placeholders and rejects unknown ones", () => {
  assert.equal(substitute("--u ${name}", { name: "Steve" }), "--u Steve");
  assert.throws(() => substitute("${nope}", {}), /unknown launch placeholder: nope/);
});

test("expandArguments keeps only the arguments whose rules allow Windows", () => {
  const out = expandArguments(version.jvm, { natives_directory: "N", classpath: "C" });
  assert.deepEqual(out, ["-Dos.name=Windows", "-Djava.library.path=N", "-cp", "C"]);
});

test("buildJavaCommand for a Fabric launch: memory, class path, main class, game args", () => {
  const cmd = buildJavaCommand({ ...BASE, fabric });
  assert.equal(cmd.file, BASE.javaPath);
  assert.equal(cmd.args[0], "-Xmx4096M");
  assert.ok(cmd.args.includes("-Dos.name=Windows"));
  assert.ok(!cmd.args.includes("-XstartOnFirstThread"));
  assert.ok(cmd.args.includes(`-Djava.library.path=${NATIVES}`));
  assert.ok(cmd.args.includes("-DFabricMcEmu=true"));

  const cpIndex = cmd.args.indexOf("-cp");
  assert.equal(cpIndex > 0 && cmd.args.filter((a) => a === "-cp").length, 1, "exactly one -cp");
  const cp = cmd.args[cpIndex + 1];
  assert.ok(cp.endsWith(CLIENT), "client jar is last on the class path");
  assert.ok(cp.includes("fabric-loader-0.20.1.jar"));

  const mainIndex = cmd.args.indexOf("net.fabricmc.loader.impl.launch.knot.KnotClient");
  assert.ok(mainIndex > cpIndex, "main class comes after the jvm arguments");
  assert.deepEqual(cmd.args.slice(mainIndex + 1, mainIndex + 3), ["--username", "Steve"]);
  assert.ok(!cmd.args.includes("--demo"), "feature-gated arguments are left out");
});

test("Fabric's ASM replaces the vanilla copy on the class path", () => {
  const args = buildJavaCommand({ ...BASE, fabric }).args;
  const cp = args[args.indexOf("-cp") + 1];
  assert.ok(cp.includes(path.win32.join(LIBS, "org", "ow2", "asm", "asm", "9.9", "asm-9.9.jar")));
  assert.ok(!cp.includes("asm-9.8.jar"));
});

test("a vanilla launch uses the version's main class and adds -cp when the version has none", () => {
  const noCp = { ...version, jvm: version.jvm.filter((a) => !a.values.includes("-cp") && !a.values.includes("${classpath}")) };
  const cmd = buildJavaCommand({ ...BASE, version: noCp, fabric: null });
  assert.equal(cmd.args.includes("net.minecraft.client.main.Main"), true);
  assert.equal(cmd.args[cmd.args.indexOf("-cp") + 1].endsWith(CLIENT), true);
});

test("the log configuration argument is added when a log file is given", () => {
  const logPath = "C:\\cache\\assets\\log_configs\\client-1.12.xml";
  const withLog = { ...version, logging: { argument: "-Dlog4j.configurationFile=${path}", fileId: "x", url: "", sha1: null } };
  const cmd = buildJavaCommand({ ...BASE, version: withLog, logConfigPath: logPath, fabric: null });
  assert.ok(cmd.args.includes(`-Dlog4j.configurationFile=${logPath}`));
});

test("buildJavaCommand refuses bad input instead of building a broken command", () => {
  assert.throws(() => buildJavaCommand({ ...BASE, maxMemoryMb: 256 }), /at least 512/);
  assert.throws(() => buildJavaCommand({ ...BASE, maxMemoryMb: 2048.5 }), /whole number/);
  assert.throws(() => buildJavaCommand({ ...BASE, session: { ...session, accessToken: "" } }), /access token/);
  assert.throws(() => buildJavaCommand({ ...BASE, javaPath: " " }), /javaPath is empty/);
});

test("redactArgs hides the access token so the command can be logged", () => {
  const cmd = buildJavaCommand({ ...BASE, fabric });
  const safe = redactArgs(cmd.args, session.accessToken);
  assert.ok(!safe.join(" ").includes("tok-secret"));
  assert.ok(safe.includes("<redacted>"));
});
