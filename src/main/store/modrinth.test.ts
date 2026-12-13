import assert from "node:assert/strict";
import { test } from "node:test";

import { ModrinthClient, ModrinthError, USER_AGENT } from "./modrinth";
import { parseRetryAfter, RateLimiter, type HttpGet, type HttpResponse } from "./http";

function response(status: number, body: unknown = {}, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

const VERSION_JSON = {
  id: "v1",
  project_id: "p1",
  name: "Sodium",
  version_number: "0.6.13",
  version_type: "release",
  date_published: "2026-02-01T00:00:00Z",
  dependencies: [{ project_id: "lib", version_id: null, dependency_type: "required" }],
  files: [{ url: "https://cdn.modrinth.com/a.jar", filename: "a.jar", primary: true, size: 3, hashes: { sha512: "ABCD" } }],
};

test("requests carry the launcher User-Agent and the Fabric 1.21.11 filters", async () => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const http: HttpGet = async (url, headers) => {
    seen.push({ url, headers });
    return response(200, [VERSION_JSON]);
  };
  const client = new ModrinthClient({ http, wait: async () => undefined });
  const versions = await client.getVersions("p1");
  assert.equal(seen[0].headers["User-Agent"], USER_AGENT);
  const url = new URL(seen[0].url);
  assert.equal(url.pathname, "/v2/project/p1/version");
  assert.equal(url.searchParams.get("loaders"), '["fabric"]');
  assert.equal(url.searchParams.get("game_versions"), '["1.21.11"]');
  assert.equal(versions[0].files[0].sha512, "abcd", "hashes are lower-cased");
});

test("a 429 waits for Retry-After, then retries and succeeds", async () => {
  const waits: number[] = [];
  let calls = 0;
  const http: HttpGet = async () => {
    calls += 1;
    return calls === 1 ? response(429, {}, { "retry-after": "7" }) : response(200, [VERSION_JSON]);
  };
  const client = new ModrinthClient({ http, wait: async (ms) => void waits.push(ms) });
  await client.getVersions("p1");
  assert.equal(calls, 2);
  assert.deepEqual(waits, [7000]);
});

test("a 429 with only X-Ratelimit-Reset waits for the reset", async () => {
  const waits: number[] = [];
  let calls = 0;
  const http: HttpGet = async () => {
    calls += 1;
    return calls === 1 ? response(429, {}, { "x-ratelimit-reset": "12" }) : response(200, [VERSION_JSON]);
  };
  const client = new ModrinthClient({ http, wait: async (ms) => void waits.push(ms) });
  await client.getVersions("p1");
  assert.deepEqual(waits, [12000]);
});

test("a 429 without Retry-After backs off exponentially, then gives up", async () => {
  const waits: number[] = [];
  const http: HttpGet = async () => response(429);
  const client = new ModrinthClient({ http, wait: async (ms) => void waits.push(ms), maxRetries: 3 });
  await assert.rejects(client.getVersions("p1"), (err: unknown) => err instanceof ModrinthError && err.status === 429);
  assert.deepEqual(waits, [1000, 2000, 4000]);
});

test("search is cached, so a repeated query makes no second request", async () => {
  let calls = 0;
  const http: HttpGet = async () => {
    calls += 1;
    return response(200, { hits: [], offset: 0, limit: 20, total_hits: 0 });
  };
  const client = new ModrinthClient({ http, wait: async () => undefined });
  await client.search("sodium");
  await client.search("sodium");
  assert.equal(calls, 1);
});

test("getProjects batches up to 100 ids per request", async () => {
  let calls = 0;
  const http: HttpGet = async (url) => {
    calls += 1;
    const ids = JSON.parse(new URL(url).searchParams.get("ids") ?? "[]") as string[];
    return response(200, ids.map((id) => ({ id, slug: id, title: `T${id}` })));
  };
  const client = new ModrinthClient({ http, wait: async () => undefined });
  const ids = Array.from({ length: 150 }, (_, i) => `id${i}`);
  const projects = await client.getProjects(ids);
  assert.equal(calls, 2);
  assert.equal(projects.length, 150);
});

test("a non-2xx answer other than 429 is an error and is not retried", async () => {
  let calls = 0;
  const http: HttpGet = async () => {
    calls += 1;
    return response(500);
  };
  const client = new ModrinthClient({ http, wait: async () => undefined });
  await assert.rejects(client.getVersions("p1"), ModrinthError);
  assert.equal(calls, 1);
});

test("project ids that are not alphanumeric are refused before any request", async () => {
  let calls = 0;
  const client = new ModrinthClient({ http: async () => (calls++, response(200, [])), wait: async () => undefined });
  await assert.rejects(client.getVersions("../x"), /Invalid Modrinth id/);
  assert.equal(calls, 0);
});

test("the rate limiter allows 300 requests a minute and waits for the window to clear", async () => {
  let t = 0;
  const waits: number[] = [];
  const limiter = new RateLimiter(300, () => t, async (ms) => {
    waits.push(ms);
    t += ms;
  });
  for (let i = 0; i < 300; i++) await limiter.acquire();
  assert.deepEqual(waits, []);
  await limiter.acquire();
  assert.deepEqual(waits, [60_000]);
});

test("parseRetryAfter reads seconds and HTTP dates, and rejects junk", () => {
  assert.equal(parseRetryAfter("3", 0), 3000);
  assert.equal(parseRetryAfter(null, 0), null);
  assert.equal(parseRetryAfter("soon", 0), null);
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), 0), 10_000);
});

test("versionByHash finds a jar's version, returns null for an unknown file, and asks once per hash", async () => {
  const known = "a".repeat(128);
  const unknown = "b".repeat(128);
  const urls: string[] = [];
  const http: HttpGet = async (url) => {
    urls.push(url);
    return url.includes(known) ? response(200, VERSION_JSON) : response(404);
  };
  const client = new ModrinthClient({ http, wait: async () => undefined });
  assert.equal((await client.versionByHash(known))?.projectId, VERSION_JSON.project_id);
  assert.equal(await client.versionByHash(unknown), null);
  await client.versionByHash(known.toUpperCase());
  assert.equal(urls.length, 2);
  assert.ok(urls[0].endsWith(`/version_file/${known}?algorithm=sha512`));
  await assert.rejects(client.versionByHash("../x"), /Invalid SHA-512/);
});
