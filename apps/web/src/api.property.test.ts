import { afterAll, expect, test } from "bun:test";
import { forAll } from "@snug/shared/property";

// The browser globals api() reaches, faked: a clock, sessionStorage, location.reload and a fetch an auth proxy answers.
const real = { fetch: globalThis.fetch, now: Date.now };
afterAll(() => {
  Object.assign(globalThis, { fetch: real.fetch, location: undefined, sessionStorage: undefined });
  Date.now = real.now;
});
let clock = 0;
let reloads: number[] = [];
const storage = new Map<string, string>();
Object.assign(globalThis, {
  location: { origin: "http://snug.local", href: "http://snug.local/", reload: () => reloads.push(clock) },
  sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
});
Date.now = () => clock;
globalThis.fetch = (async () => ({ type: "opaqueredirect", ok: false, status: 0 })) as unknown as typeof fetch;

const { api, ApiError } = await import("./api");

// 81f659f: an expired auth proxy session left the app failing every call instead of signing in again.
test("a redirect from an auth proxy reloads to sign in, never twice within a minute, and fails the call", () =>
  forAll(
    (random) => random.array(1, 40, () => random.pick([0, 1, 1_000, 30_000, 59_999, 60_000, 60_001, random.int(0, 200_000)])),
    async (waits) => {
      clock = 1_000_000;
      reloads = [];
      storage.clear();
      for (const wait of waits) {
        clock += wait;
        await expect(api("/home")).rejects.toBeInstanceOf(ApiError);
      }
      expect(reloads[0]).toBe(1_000_000 + waits[0]!);
      for (let i = 1; i < reloads.length; i++) expect(reloads[i]! - reloads[i - 1]!).toBeGreaterThanOrEqual(60_000);
      // And it does reload once a minute has passed since the last one.
      const last = reloads.at(-1)!;
      clock = last + 60_000;
      await api("/home").catch(() => {});
      expect(reloads.at(-1)).toBe(clock);
    },
  ));
