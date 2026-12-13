// The HTTP seam and the request rate limiter. Tests pass a fake HttpGet, so no network is used.

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type HttpGet = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const WINDOW_MS = 60_000;

/** Sliding-window limiter: at most `perWindow` acquisitions in any WINDOW_MS span. */
export class RateLimiter {
  private stamps: number[] = [];
  private readonly perWindow: number;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(perWindow: number, now: () => number = Date.now, wait: (ms: number) => Promise<void> = sleep) {
    this.perWindow = perWindow;
    this.now = now;
    this.wait = wait;
  }

  async acquire(): Promise<void> {
    for (;;) {
      const t = this.now();
      this.stamps = this.stamps.filter((s) => t - s < WINDOW_MS);
      if (this.stamps.length < this.perWindow) {
        this.stamps.push(t);
        return;
      }
      await this.wait(WINDOW_MS - (t - this.stamps[0]));
    }
  }
}

/** Reads Modrinth's X-Ratelimit-Reset (seconds until the window resets). Null when missing or unusable. */
export function parseRateLimitReset(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  return Number(value.trim()) * 1000;
}

/** Reads Retry-After as seconds or as an HTTP date. Returns null when it is missing or unusable. */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}
