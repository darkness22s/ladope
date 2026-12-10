import * as fs from "node:fs/promises";
import * as path from "node:path";

import {
  ensureFile,
  fetchAll,
  gaKey,
  getJson,
  type Emit,
  type Job,
  type Json,
  type Lib,
  rulesAllow,
} from "./download";
import { MC_VERSION } from "./paths";

const MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const JAVA_INDEX_URL =
  "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
const ASSET_BASE = "https://resources.download.minecraft.net";
export const JAVA_PLATFORM = "windows-x64";

/** Everything needed from the vanilla 1.21.11 install. */
export interface Vanilla {
  version: Json;
  clientJar: string;
  /** Libraries for the class path. Native jars are not included. */
  libraries: Lib[];
  /** Native jars (LWJGL and friends). Their contents are extracted to the natives folder. */
  natives: string[];
  java: string;
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** Downloads vanilla 1.21.11 and Mojang's Java 21 runtime into `root`. Every file is checked by SHA-1. */
export async function install(root: string, emit: Emit): Promise<Vanilla> {
  // 1. Version JSON, found through Mojang's version manifest.
  const manifest = await getJson(MANIFEST_URL);
  const versions: Json[] = Array.isArray(manifest?.versions) ? manifest.versions : [];
  const entry = versions.find((e) => e?.id === MC_VERSION);
  if (!entry) throw new Error("1.21.11 is not in Mojang's version manifest");
  const entryUrl = str(entry.url);
  if (entryUrl === null) throw new Error("manifest entry has no url");

  const versionDir = path.join(root, "versions", MC_VERSION);
  const versionPath = path.join(versionDir, `${MC_VERSION}.json`);
  await ensureFile({ url: entryUrl, path: versionPath, sha1: str(entry.sha1) });
  const version: Json = JSON.parse(await fs.readFile(versionPath, "utf8"));

  // 2. Client jar.
  const clientEntry = version?.downloads?.client;
  const clientUrl = str(clientEntry?.url);
  if (clientUrl === null) throw new Error("no client url");
  const clientJar = path.join(versionDir, `${MC_VERSION}.jar`);
  await ensureFile({ url: clientUrl, path: clientJar, sha1: str(clientEntry?.sha1) });

  // 3. Libraries. Rules pick the Windows entries. Fabric libraries come later.
  const librariesRoot = path.join(root, "libraries");
  const libJobs: Job[] = [];
  const libraries: Lib[] = [];
  const natives: string[] = [];
  const libList: Json[] = Array.isArray(version?.libraries) ? version.libraries : [];
  for (const lib of libList) {
    if (!rulesAllow(lib.rules)) continue;
    const name = str(lib.name) ?? "";
    // Old entries name a classifier in `natives`. Newer ones use a `natives-*` classifier in the name.
    const classifier = str(lib.natives?.windows);
    const isNative = classifier !== null || (name.split(":")[3] ?? "").startsWith("natives-");
    const artifact =
      classifier !== null
        ? lib.downloads?.classifiers?.[classifier.replace("${arch}", "64")]
        : lib.downloads?.artifact;
    const url = str(artifact?.url);
    const rel = str(artifact?.path);
    if (url === null || rel === null) continue;
    const file = path.join(librariesRoot, rel);
    if (isNative) {
      natives.push(file);
    } else {
      libraries.push({ key: gaKey(name), path: file });
    }
    libJobs.push({ url, path: file, sha1: str(artifact.sha1) });
  }
  await fetchAll(libJobs, (d, t) => emit("Libraries", d, t));

  // 4. Asset index, then every asset object.
  const indexRef = version?.assetIndex;
  const indexId = str(indexRef?.id);
  if (indexId === null) throw new Error("no asset index id");
  const indexUrl = str(indexRef?.url);
  if (indexUrl === null) throw new Error("no asset index url");
  const indexPath = path.join(root, "assets", "indexes", `${indexId}.json`);
  await ensureFile({ url: indexUrl, path: indexPath, sha1: str(indexRef.sha1) });
  const index: Json = JSON.parse(await fs.readFile(indexPath, "utf8"));
  const objects: Json = index?.objects && typeof index.objects === "object" ? index.objects : {};
  const assetJobs: Job[] = [];
  for (const obj of Object.values<Json>(objects)) {
    const hash = str(obj?.hash);
    if (hash === null) continue;
    const prefix = hash.slice(0, 2);
    assetJobs.push({
      url: `${ASSET_BASE}/${prefix}/${hash}`,
      path: path.join(root, "assets", "objects", prefix, hash),
      sha1: hash,
    });
  }
  await fetchAll(assetJobs, (d, t) => emit("Assets", d, t));

  // 5. Java runtime. The version JSON names the component, usually java-runtime-delta for Java 21.
  const component = str(version?.javaVersion?.component) ?? "jre-legacy";
  const all = await getJson(JAVA_INDEX_URL);
  const runtimeManifestUrl = str(all?.[JAVA_PLATFORM]?.[component]?.[0]?.manifest?.url);
  if (runtimeManifestUrl === null) throw new Error("no Java runtime manifest url");
  const runtimeManifest = await getJson(runtimeManifestUrl);
  const runtimeRoot = path.join(root, "runtime", component, JAVA_PLATFORM, component);
  const javaJobs: Job[] = [];
  const files: Json = runtimeManifest?.files;
  if (files && typeof files === "object") {
    for (const [rel, file] of Object.entries<Json>(files)) {
      if (file?.type !== "file") continue;
      const rawUrl = str(file.downloads?.raw?.url);
      if (rawUrl === null) continue;
      javaJobs.push({
        url: rawUrl,
        path: path.join(runtimeRoot, rel),
        sha1: str(file.downloads.raw.sha1),
      });
    }
  }
  await fetchAll(javaJobs, (d, t) => emit("Java", d, t));

  return {
    version,
    clientJar,
    libraries,
    natives,
    java: path.join(runtimeRoot, "bin", "javaw.exe"),
  };
}
