// Dependency rules for installing a mod.
//   required:     installed automatically, with the same filters (Fabric, 1.21.11)
//   optional:     offered to the user; installed only if their project id is in `include`
//   incompatible: blocks the install if the conflicting project is installed or planned
//   embedded:     ignored
// A dependency that names only a version id is looked up once to find its project, then treated as above.
// A mod already present is skipped, matched by project id or by the SHA-512 of its file.

import type { InstalledMod, ModFile, ModVersion } from "./types";
import type { VersionSource } from "./modrinth";

export interface Picked {
  version: ModVersion;
  file: ModFile;
  /** Set when the pick is a beta build. The UI shows it before installing. */
  warning: string | null;
}

export interface PlannedMod extends Picked {
  projectId: string;
  /** The project that pulled this one in. Null for the mod the user asked for. */
  requiredBy: string | null;
}

export type Blocker =
  | { kind: "no-version"; projectId: string; requiredBy: string | null }
  | { kind: "conflict"; a: string; b: string };

export interface InstallPlan {
  root: PlannedMod | null;
  dependencies: PlannedMod[];
  /** Optional dependencies the user may add. Not installed unless listed in `include`. */
  optional: string[];
  /** Project ids that are already installed, so nothing is done for them. */
  alreadyInstalled: string[];
  /** A non-empty list means the install must not run. */
  blockers: Blocker[];
  warnings: string[];
}

export interface PlanRequest {
  projectId: string;
  installed: InstalledMod[];
  include?: string[];
}

function primaryFile(version: ModVersion): ModFile | null {
  return version.files.find((f) => f.primary) ?? version.files[0] ?? null;
}

const publishedAt = (v: ModVersion): number => Date.parse(v.datePublished) || 0;

/**
 * The newest release. If there is none, the newest beta, with a warning.
 * Alpha builds are never picked. Returns null when nothing usable exists.
 */
export function pickVersion(versions: ModVersion[]): Picked | null {
  const usable = versions.filter((v) => primaryFile(v) !== null);
  const newest = (type: ModVersion["versionType"]): ModVersion | undefined =>
    usable.filter((v) => v.versionType === type).sort((a, b) => publishedAt(b) - publishedAt(a))[0];

  const release = newest("release");
  if (release) return { version: release, file: primaryFile(release)!, warning: null };

  const beta = newest("beta");
  if (beta) {
    return {
      version: beta,
      file: primaryFile(beta)!,
      warning: `Only a beta build is available (${beta.versionNumber}). It is not a release.`,
    };
  }
  return null;
}

export async function planInstall(source: VersionSource, req: PlanRequest): Promise<InstallPlan> {
  const installedIds = new Set(req.installed.map((m) => m.projectId));
  const installedHashes = new Set(req.installed.map((m) => m.sha512.toLowerCase()));
  const include = new Set(req.include ?? []);
  const plan: InstallPlan = { root: null, dependencies: [], optional: [], alreadyInstalled: [], blockers: [], warnings: [] };
  const planned = new Map<string, PlannedMod>();
  const queue: PlannedMod[] = [];

  // Picks the newest version of a project and queues it. Returns null if it is skipped or blocked.
  const resolve = async (projectId: string, requiredBy: string | null): Promise<PlannedMod | null> => {
    const picked = pickVersion(await source.getVersions(projectId));
    if (!picked) {
      plan.blockers.push({ kind: "no-version", projectId, requiredBy });
      return null;
    }
    if (installedHashes.has(picked.file.sha512.toLowerCase())) {
      plan.alreadyInstalled.push(projectId);
      return null;
    }
    const mod: PlannedMod = { ...picked, projectId, requiredBy };
    planned.set(projectId, mod);
    queue.push(mod);
    if (picked.warning) plan.warnings.push(picked.warning);
    return mod;
  };

  if (installedIds.has(req.projectId)) {
    plan.alreadyInstalled.push(req.projectId);
    return plan;
  }
  plan.root = await resolve(req.projectId, null);

  while (queue.length > 0) {
    const mod = queue.shift()!;
    for (const dep of mod.version.dependencies) {
      if (dep.projectId === null && dep.versionId !== null && dep.dependencyType !== "embedded") {
        // Filled in on the version itself, so the incompatibility check below and the instance record see it.
        dep.projectId = (await source.getVersion(dep.versionId)).projectId;
      }
      const pid = dep.projectId;
      if (pid === null) continue;
      const wanted = dep.dependencyType === "required" || (dep.dependencyType === "optional" && include.has(pid));
      if (wanted) {
        if (installedIds.has(pid)) {
          plan.alreadyInstalled.push(pid);
          continue;
        }
        if (planned.has(pid)) continue;
        const dm = await resolve(pid, mod.projectId);
        if (dm) plan.dependencies.push(dm);
      } else if (dep.dependencyType === "optional" && !installedIds.has(pid)) {
        plan.optional.push(pid);
      }
    }
  }

  // Incompatibility is checked once the full set is known, in both directions.
  const newMods = [...planned.values()];
  const present = new Set([...installedIds, ...planned.keys()]);
  for (const mod of newMods) {
    for (const dep of mod.version.dependencies) {
      if (dep.dependencyType === "incompatible" && dep.projectId !== null && present.has(dep.projectId)) {
        plan.blockers.push({ kind: "conflict", a: mod.projectId, b: dep.projectId });
      }
    }
  }
  for (const installed of req.installed) {
    for (const bad of installed.incompatibleWith) {
      if (planned.has(bad)) plan.blockers.push({ kind: "conflict", a: installed.projectId, b: bad });
    }
  }

  // Keep the lists clean: no duplicates, and no optional entry that ended up installed or planned.
  plan.alreadyInstalled = [...new Set(plan.alreadyInstalled)];
  plan.optional = [...new Set(plan.optional)].filter((p) => !planned.has(p) && !installedIds.has(p));
  return plan;
}

/** Human-readable blocker messages. `titles` maps project id to name. Unknown ids fall back to the id. */
export function formatBlockers(blockers: Blocker[], titles: Map<string, string>): string[] {
  const name = (id: string): string => titles.get(id) ?? id;
  return blockers.map((b) => {
    if (b.kind === "no-version") {
      const target = name(b.projectId);
      return b.requiredBy === null
        ? `${target} has no Fabric build for Minecraft 1.21.11.`
        : `${name(b.requiredBy)} needs ${target}, which has no Fabric build for Minecraft 1.21.11.`;
    }
    return `${name(b.a)} cannot be installed with ${name(b.b)}: they conflict.`;
  });
}

/** Every project id a plan mentions. Used to fetch titles in one batch. */
export function planProjectIds(plan: InstallPlan): string[] {
  const ids = new Set<string>(plan.alreadyInstalled);
  if (plan.root) ids.add(plan.root.projectId);
  for (const d of plan.dependencies) ids.add(d.projectId);
  for (const o of plan.optional) ids.add(o);
  for (const b of plan.blockers) {
    if (b.kind === "no-version") {
      ids.add(b.projectId);
      if (b.requiredBy) ids.add(b.requiredBy);
    } else {
      ids.add(b.a);
      ids.add(b.b);
    }
  }
  return [...ids];
}
