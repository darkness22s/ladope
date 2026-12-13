import assert from "node:assert/strict";
import { test } from "node:test";

import { parseFabricProfile } from "./fabric";
import {
  findVersionEntry,
  parseAssetIndex,
  parseRuntimeManifest,
  parseVersionJson,
  pickJavaRuntime,
} from "./manifest";
import { mavenKey, mavenRelPath } from "./paths";
import { rulesAllow } from "./rules";

// Small fixtures shaped like Mojang's files. They are not copies of the live data.
const versionManifest = {
  latest: { release: "1.21.11", snapshot: "1.21.11" },
  versions: [
    { id: "1.21.10", url: "https://piston-meta.mojang.com/v1/packages/a/1.21.10.json", sha1: "1111" },
    { id: "1.21.11", url: "https://piston-meta.mojang.com/v1/packages/b/1.21.11.json", sha1: "2222" },
  ],
};

const versionJson = {
  id: "1.21.11",
  type: "release",
  mainClass: "net.minecraft.client.main.Main",
  downloads: { client: { sha1: "3333", size: 10, url: "https://piston-meta.mojang.com/client.jar" } },
  assetIndex: { id: "17", sha1: "4444", url: "https://piston-meta.mojang.com/index.json" },
  javaVersion: { component: "java-runtime-delta", majorVersion: 21 },
  logging: {
    client: {
      argument: "-Dlog4j.configurationFile=${path}",
      file: { id: "client-1.12.xml", sha1: "5555", url: "https://piston-meta.mojang.com/log.xml" },
      type: "log4j2-xml",
    },
  },
  arguments: {
    jvm: [
      "-XX:+UseG1GC",
      { rules: [{ action: "allow", os: { name: "windows" } }], value: ["-Dos.name=Windows"] },
      { rules: [{ action: "allow", os: { name: "osx" } }], value: "-XstartOnFirstThread" },
      "-Djava.library.path=${natives_directory}",
      "-cp",
      "${classpath}",
    ],
    game: [
      "--username",
      "${auth_player_name}",
      { rules: [{ action: "allow", features: { is_demo_user: true } }], value: "--demo" },
      "--version",
      "${version_name}",
    ],
  },
  libraries: [
    { name: "org.ow2.asm:asm:9.8", downloads: { artifact: { path: "org/ow2/asm/asm/9.8/asm-9.8.jar", sha1: "aa", size: 1, url: "https://libraries.minecraft.net/org/ow2/asm/asm/9.8/asm-9.8.jar" } } },
    {
      name: "org.lwjgl:lwjgl:3.3.3:natives-windows",
      downloads: { artifact: { path: "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar", sha1: "bb", size: 1, url: "https://libraries.minecraft.net/x-natives-windows.jar" } },
      rules: [{ action: "allow", os: { name: "windows" } }],
    },
    {
      name: "org.lwjgl:lwjgl-glfw:3.3.3:natives-macos",
      downloads: { artifact: { path: "org/lwjgl/lwjgl-glfw/3.3.3/x.jar", sha1: "cc", size: 1, url: "https://libraries.minecraft.net/x.jar" } },
      rules: [{ action: "allow", os: { name: "osx" } }],
    },
  ],
};

test("findVersionEntry finds 1.21.11 and rejects a missing version", () => {
  assert.deepEqual(findVersionEntry(versionManifest, "1.21.11"), {
    url: "https://piston-meta.mojang.com/v1/packages/b/1.21.11.json",
    sha1: "2222",
  });
  assert.throws(() => findVersionEntry(versionManifest, "9.9.9"), /not in Mojang's version manifest/);
});

test("parseVersionJson keeps Windows libraries and reads the client, assets and logging", () => {
  const v = parseVersionJson(versionJson);
  assert.equal(v.id, "1.21.11");
  assert.equal(v.clientSha1, "3333");
  assert.equal(v.assetIndexId, "17");
  assert.equal(v.javaComponent, "java-runtime-delta");
  assert.equal(v.javaMajorVersion, 21);
  assert.deepEqual(
    v.libraries.map((l) => l.key),
    ["org.ow2.asm:asm", "org.lwjgl:lwjgl:natives-windows"],
  );
  assert.equal(v.libraries[0].sha1, "aa");
  assert.equal(v.logging?.fileId, "client-1.12.xml");
});

test("parseVersionJson rejects old-style natives and a missing client", () => {
  const oldStyle = {
    ...versionJson,
    libraries: [{ name: "org.lwjgl:lwjgl:2.9.4", natives: { windows: "natives-windows" }, downloads: {} }],
  };
  assert.throws(() => parseVersionJson(oldStyle), /old-style natives/);
  const noClient = { ...versionJson, downloads: {} };
  assert.throws(() => parseVersionJson(noClient), /no client download/);
});

test("rulesAllow applies allow and disallow rules on Windows x64", () => {
  assert.equal(rulesAllow(undefined), true);
  assert.equal(rulesAllow([{ action: "allow", os: { name: "windows" } }]), true);
  assert.equal(rulesAllow([{ action: "allow", os: { name: "osx" } }]), false);
  assert.equal(rulesAllow([{ action: "allow", features: { is_demo_user: true } }]), false);
  assert.equal(rulesAllow([{ action: "allow" }, { action: "disallow", os: { name: "windows" } }]), false);
  assert.equal(rulesAllow([{ action: "allow", os: { name: "windows", arch: "x86" } }]), false);
});

test("maven names become relative paths and dedupe keys", () => {
  assert.equal(mavenRelPath("org.ow2.asm:asm:9.10.1"), "org/ow2/asm/asm/9.10.1/asm-9.10.1.jar");
  assert.equal(
    mavenRelPath("org.lwjgl:lwjgl:3.3.3:natives-windows"),
    "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar",
  );
  assert.equal(mavenRelPath("broken"), null);
  assert.equal(mavenKey("org.lwjgl:lwjgl:3.3.3:natives-windows"), "org.lwjgl:lwjgl:natives-windows");
});

test("parseFabricProfile reads the main class, libraries and arguments", () => {
  const fabric = parseFabricProfile({
    mainClass: "net.fabricmc.loader.impl.launch.knot.KnotClient",
    libraries: [
      { name: "net.fabricmc:fabric-loader:0.20.1", url: "https://maven.fabricmc.net/" },
      { name: "org.ow2.asm:asm:9.9", url: "https://maven.fabricmc.net/", sha1: "dd" },
    ],
    arguments: { jvm: ["-DFabricMcEmu=true"], game: [] },
  });
  assert.equal(fabric.mainClass, "net.fabricmc.loader.impl.launch.knot.KnotClient");
  assert.equal(fabric.libraries[0].url, "https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.20.1/fabric-loader-0.20.1.jar");
  assert.equal(fabric.libraries[0].sha1, null);
  assert.equal(fabric.libraries[1].sha1, "dd");
  assert.deepEqual(fabric.jvm, [{ values: ["-DFabricMcEmu=true"] }]);
  assert.throws(() => parseFabricProfile({ libraries: [] }), /no mainClass/);
});

test("parseAssetIndex and runtime helpers read hashes and files", () => {
  const hash = "a".repeat(40);
  assert.deepEqual(parseAssetIndex({ objects: { "icons/x.png": { hash, size: 1 } } }), [{ hash }]);
  assert.throws(() => parseAssetIndex({ objects: { x: { hash: "zz" } } }), /bad hash/);

  const index = {
    "windows-x64": { "java-runtime-delta": [{ manifest: { url: "https://m.test/m.json", sha1: "ee", size: 1 } }] },
  };
  assert.deepEqual(pickJavaRuntime(index, "java-runtime-delta"), { url: "https://m.test/m.json", sha1: "ee" });
  assert.throws(() => pickJavaRuntime(index, "jre-legacy"), /no jre-legacy runtime/);

  const files = parseRuntimeManifest({
    files: {
      "bin/javaw.exe": { type: "file", downloads: { raw: { url: "https://r.test/javaw", sha1: "ff" } } },
      bin: { type: "directory" },
    },
  });
  assert.deepEqual(files, [{ rel: "bin/javaw.exe", url: "https://r.test/javaw", sha1: "ff" }]);
});
