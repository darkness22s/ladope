// Entry points for the UI and the main process. Create one store at startup and keep it.
//
//   const store = createModStore({ appRoot, instancesRoot, http, events });
//   await store.search("sodium");
//   const view = await store.planModInstall("default", projectId);   // show view.messages, view.plan.optional
//   await store.installMod("default", projectId, ["optional-project-id"]);
//   await store.settings.update({ ramMb: 6144 });                     // saved at once

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { downloadBytes, installJar, jarFileName, sha512Hex } from "./download";
import type { HttpGet } from "./http";
import { InstanceStore, withPlaytime } from "./instances";
import { ModrinthClient } from "./modrinth";
import { formatBlockers, type InstallPlan, planInstall, planProjectIds } from "./plan";
import { type GameProcessEvents, PlaytimeTracker } from "./playtime";
import { GlobalSettingsStore } from "./settings";
import type { InstalledMod, SearchPage } from "./types";

export * from "./types";
export { ModrinthClient, ModrinthError, REQUESTS_PER_MINUTE, USER_AGENT } from "./modrinth";
export { formatBlockers, pickVersion, planInstall, type InstallPlan, type PlannedMod, type Blocker } from "./plan";
export { PlaytimeTracker, gameEventsFromCore, type GameProcessEvents, type GameProcessStart, type GameProcessExit, FLUSH_INTERVAL_MS } from "./playtime";
export { InstanceStore, localDay, totalPlaytimeSeconds, withPlaytime } from "./instances";
export { GlobalSettingsStore, sanitizeGlobal } from "./settings";
export type { HttpGet, HttpResponse } from "./http";

export interface StoreOptions {
  /** `%APPDATA%\<app>`. Holds settings.json. */
  appRoot: string;
  /** Holds one folder per instance. Usually `<appRoot>/instances`. */
  instancesRoot: string;
  /** The HTTP function. The main process passes a fetch wrapper. Tests pass a fake. */
  http: HttpGet;
  /** Optional. Process start and exit events from the game launcher. Playtime is not counted without them. */
  events?: GameProcessEvents;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  onError?: (err: unknown) => void;
}

/** What the UI shows before an install: the plan, the titles, and the messages to display. */
export interface PlanView {
  plan: InstallPlan;
  titles: Map<string, string>;
  /** Blocker messages. Non-empty means the install is refused. */
  messages: string[];
}

export class InstallBlockedError extends Error {
  readonly messages: string[];
  constructor(messages: string[]) {
    super(messages.join(" "));
    this.name = "InstallBlockedError";
    this.messages = messages;
  }
}

export interface ModStore {
  settings: GlobalSettingsStore;
  instances: InstanceStore;
  playtime: PlaytimeTracker;
  search(query: string, offset?: number): Promise<SearchPage>;
  /** Works out what installing a mod would do. Makes no file changes. */
  planModInstall(instanceId: string, projectId: string, include?: string[]): Promise<PlanView>;
  /** Installs the mod and its required dependencies, plus any optional ids in `include`. Throws InstallBlockedError on a block. */
  installMod(instanceId: string, projectId: string, include?: string[]): Promise<InstalledMod[]>;
  listMods(instanceId: string): Promise<InstalledMod[]>;
  /** Stops listening to game process events. */
  detach(): void;
}

async function fileExists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

export function createModStore(options: StoreOptions): ModStore {
  const now = options.now ?? Date.now;
  const onError = options.onError ?? (() => undefined);
  const client = new ModrinthClient({ http: options.http, now, wait: options.wait });
  const instances = new InstanceStore(options.instancesRoot);
  const settings = new GlobalSettingsStore(options.appRoot);
  const playtime = new PlaytimeTracker(
    {
      addPlaytime: (instanceId, seconds, at) =>
        instances.update(instanceId, (cur) => withPlaytime(cur, seconds, at)).then(() => undefined),
    },
    { clock: now, onError },
  );
  const detach = options.events ? playtime.attach(options.events) : () => undefined;

  /**
   * The recorded mods plus every jar in the mods folder that is not recorded (the Default pack's mods, or
   * jars added by hand). Those are matched on Modrinth by SHA-512, so a mod already present is skipped by
   * project id or hash, not installed a second time under another file name.
   */
  async function presentMods(instanceId: string, recorded: InstalledMod[]): Promise<InstalledMod[]> {
    const known = new Set(recorded.map((m) => m.filename));
    let names: string[];
    try {
      names = await fs.readdir(instances.modsDirOf(instanceId));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return recorded;
      throw err;
    }
    const extra: InstalledMod[] = [];
    for (const name of names) {
      const jar = name.replace(/\.disabled$/i, "");
      if (!/\.jar$/i.test(jar) || known.has(jar) || known.has(name)) continue;
      const sha512 = sha512Hex(await fs.readFile(path.join(instances.modsDirOf(instanceId), name)));
      const version = await client.versionByHash(sha512).catch((err: unknown) => {
        onError(err);
        return null; // still matched by hash below
      });
      extra.push({
        projectId: version?.projectId ?? "",
        versionId: version?.id ?? "",
        title: name,
        filename: name,
        sha512,
        incompatibleWith: (version?.dependencies ?? [])
          .filter((d) => d.dependencyType === "incompatible" && d.projectId !== null)
          .map((d) => d.projectId as string),
        installedAt: "",
      });
    }
    return [...recorded, ...extra];
  }

  // Titles are fetched in one batch. A failed title lookup is not fatal: the ids are shown instead.
  async function describe(plan: InstallPlan): Promise<PlanView> {
    const titles = new Map<string, string>();
    const ids = planProjectIds(plan);
    if (ids.length > 0) {
      try {
        for (const p of await client.getProjects(ids)) titles.set(p.id, p.title);
      } catch (err) {
        onError(err);
      }
    }
    return { plan, titles, messages: formatBlockers(plan.blockers, titles) };
  }

  return {
    settings,
    instances,
    playtime,
    detach,

    search: (query, offset = 0) => client.search(query, offset),

    async planModInstall(instanceId, projectId, include = []) {
      const inst = await instances.read(instanceId);
      const plan = await planInstall(client, { projectId, installed: await presentMods(instanceId, inst.mods), include });
      return describe(plan);
    },

    async installMod(instanceId, projectId, include = []) {
      const inst = await instances.read(instanceId);
      const plan = await planInstall(client, { projectId, installed: await presentMods(instanceId, inst.mods), include });
      const view = await describe(plan);
      if (view.messages.length > 0) throw new InstallBlockedError(view.messages);

      const toInstall = plan.root ? [plan.root, ...plan.dependencies] : [];
      const modsDir = instances.modsDirOf(instanceId);
      const added: InstalledMod[] = [];
      for (const mod of toInstall) {
        const name = jarFileName(mod.file.filename);
        const current = await instances.read(instanceId);
        const clash = current.mods.find((m) => m.filename === name && m.projectId !== mod.projectId);
        if (clash) throw new Error(`Cannot install ${name}: another mod already uses that file name.`);
        // A jar that is on disk but not recorded was added by hand. Do not overwrite it.
        const untracked = !current.mods.some((m) => m.filename === name) && (await fileExists(path.join(modsDir, name)));
        if (untracked) throw new Error(`Cannot install ${name}: a file with that name is already in the mods folder.`);

        const bytes = await downloadBytes(options.http, mod.file.url);
        await installJar(modsDir, mod.file, bytes);

        const record: InstalledMod = {
          projectId: mod.projectId,
          versionId: mod.version.id,
          title: view.titles.get(mod.projectId) ?? mod.projectId,
          filename: name,
          sha512: mod.file.sha512,
          incompatibleWith: mod.version.dependencies
            .filter((d) => d.dependencyType === "incompatible" && d.projectId !== null)
            .map((d) => d.projectId as string),
          installedAt: new Date(now()).toISOString(),
        };
        await instances.update(instanceId, (cur) => ({
          ...cur,
          mods: [...cur.mods.filter((m) => m.projectId !== mod.projectId), record],
        }));
        added.push(record);
      }
      return added;
    },

    async listMods(instanceId) {
      return (await instances.read(instanceId)).mods;
    },
  };
}
