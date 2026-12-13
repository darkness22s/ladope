import assert from "node:assert/strict";
import { test } from "node:test";

import { formatBlockers, pickVersion, planInstall } from "./plan";
import type { VersionSource } from "./modrinth";
import type { InstalledMod, ModDependency, ModVersion } from "./types";

const sha = (n: number) => n.toString(16).padStart(128, "0");

function version(projectId: string, opts: { type?: ModVersion["versionType"]; date?: string; deps?: ModDependency[]; hash?: number } = {}): ModVersion {
  const hash = opts.hash ?? 1;
  return {
    id: `${projectId}-v${hash}`,
    projectId,
    name: projectId,
    versionNumber: `1.0.${hash}`,
    versionType: opts.type ?? "release",
    datePublished: opts.date ?? "2026-01-01T00:00:00Z",
    dependencies: opts.deps ?? [],
    files: [{ url: `https://cdn.example/${projectId}.jar`, filename: `${projectId}.jar`, primary: true, size: 1, sha512: sha(hash) }],
  };
}

const dep = (projectId: string, dependencyType: ModDependency["dependencyType"]): ModDependency => ({
  projectId,
  versionId: null,
  dependencyType,
});

/** A fake version source. Projects missing from the map have no Fabric 1.21.11 version. */
function source(map: Record<string, ModVersion[]>): VersionSource & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async getVersions(projectId: string) {
      calls.push(projectId);
      return map[projectId] ?? [];
    },
    async getVersion(versionId: string) {
      const found = Object.values(map).flat().find((v) => v.id === versionId);
      if (!found) throw new Error(`no version ${versionId}`);
      return found;
    },
  };
}

function installed(projectId: string, extra: Partial<InstalledMod> = {}): InstalledMod {
  return {
    projectId,
    versionId: `${projectId}-old`,
    title: projectId,
    filename: `${projectId}.jar`,
    sha512: sha(900 + projectId.length),
    incompatibleWith: [],
    installedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

test("pickVersion prefers the newest release", () => {
  const picked = pickVersion([
    version("a", { type: "release", date: "2026-01-01T00:00:00Z", hash: 1 }),
    version("a", { type: "release", date: "2026-03-01T00:00:00Z", hash: 2 }),
    version("a", { type: "beta", date: "2026-05-01T00:00:00Z", hash: 3 }),
  ]);
  assert.equal(picked?.version.versionNumber, "1.0.2");
  assert.equal(picked?.warning, null);
});

test("pickVersion falls back to the newest beta with a warning, and never picks alpha", () => {
  const picked = pickVersion([version("a", { type: "alpha", hash: 4 }), version("a", { type: "beta", hash: 5 })]);
  assert.equal(picked?.version.versionNumber, "1.0.5");
  assert.match(picked?.warning ?? "", /beta/);
  assert.equal(pickVersion([version("a", { type: "alpha" })]), null);
});

test("required dependencies install automatically, including transitive ones", async () => {
  const src = source({
    root: [version("root", { deps: [dep("lib", "required")], hash: 1 })],
    lib: [version("lib", { deps: [dep("core", "required")], hash: 2 })],
    core: [version("core", { hash: 3 })],
  });
  const plan = await planInstall(src, { projectId: "root", installed: [] });
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.root?.projectId, "root");
  assert.deepEqual(plan.dependencies.map((d) => d.projectId), ["lib", "core"]);
  assert.equal(plan.dependencies[0].requiredBy, "root");
  assert.equal(plan.dependencies[1].requiredBy, "lib");
});

test("optional dependencies are offered, not installed, unless the user includes them", async () => {
  const src = source({
    root: [version("root", { deps: [dep("extra", "optional")] })],
    extra: [version("extra", { hash: 2 })],
  });
  const offered = await planInstall(src, { projectId: "root", installed: [] });
  assert.deepEqual(offered.optional, ["extra"]);
  assert.deepEqual(offered.dependencies, []);

  const chosen = await planInstall(src, { projectId: "root", installed: [], include: ["extra"] });
  assert.deepEqual(chosen.optional, []);
  assert.deepEqual(chosen.dependencies.map((d) => d.projectId), ["extra"]);
});

test("a mod already installed by project id is skipped", async () => {
  const src = source({ root: [version("root", { deps: [dep("lib", "required")] })], lib: [version("lib", { hash: 2 })] });
  const plan = await planInstall(src, { projectId: "root", installed: [installed("lib")] });
  assert.deepEqual(plan.dependencies, []);
  assert.deepEqual(plan.alreadyInstalled, ["lib"]);
  assert.deepEqual(plan.blockers, []);
});

test("a mod whose file hash is already installed is skipped, even under another project id", async () => {
  const src = source({ root: [version("root", { hash: 7 })] });
  const plan = await planInstall(src, { projectId: "root", installed: [installed("other", { sha512: sha(7) })] });
  assert.equal(plan.root, null);
  assert.deepEqual(plan.alreadyInstalled, ["root"]);
  assert.deepEqual(plan.blockers, []);
});

test("a required dependency with no Fabric 1.21.11 build blocks, and names who needs it", async () => {
  const src = source({ root: [version("root", { deps: [dep("lib", "required")] })] });
  const plan = await planInstall(src, { projectId: "root", installed: [] });
  assert.deepEqual(plan.blockers, [{ kind: "no-version", projectId: "lib", requiredBy: "root" }]);
  assert.deepEqual(formatBlockers(plan.blockers, new Map([["root", "Root Mod"], ["lib", "Lib"]])), [
    "Root Mod needs Lib, which has no Fabric build for Minecraft 1.21.11.",
  ]);
});

test("an incompatible dependency that is installed blocks the install", async () => {
  const src = source({ root: [version("root", { deps: [dep("rival", "incompatible")] })] });
  const plan = await planInstall(src, { projectId: "root", installed: [installed("rival")] });
  assert.deepEqual(plan.blockers, [{ kind: "conflict", a: "root", b: "rival" }]);
  assert.match(formatBlockers(plan.blockers, new Map([["root", "Root"], ["rival", "Rival"]]))[0], /Root cannot be installed with Rival/);
});

test("an incompatible mod that is planned by a required edge blocks the install", async () => {
  const src = source({
    root: [version("root", { deps: [dep("rival", "incompatible"), dep("lib", "required")] })],
    lib: [version("lib", { deps: [dep("rival", "required")], hash: 2 })],
    rival: [version("rival", { hash: 3 })],
  });
  const plan = await planInstall(src, { projectId: "root", installed: [] });
  assert.deepEqual(plan.blockers, [{ kind: "conflict", a: "root", b: "rival" }]);
});

test("an installed mod that declares the new mod incompatible blocks the install, in reverse", async () => {
  const src = source({ root: [version("root", { hash: 4 })] });
  const plan = await planInstall(src, {
    projectId: "root",
    installed: [installed("old", { incompatibleWith: ["root"] })],
  });
  assert.deepEqual(plan.blockers, [{ kind: "conflict", a: "old", b: "root" }]);
});

test("a dependency cycle terminates and each project is fetched once", async () => {
  const src = source({
    a: [version("a", { deps: [dep("b", "required")], hash: 1 })],
    b: [version("b", { deps: [dep("a", "required")], hash: 2 })],
  });
  const plan = await planInstall(src, { projectId: "a", installed: [] });
  assert.deepEqual(plan.dependencies.map((d) => d.projectId), ["b"]);
  assert.deepEqual(src.calls.sort(), ["a", "b"]);
});

test("embedded dependencies are ignored", async () => {
  const src = source({ root: [version("root", { deps: [dep("bundled", "embedded")] })] });
  const plan = await planInstall(src, { projectId: "root", installed: [] });
  assert.deepEqual(plan.blockers, []);
  assert.deepEqual(plan.dependencies, []);
  assert.deepEqual(plan.optional, []);
});

test("a required dependency named only by version id is resolved to its project and installed", async () => {
  const src = source({
    root: [version("root", { deps: [{ projectId: null, versionId: "lib-v1", dependencyType: "required" }] })],
    lib: [version("lib", { hash: 1 })],
  });
  const plan = await planInstall(src, { projectId: "root", installed: [] });
  assert.deepEqual(plan.blockers, []);
  assert.deepEqual(plan.dependencies.map((d) => d.projectId), ["lib"]);
});

test("an incompatible dependency named only by version id still blocks", async () => {
  const src = source({
    root: [version("root", { deps: [{ projectId: null, versionId: "bad-v1", dependencyType: "incompatible" }] })],
    bad: [version("bad", { hash: 1 })],
  });
  const plan = await planInstall(src, { projectId: "root", installed: [installed("bad")] });
  assert.deepEqual(plan.blockers, [{ kind: "conflict", a: "root", b: "bad" }]);
});
