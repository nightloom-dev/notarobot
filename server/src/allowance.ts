// Daily limits and the day cache of the two playground routes (SPEC §8, AC-24, INV-13), kept in a
// key-value store: Vercel's runtime cache in production, a Map in tests. Written by stream D.

/** The part of `@vercel/functions`' RuntimeCache the server uses. */
export type Store = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ttl?: number }): Promise<void>;
};

export type Route = "screen" | "package";

/** Requests a day: `ip` from one address (cache hits count), `all` from everyone (misses only). */
export type Limit = { ip: number; all: number };

/** Keys outlive their day by one, then the store drops them. */
const TTL_S = 2 * 86_400;

export function allowance(store: Store, now: () => number) {
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const count = async (key: string) => Number((await store.get(key)) ?? 0);
  // ponytail: read then write, so two requests in the same instant may both pass the last slot;
  // the overshoot is one request per race, fine for a demo's spend cap.
  const take = async (key: string, limit: number) => {
    const n = await count(key);
    if (n >= limit) return false;
    await store.set(key, n + 1, { ttl: TTL_S });
    return true;
  };
  return {
    /** Counts one request from `ip`; false once that address spent its allowance today. */
    takeIp: (route: Route, ip: string, limit: Limit) => take(`limit:${route}:${day()}:${ip}`, limit.ip),
    /** Counts one uncached request; false once everyone together spent the day's allowance. */
    takeAll: (route: Route, limit: Limit) => take(`limit:${route}:${day()}:all`, limit.all),
    /** What is left today for everyone (`/api/health`). */
    left: async (route: Route, limit: Limit) => Math.max(0, limit.all - (await count(`limit:${route}:${day()}:all`))),
    /** Today's cached answer for `key` (a scenario slug or a sorted name list), or null. */
    cached: async <T>(route: Route, key: string) => ((await store.get(`cache:${route}:${day()}:${key}`)) ?? null) as T | null,
    remember: (route: Route, key: string, value: unknown) => store.set(`cache:${route}:${day()}:${key}`, value, { ttl: TTL_S }),
  };
}
