// Modrinth API v2 client. Every request passes the rate limiter, and HTTP 429 is retried with backoff.

import { TtlCache } from "./cache";
import { type HttpGet, parseRateLimitReset, parseRetryAfter, RateLimiter, sleep } from "./http";
import { MC_VERSION, MOD_LOADER, type ModDependency, type ModFile, type ModProject, type ModVersion, type SearchHit, type SearchPage, type VersionType } from "./types";

export const API_BASE = "https://api.modrinth.com/v2";
/** Identifies the launcher to Modrinth. Contains no personal data. */
export const USER_AGENT = "Ladope/0.1.0 (Minecraft launcher)";
export const REQUESTS_PER_MINUTE = 300;
const SEARCH_TTL_MS = 5 * 60_000;
const VERSION_TTL_MS = 2 * 60_000;
const PROJECTS_BATCH = 100;

export class ModrinthError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ModrinthError";
    this.status = status;
  }
}

/** Anything that can list the Fabric 1.21.11 versions of a project. The dependency planner uses this. */
export interface VersionSource {
  getVersions(projectId: string): Promise<ModVersion[]>;
  /** One version by id. Used when a dependency names only a version, to find its project. */
  getVersion(versionId: string): Promise<ModVersion>;
}

export interface ModrinthClientOptions {
  http: HttpGet;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  limiter?: RateLimiter;
  maxRetries?: number;
}

export class ModrinthClient implements VersionSource {
  private readonly http: HttpGet;
  private readonly limiter: RateLimiter;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly searchCache: TtlCache<SearchPage>;
  private readonly versionCache: TtlCache<ModVersion[]>;
  /** A file hash always names the same version, so lookups are kept for the session. */
  private readonly hashCache = new Map<string, ModVersion | null>();

  constructor(options: ModrinthClientOptions) {
    this.http = options.http;
    this.now = options.now ?? Date.now;
    this.wait = options.wait ?? sleep;
    this.limiter = options.limiter ?? new RateLimiter(REQUESTS_PER_MINUTE, this.now, this.wait);
    this.maxRetries = options.maxRetries ?? 4;
    this.searchCache = new TtlCache<SearchPage>(SEARCH_TTL_MS, 200, this.now);
    this.versionCache = new TtlCache<ModVersion[]>(VERSION_TTL_MS, 200, this.now);
  }

  /** Mods that support Fabric on 1.21.11. Results are cached for five minutes. */
  async search(query: string, offset = 0, limit = 20): Promise<SearchPage> {
    const key = `${query}\u0000${offset}\u0000${limit}`;
    const cached = this.searchCache.get(key);
    if (cached) return cached;
    const facets = [["project_type:mod"], [`categories:${MOD_LOADER}`], [`versions:${MC_VERSION}`]];
    const params = new URLSearchParams({
      query,
      facets: JSON.stringify(facets),
      offset: String(offset),
      limit: String(limit),
    });
    const page = parseSearch(await this.request(`/search?${params}`), offset);
    this.searchCache.set(key, page);
    return page;
  }

  /** Fabric 1.21.11 versions of one project, newest first. Cached for two minutes. */
  async getVersions(projectId: string): Promise<ModVersion[]> {
    assertId(projectId);
    const cached = this.versionCache.get(projectId);
    if (cached) return cached;
    const params = new URLSearchParams({
      loaders: JSON.stringify([MOD_LOADER]),
      game_versions: JSON.stringify([MC_VERSION]),
    });
    const raw = await this.request(`/project/${projectId}/version?${params}`);
    if (!Array.isArray(raw)) throw new ModrinthError(200, "Unexpected version list from Modrinth");
    const versions = raw.map(parseVersion);
    this.versionCache.set(projectId, versions);
    return versions;
  }

  /** One version by id (`GET /v2/version/{id}`). */
  async getVersion(versionId: string): Promise<ModVersion> {
    assertId(versionId);
    return parseVersion(await this.request(`/version/${versionId}`));
  }

  /**
   * The version a file belongs to, by SHA-512 (`GET /v2/version_file/{hash}`). Null when Modrinth does not
   * know the file. Used to recognise jars that are in the mods folder but not in instance.json.
   */
  async versionByHash(sha512: string): Promise<ModVersion | null> {
    const hash = sha512.toLowerCase();
    if (!/^[0-9a-f]{128}$/.test(hash)) throw new Error("Invalid SHA-512");
    if (this.hashCache.has(hash)) return this.hashCache.get(hash) ?? null;
    let found: ModVersion | null;
    try {
      found = parseVersion(await this.request(`/version_file/${hash}?algorithm=sha512`));
    } catch (err) {
      if (!(err instanceof ModrinthError && err.status === 404)) throw err;
      found = null;
    }
    this.hashCache.set(hash, found);
    return found;
  }

  /** Titles for many projects. Sent in batches of 100, one request per batch. */
  async getProjects(ids: string[]): Promise<ModProject[]> {
    const unique = [...new Set(ids)];
    const out: ModProject[] = [];
    for (let i = 0; i < unique.length; i += PROJECTS_BATCH) {
      const chunk = unique.slice(i, i + PROJECTS_BATCH);
      chunk.forEach(assertId);
      const params = new URLSearchParams({ ids: JSON.stringify(chunk) });
      const raw = await this.request(`/projects?${params}`);
      if (!Array.isArray(raw)) throw new ModrinthError(200, "Unexpected project list from Modrinth");
      for (const p of raw) {
        const r = asRecord(p, "project");
        out.push({ id: asString(r.id, "project.id"), slug: asString(r.slug, "project.slug"), title: asString(r.title, "project.title") });
      }
    }
    return out;
  }

  /**
   * GET with rate limiting. On 429 it waits Retry-After, else Modrinth's X-Ratelimit-Reset, else a doubling
   * delay, and retries.
   */
  private async request(pathAndQuery: string): Promise<unknown> {
    const url = API_BASE + pathAndQuery;
    for (let attempt = 0; ; attempt++) {
      await this.limiter.acquire();
      const res = await this.http(url, { "User-Agent": USER_AGENT, Accept: "application/json" });
      if (res.status === 429) {
        if (attempt >= this.maxRetries) throw new ModrinthError(429, "Modrinth rate limit still in force after retries");
        const delay =
          parseRetryAfter(res.headers.get("retry-after"), this.now()) ??
          parseRateLimitReset(res.headers.get("x-ratelimit-reset")) ??
          Math.min(60_000, 1000 * 2 ** attempt);
        await this.wait(delay);
        continue;
      }
      if (res.status < 200 || res.status >= 300) throw new ModrinthError(res.status, `Modrinth returned HTTP ${res.status}`);
      return res.json();
    }
  }
}

const ID_PATTERN = /^[A-Za-z0-9]+$/;

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error(`Invalid Modrinth id: ${id}`);
}

type Rec = Record<string, unknown>;

function asRecord(value: unknown, what: string): Rec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ModrinthError(200, `Malformed ${what} from Modrinth`);
  return value as Rec;
}

function asString(value: unknown, what: string): string {
  if (typeof value !== "string") throw new ModrinthError(200, `Malformed ${what} from Modrinth`);
  return value;
}

function asNumber(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ModrinthError(200, `Malformed ${what} from Modrinth`);
  return value;
}

function parseSearch(raw: unknown, offset: number): SearchPage {
  const r = asRecord(raw, "search response");
  if (!Array.isArray(r.hits)) throw new ModrinthError(200, "Malformed search hits from Modrinth");
  const hits: SearchHit[] = r.hits.map((h) => {
    const x = asRecord(h, "search hit");
    return {
      projectId: asString(x.project_id, "hit.project_id"),
      slug: asString(x.slug, "hit.slug"),
      title: asString(x.title, "hit.title"),
      description: typeof x.description === "string" ? x.description : "",
      downloads: typeof x.downloads === "number" ? x.downloads : 0,
      iconUrl: typeof x.icon_url === "string" && x.icon_url !== "" ? x.icon_url : null,
    };
  });
  return { hits, offset, totalHits: asNumber(r.total_hits, "total_hits") };
}

function parseVersion(raw: unknown): ModVersion {
  const r = asRecord(raw, "version");
  const type = asString(r.version_type, "version_type");
  if (type !== "release" && type !== "beta" && type !== "alpha") throw new ModrinthError(200, "Unknown version_type from Modrinth");
  const deps: ModDependency[] = Array.isArray(r.dependencies)
    ? r.dependencies.map((d) => {
        const x = asRecord(d, "dependency");
        return {
          projectId: typeof x.project_id === "string" ? x.project_id : null,
          versionId: typeof x.version_id === "string" ? x.version_id : null,
          dependencyType: asString(x.dependency_type, "dependency_type") as ModDependency["dependencyType"],
        };
      })
    : [];
  const files: ModFile[] = Array.isArray(r.files)
    ? r.files.map((f) => {
        const x = asRecord(f, "file");
        const hashes = asRecord(x.hashes, "file.hashes");
        return {
          url: asString(x.url, "file.url"),
          filename: asString(x.filename, "file.filename"),
          primary: x.primary === true,
          size: typeof x.size === "number" ? x.size : 0,
          sha512: asString(hashes.sha512, "file.hashes.sha512").toLowerCase(),
        };
      })
    : [];
  return {
    id: asString(r.id, "version.id"),
    projectId: asString(r.project_id, "version.project_id"),
    name: typeof r.name === "string" ? r.name : "",
    versionNumber: asString(r.version_number, "version_number"),
    versionType: type as VersionType,
    datePublished: asString(r.date_published, "date_published"),
    dependencies: deps,
    files,
  };
}
