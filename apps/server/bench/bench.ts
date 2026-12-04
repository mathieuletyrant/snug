/**
 * Hot-path benchmark on a realistic library: 190 Series (two long-runners of 1100 and 780 Episodes), one User
 * with most of them watched. Run: `bun bench/bench.ts` from apps/server.
 */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { Series } from "@/modules/catalog/domain/series";
import { DrizzleCatalogRepository } from "@/modules/catalog/infrastructure/drizzle-catalog-repository";
import { CatalogService } from "@/modules/catalog/application/catalog-service";
import { TrackingService } from "@/modules/tracking/application/tracking-service";
import { DrizzleTrackedSeriesRepository } from "@/modules/tracking/infrastructure/drizzle-tracked-series-repository";
import { TrackedSeries } from "@/modules/tracking/domain/tracked-series";
import { addDays, today } from "@/shared/day";
import type { Db } from "@/shared/db";

const sqlite = new Database(":memory:", { strict: true });
const db = drizzle({ client: sqlite }) as unknown as Db;
migrate(db, { migrationsFolder: join(import.meta.dir, "../drizzle") });
sqlite.run(`insert into user (id, name, email, email_verified, created_at, updated_at) values ('u', 'U', 'u@x.io', 0, 0, 0)`);

const day = today();
const catalogRepo = new DrizzleCatalogRepository(db);
const repo = new DrizzleTrackedSeriesRepository(db);
const noSource = { fetch: () => Promise.reject(new Error("offline")), tvdbId: async () => null, search: async () => [], findByEpisode: async () => null };
const catalog = new CatalogService(catalogRepo, noSource);
const tracking = new TrackingService(repo, catalog);

const statuses = ["watching", "watching", "watching", "saving", "completed", "watchlist", "paused", "dropped"] as const;
for (let id = 1; id <= 190; id++) {
  const count = id === 1 ? 1100 : id === 2 ? 780 : 10 * (3 + (id % 6));
  const perSeason = id === 1 ? 50 : id === 2 ? 22 : 10;
  const episodes = Array.from({ length: count }, (_, index) => ({
    season: Math.floor(index / perSeason) + 1,
    number: (index % perSeason) + 1,
    name: `Episode ${index + 1}`,
    airDate: addDays(day, index - count + (id % 3 === 0 ? 5 : -1)),
    runtime: 24 + (id % 30),
  }));
  const series: Series = {
    tmdbId: id, tvdbId: null, name: `Series ${id}`, year: 2000 + (id % 25), overview: "x".repeat(300),
    posterPath: "/p.jpg", backdropPath: "/b.jpg", ended: id % 4 === 0, episodes, fetchedAt: new Date(),
  };
  await catalogRepo.save(series);
  const tracked = TrackedSeries.start("u", id, statuses[id % statuses.length]!, new Date());
  tracked.merge(episodes.slice(0, Math.floor(count * 0.8)).map((episode) => ({ ...episode, watchedAt: new Date() })));
  await repo.save(tracked);
}

async function measure(name: string, fn: () => Promise<unknown>, runs = 50) {
  for (let i = 0; i < 5; i++) await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(`${name.padEnd(24)} median ${times[runs >> 1]!.toFixed(2).padStart(7)} ms   p90 ${times[Math.floor(runs * 0.9)]!.toFixed(2).padStart(7)} ms`);
}

await measure("home", () => tracking.home("u"));
await measure("library", () => tracking.library("u"));
await measure("detail (1100 eps)", () => tracking.detail("u", 1));
await measure("detail (40 eps)", () => tracking.detail("u", 9));
await measure("watch + unwatch (1100)", async () => {
  await tracking.watchEpisode("u", 1, { season: 22, number: 50 });
  await tracking.unwatchEpisode("u", 1, { season: 22, number: 50 });
});
await measure("airing (calendar)", () => tracking.airing("u", addDays(day, -30)));
await measure("newEpisodesOn", () => tracking.newEpisodesOn([day, addDays(day, -1)]));
