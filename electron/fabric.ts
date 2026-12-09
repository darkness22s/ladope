import * as path from "node:path";

import { type Emit, fetchAll, gaKey, getJson, type Job, type Json, type Lib, mavenPath } from "./download";
import { FABRIC_LOADER, MC_VERSION } from "./paths";

const FABRIC_MAVEN = "https://maven.fabricmc.net/";

/** The Fabric profile for 1.21.11 and its libraries. */
export interface Fabric {
  profile: Json;
  libraries: Lib[];
}

/** Fetches the Fabric profile for the pinned loader and downloads its libraries. */
export async function install(root: string, emit: Emit): Promise<Fabric> {
  const url = `https://meta.fabricmc.net/v2/versions/loader/${MC_VERSION}/${FABRIC_LOADER}/profile/json`;
  const profile: Json = await getJson(url);

  const jobs: Job[] = [];
  const libraries: Lib[] = [];
  const libList: Json[] = Array.isArray(profile?.libraries) ? profile.libraries : [];
  for (const lib of libList) {
    const name = typeof lib?.name === "string" ? lib.name : null;
    if (name === null) throw new Error("fabric library has no name");
    const rel = mavenPath(name);
    if (rel === null) throw new Error(`bad maven name ${name}`);
    const base = typeof lib.url === "string" ? lib.url : FABRIC_MAVEN;
    const file = path.join(root, "libraries", rel);
    libraries.push({ key: gaKey(name), path: file });
    jobs.push({
      url: `${base}${rel}`,
      path: file,
      sha1: typeof lib.sha1 === "string" ? lib.sha1 : null,
    });
  }
  await fetchAll(jobs, (d, t) => emit("Fabric", d, t));

  return { profile, libraries };
}
