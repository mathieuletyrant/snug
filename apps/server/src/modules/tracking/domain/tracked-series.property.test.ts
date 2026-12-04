import { expect, test } from "bun:test";
import { type SavingTarget, SAVING_TARGETS } from "@snug/shared";
import { forAll, type Random } from "@snug/shared/property";
import { compareEpisodes, hasAired, STATUSES, TrackedSeries } from "./tracked-series";

const TODAY = "2026-06-15";

/** A Series' Episodes: a few seasons, some aired, some dated later, some undated, in a shuffled order. */
function timeline(random: Random) {
  const episodes = [];
  for (let season = 1; season <= random.int(1, 4); season++) {
    for (let number = 1; number <= random.int(0, 8); number++) {
      const airDate = random.bool(0.1) ? null : random.bool(0.75) ? "2026-01-01" : random.pick(["2026-06-15", "2026-07-01"]);
      episodes.push({ season, number, airDate });
    }
  }
  episodes.sort(() => random.next() - 0.5);
  return { ended: random.bool(), episodes };
}

function scenario(random: Random) {
  const series = timeline(random);
  const tracked = TrackedSeries.start("u", 1, random.pick(STATUSES), new Date(0), random.pick(SAVING_TARGETS) as SavingTarget);
  for (const episode of series.episodes) if (random.bool(0.4)) tracked.watch(episode, new Date(random.int(0, 1e12)));
  tracked.choose(random.pick(STATUSES), series, TODAY);
  return { series, tracked };
}

test("the Next Episode is never watched and always after the Progress", () =>
  forAll(scenario, ({ series, tracked }) => {
    const next = tracked.nextEpisode(series.episodes);
    const progress = tracked.progress;
    for (const watch of tracked.watches) expect(compareEpisodes(watch, progress!)).toBeLessThanOrEqual(0);
    if (!next) return;
    expect(tracked.hasWatched(next)).toBe(false);
    if (progress) expect(compareEpisodes(next, progress)).toBeGreaterThan(0);
  }));

test("a chosen Status is one the Series offers, and reconciling again changes nothing", () =>
  forAll(scenario, ({ series, tracked }) => {
    expect(tracked.onDay(series, TODAY).choosable).toContain(tracked.status);
    const before = tracked.status;
    tracked.reconcile(series, TODAY);
    expect(tracked.status).toBe(before);
  }));

test("onDay: Ready only when Watching or Saving up; airing is ready exactly when the Next Episode aired", () =>
  forAll(scenario, ({ series, tracked }) => {
    const day = tracked.onDay(series, TODAY, 7);
    if (day.ready) expect(["watching", "saving"]).toContain(tracked.status);
    expect(day.airing.kind === "ready").toBe(!!day.next && hasAired(day.next, TODAY));
    if (day.airing.kind === "ready") expect(day.airing.left).toBeGreaterThanOrEqual(1);
    if (day.fresh) expect(day.ready).toBe(true);
    if (day.saving) {
      expect(day.saving.out).toBeLessThanOrEqual(day.saving.target === 0 ? day.saving.needed : Infinity);
      if (day.saving.target === 0 && day.saving.reached) expect(day.saving.out).toBe(day.saving.needed);
    }
  }));

test("watching then unwatching an Episode not watched gives back the same Watches; merging only adds", () =>
  forAll(scenario, ({ series, tracked }) => {
    const before = tracked.watches;
    const episode = series.episodes.find((candidate) => !tracked.hasWatched(candidate));
    if (episode) {
      tracked.watch(episode, new Date());
      tracked.unwatch(episode);
      expect(tracked.watches).toEqual(before);
    }
    const status = tracked.status;
    tracked.merge(series.episodes.map((watched) => ({ ...watched, watchedAt: new Date(1) })));
    expect(tracked.status).toBe(status);
    for (const watch of before) expect(tracked.watchedAt(watch)).toEqual(watch.watchedAt);
  }));

// Was a counterexample: the numeric Episode key (season * 1_000_000 + number) read S1E1000000 as S2E0.
test("telling Episodes apart: S1E1000000 is not S2E0", () => {
  const tracked = TrackedSeries.start("u", 1, "watching", new Date(0));
  tracked.watch({ season: 1, number: 1_000_000 }, new Date(0));
  expect(tracked.hasWatched({ season: 2, number: 0 })).toBe(false);
});
