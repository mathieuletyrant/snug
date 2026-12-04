import { expect, test } from "bun:test";
import { STATUSES } from "@snug/shared";
import { forAll, type Random } from "@snug/shared/property";
import type { Series } from "@/modules/catalog/domain/series";
import { DrizzleCatalogRepository } from "@/modules/catalog/infrastructure/drizzle-catalog-repository";
import { TrackedSeries } from "@/modules/tracking/domain/tracked-series";
import { testDb } from "@/shared/testing";
import { DrizzleTrackedSeriesRepository } from "./drizzle-tracked-series-repository";

const USERS = ["u", "v"];
const SERIES = [1, 2, 3, 4];
const seconds = (at: Date) => Math.floor(at.getTime() / 1000);
const at = (random: Random) => new Date(Date.UTC(2026, 0, 1) + random.int(0, 1e10));
const episode = (random: Random) => ({ season: random.int(1, 3), number: random.int(1, 6) });

/** A TrackedSeries as the database keeps it: order-free, times to the second. */
const stored = (tracked: TrackedSeries | null) =>
  tracked && {
    userId: tracked.userId,
    seriesId: tracked.seriesId,
    status: tracked.status,
    savingTarget: tracked.savingTarget,
    absoluteNumbering: tracked.absoluteNumbering,
    namedSeasons: tracked.namedSeasons,
    addedAt: seconds(tracked.addedAt),
    watches: tracked.watches.map((watch) => [watch.season, watch.number, seconds(watch.watchedAt)]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!),
    ratings: tracked.ratings.sort((a, b) => a.season - b.season),
  };

type Step =
  | { kind: "change"; userId: string; seriesId: number; status: (typeof STATUSES)[number]; at: Date; watch: { season: number; number: number }[]; unwatch: { season: number; number: number }[]; rate: { season: number; rating: number | null } | null; flags: [boolean, boolean] }
  | { kind: "delete"; userId: string; seriesId: number }
  | { kind: "read"; userId: string };

const step = (random: Random): Step => {
  const userId = random.pick(USERS);
  const seriesId = random.pick(SERIES);
  const kind = random.pick(["change", "change", "change", "delete", "read"] as const);
  if (kind === "delete") return { kind, userId, seriesId };
  if (kind === "read") return { kind, userId };
  return {
    kind, userId, seriesId, status: random.pick(STATUSES), at: at(random),
    watch: random.array(0, 8, episode), unwatch: random.array(0, 3, episode),
    rate: random.bool() ? { season: random.int(0, 3), rating: random.bool(0.8) ? random.int(1, 10) : null } : null,
    flags: [random.bool(), random.bool()],
  };
};

// The perf caches (not a fix commit): a cached repository must read exactly what a cold one reads from the database.
test("the cached TrackedSeries repository always reads what the database holds", () =>
  forAll(
    (random) => ({ warm: random.bool(), steps: random.array(1, 40, step) }),
    async ({ warm, steps }) => {
      const { db } = testDb(USERS);
      const cached = new DrizzleTrackedSeriesRepository(db);
      if (warm) await cached.listByUser("u");
      for (const current of steps) {
        if (current.kind === "read") await cached.listByUser(current.userId);
        else if (current.kind === "delete") await cached.delete(current.userId, current.seriesId);
        else {
          const tracked = (await cached.find(current.userId, current.seriesId)) ?? TrackedSeries.start(current.userId, current.seriesId, current.status, current.at);
          for (const watched of current.watch) tracked.watch(watched, current.at);
          for (const unwatched of current.unwatch) tracked.unwatch(unwatched);
          if (current.rate) tracked.rate(current.rate);
          tracked.numberAbsolutely(current.flags[0]);
          tracked.nameSeasons(current.flags[1]);
          await cached.save(tracked);
        }
        const cold = new DrizzleTrackedSeriesRepository(db);
        for (const userId of USERS) {
          const bySeries = (list: TrackedSeries[]) => list.map(stored).sort((a, b) => a!.seriesId - b!.seriesId);
          expect(bySeries(await cached.listByUser(userId))).toEqual(bySeries(await cold.listByUser(userId)));
          for (const seriesId of SERIES) expect(stored(await cached.find(userId, seriesId))).toEqual(stored(await cold.find(userId, seriesId)));
        }
      }
    },
    60,
  ));

test("each read is a TrackedSeries of its own: changing one never shows in the next read", () =>
  forAll(
    (random) => ({ watch: random.array(1, 10, episode), extra: episode(random), rate: random.int(1, 10) }),
    async ({ watch, extra, rate }) => {
      const { db } = testDb();
      const repo = new DrizzleTrackedSeriesRepository(db);
      const tracked = TrackedSeries.start("u", 1, "watching", new Date(0));
      for (const watched of watch) tracked.watch(watched, new Date(0));
      await repo.save(tracked);
      for (const read of [() => repo.find("u", 1), async () => (await repo.listByUser("u"))[0]!]) {
        const before = stored(await read());
        const first = (await read())!;
        first.watch(extra, new Date(5000));
        first.unwatch(watch[0]!);
        first.rate({ rating: rate });
        first.nameSeasons(true);
        expect(stored(await read())).toEqual(before);
      }
    },
  ));

const series = (random: Random, tmdbId: number): Series => ({
  tmdbId, tvdbId: random.bool() ? random.int(1, 1e6) : null, name: `S${random.int(0, 99)}`, year: random.int(1990, 2030),
  overview: "", posterPath: null, backdropPath: null, ended: random.bool(),
  episodes: [...new Map(random.array(0, 10, (inner) => ({ ...episode(inner), name: "e", airDate: random.bool() ? random.day() : null, runtime: random.bool() ? random.int(20, 60) : null })).map((entry) => [`${entry.season}x${entry.number}`, entry])).values()],
  seasonNames: Object.fromEntries(random.array(0, 2, () => [random.int(1, 3), `Arc ${random.int(0, 9)}`])),
  fetchedAt: new Date(random.int(0, 2e12)),
});

test("the cached Catalog repository always reads what the database holds", () =>
  forAll(
    (random) => random.array(1, 30, (inner) => ({ kind: inner.pick(["save", "tvdb", "read"] as const), tmdbId: inner.pick(SERIES), series: series(inner, 0), tvdbId: inner.bool() ? inner.int(1, 1e6) : null })),
    async (steps) => {
      const { db } = testDb();
      const cached = new DrizzleCatalogRepository(db);
      for (const current of steps) {
        if (current.kind === "save") await cached.save({ ...current.series, tmdbId: current.tmdbId });
        else if (current.kind === "tvdb") await cached.setTvdbId(current.tmdbId, current.tvdbId);
        else await cached.getMany(SERIES);
        expect(await cached.getMany(SERIES)).toEqual(await new DrizzleCatalogRepository(db).getMany(SERIES));
      }
    },
    100,
  ));
