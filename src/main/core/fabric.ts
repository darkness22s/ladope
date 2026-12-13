import { type Argument, type LibraryFile, parseArguments } from "./manifest";
import { mavenKey, mavenRelPath } from "./paths";

export const FABRIC_MAVEN_URL = "https://maven.fabricmc.net/";

export interface FabricProfile {
  mainClass: string;
  libraries: LibraryFile[];
  jvm: Argument[];
  game: Argument[];
}

/**
 * Reads the Fabric profile JSON from meta.fabricmc.net. Fabric libraries have their own base URL.
 * When the profile gives no SHA-1, install.ts reads it from the jar's `.sha1` file on the Maven server.
 */
export function parseFabricProfile(json: unknown, base = FABRIC_MAVEN_URL): FabricProfile {
  if (typeof json !== "object" || json === null) throw new Error("Fabric profile is not an object");
  const p = json as Record<string, unknown>;
  if (typeof p.mainClass !== "string") throw new Error("Fabric profile has no mainClass");

  const libraries: LibraryFile[] = [];
  for (const lib of Array.isArray(p.libraries) ? p.libraries : []) {
    const name = typeof lib?.name === "string" ? lib.name : null;
    const rel = name === null ? null : mavenRelPath(name);
    const key = name === null ? null : mavenKey(name);
    if (name === null || rel === null || key === null) throw new Error("Fabric library has a bad name");
    const libBase = typeof lib.url === "string" ? lib.url : base;
    libraries.push({
      key,
      name,
      path: rel,
      url: `${libBase.endsWith("/") ? libBase : `${libBase}/`}${rel}`,
      sha1: typeof lib.sha1 === "string" ? lib.sha1 : null,
    });
  }

  const args = typeof p.arguments === "object" && p.arguments !== null ? (p.arguments as Record<string, unknown>) : {};
  return {
    mainClass: p.mainClass,
    libraries,
    jvm: parseArguments(Array.isArray(args.jvm) ? args.jvm : []),
    game: parseArguments(Array.isArray(args.game) ? args.game : []),
  };
}
