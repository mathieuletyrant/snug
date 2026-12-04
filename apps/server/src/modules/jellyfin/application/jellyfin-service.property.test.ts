import { expect, test } from "bun:test";
import { DEFAULT_PREFERENCES } from "@snug/shared";
import { forAll } from "@snug/shared/property";
import type { CatalogService } from "@/modules/catalog/application/catalog-service";
import type { IdentityService } from "@/modules/identity/application/identity-service";
import type { TrackingService } from "@/modules/tracking/application/tracking-service";
import { testDb } from "@/shared/testing";
import { JellyfinService } from "./jellyfin-service";

const TEN_MINUTES = 600_000;

function setup() {
  const { db } = testDb();
  let now = Date.parse("2026-10-21T20:00:00Z");
  const series = { tmdbId: 1, name: "Severance", episodes: [1, 2, 3].map((number) => ({ season: 1, number, name: "", airDate: null })) };
  const catalog = { resolve: async () => 1, ensure: async () => series, refresh: async () => series } as unknown as CatalogService;
  const tracking = { watchEpisode: async () => null, absolutelyNumbered: async () => new Set() } as unknown as TrackingService;
  const identity = {
    webhookTokens: { userIdOf: () => "u" },
    nameOf: () => "U",
    preferences: () => DEFAULT_PREFERENCES,
  } as unknown as IdentityService;
  const service = new JellyfinService(db, identity, catalog, tracking, { notify: async () => {} }, () => new Date(now));
  return { service, advance: (ms: number) => (now += ms), now: () => now };
}

// Finishing an Episode fires PlaybackStop, then UserDataSaved: both are a Watch.
const finishingType = (number: number) => (number % 2 ? "PlaybackStop" : "UserDataSaved");
const watchedCall = (number: number) => ({
  NotificationType: finishingType(number),
  PlayedToCompletion: true,
  Played: true,
  ItemType: "Episode",
  SeriesName: "Severance",
  SeasonNumber: 1,
  EpisodeNumber: number,
});

// a8f3d90: a burst of ignored calls pushed Watched ones out of the history.
// 13b2df7: the UserDataSaved echo of a finished Episode was recorded as a rewatch.
test("every Watch outside the duplicate window is kept; one within 10 minutes of the same Episode is ignored", () =>
  forAll(
    (random) =>
      random.array(1, 60, () => ({
        // Seconds, with the window's edge often hit exactly.
        wait: random.pick([0, 1, 59, 599, 600, 601, 3600, random.int(0, 900)]) * 1000,
        call: random.bool(0.4) ? ({ kind: "watched", number: random.int(1, 3) } as const) : ({ kind: "ignored", burst: random.int(1, 8) } as const),
      })),
    async (steps) => {
      const { service, advance, now } = setup();
      const recorded: { number: number; at: number }[] = [];
      for (const { wait, call } of steps) {
        advance(wait);
        if (call.kind === "ignored") {
          for (let i = 0; i < call.burst; i++) await service.handle("t", { NotificationType: "UserDataSaved", Name: "pause" });
          continue;
        }
        const duplicate = recorded.some((watch) => watch.number === call.number && now() - watch.at <= TEN_MINUTES);
        const { outcome } = await service.handle("t", watchedCall(call.number));
        expect(outcome).toBe(duplicate ? "ignored" : "watched");
        if (!duplicate) recorded.push({ number: call.number, at: now() });
      }
      const history = service.events("u");
      expect(history.filter((event) => event.outcome === "watched")).toHaveLength(recorded.length);
      expect(history.filter((event) => event.outcome !== "watched").length).toBeLessThanOrEqual(100);
    },
    100,
  ), 60_000); // ~20 s on a loaded machine
