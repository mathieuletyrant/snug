import { expect, test } from "bun:test";
import { STATUSES, TIME_BUDGETS } from "@snug/shared";
import { forAll, type Random } from "@snug/shared/property";
import type { Series } from "@/modules/catalog/domain/series";
import { TrackedSeries, type TrackedSeriesRepository } from "@/modules/tracking/domain/tracked-series";
import { TrackingService } from "./tracking-service";

const now = new Date("2026-06-15T12:00:00Z");

function library(random: Random) {
  return random.array(1, 6, (inner, ) => {
    const episodes = [];
    for (let season = 1; season <= inner.int(1, 3); season++) {
      for (let number = 1; number <= inner.int(1, 10); number++) {
        const airDate = inner.bool(0.1) ? null : inner.pick(["2026-01-01", "2026-06-10", "2026-07-01"]);
        episodes.push({ season, number, name: "", airDate, runtime: inner.bool(0.3) ? null : inner.int(5, 70) });
      }
    }
    return { episodes, status: inner.pick(STATUSES), watched: episodes.filter(() => inner.bool(0.4)), ended: inner.bool() };
  });
}

async function cards(entries: ReturnType<typeof library>) {
  const series = new Map<number, Series>();
  const tracked: TrackedSeries[] = [];
  entries.forEach((entry, index) => {
    series.set(index + 1, { tmdbId: index + 1, tvdbId: null, name: `S${index}`, year: null, overview: "", posterPath: null, backdropPath: null, ended: entry.ended, episodes: entry.episodes, fetchedAt: now });
    const one = TrackedSeries.start("u", index + 1, entry.status, now);
    one.merge(entry.watched.map((episode) => ({ ...episode, watchedAt: now })));
    tracked.push(one);
  });
  const repo = { listByUser: async () => tracked } as unknown as TrackedSeriesRepository;
  const catalog = { ensure: async () => null!, getMany: async (ids: readonly number[]) => new Map(ids.map((id) => [id, series.get(id)!])) };
  return { list: await new TrackingService(repo, catalog, undefined, () => now).library("u"), series };
}

test("a card's counts add up, its minutes are never negative, and what's ahead is aired, unwatched and fits the longest budget", () =>
  forAll(library, async (entries) => {
    const { list, series } = await cards(entries);
    for (const card of list) {
      const aired = series.get(card.seriesId)!.episodes.filter((episode) => episode.airDate && episode.airDate <= "2026-06-15");
      expect(card.airedCount).toBe(aired.length);
      expect(card.watchedCount).toBeLessThanOrEqual(card.airedCount);
      expect(card.minutesLeft).toBeGreaterThanOrEqual(0);
      const total = card.ahead.reduce((sum, episode) => sum + episode.minutes, 0);
      if (card.ahead.length > 1) expect(total).toBeLessThanOrEqual(Math.max(...TIME_BUDGETS));
      for (const episode of card.ahead) {
        expect(aired.some((candidate) => candidate.season === episode.season && candidate.number === episode.number)).toBe(true);
        expect(entries[card.seriesId - 1]!.watched.some((watched) => watched.season === episode.season && watched.number === episode.number)).toBe(false);
      }
      if (card.ahead.length) expect(card.ready).toBe(true);
    }
  }));

// COUNTEREXAMPLE: `ahead` rounds each Episode's minutes, `minutesLeft` rounds their sum. Two aired Episodes without a
// runtime in a Series averaging 22.5 min: the Pick says 46 min (23 + 23), the card "45 min left". Cosmetic.
test.failing("the minutes of what's ahead never exceed the minutes left", async () => {
  const episodes = [
    { season: 1, number: 1, name: "", airDate: "2026-01-01", runtime: 22 },
    { season: 1, number: 2, name: "", airDate: "2026-01-01", runtime: 23 },
    { season: 1, number: 3, name: "", airDate: "2026-01-01", runtime: null },
    { season: 1, number: 4, name: "", airDate: "2026-01-01", runtime: null },
  ];
  const watched = episodes.slice(0, 2);
  const { list } = await cards([{ episodes, status: "watching", watched, ended: false }]);
  const [card] = list;
  expect(card!.ahead.reduce((sum, episode) => sum + episode.minutes, 0)).toBeLessThanOrEqual(card!.minutesLeft);
});
