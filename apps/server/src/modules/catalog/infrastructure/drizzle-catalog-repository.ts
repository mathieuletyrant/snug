import { and, asc, eq, inArray, lt } from "drizzle-orm";
import type { Db } from "@/shared/db";
import type { CatalogRepository, Episode, Series } from "@/modules/catalog/domain/series";
import { episodes, seasons, series } from "./schema";

/**
 * Series are read on every home, library and calendar but only written by a refresh, so they are kept in memory
 * once read. Every write goes through `save` or `setTvdbId`, which drop the Series to read it back from the database.
 * ponytail: one process owns the database; share invalidation if Snug ever runs several.
 */
export class DrizzleCatalogRepository implements CatalogRepository {
  private readonly cache = new Map<number, Series>();

  constructor(private readonly db: Db) {}

  async get(tmdbId: number) {
    return (await this.getMany([tmdbId])).get(tmdbId) ?? null;
  }

  async getMany(tmdbIds: readonly number[]) {
    const missing = tmdbIds.filter((id) => !this.cache.has(id));
    if (missing.length) for (const [id, entry] of this.load(missing)) this.cache.set(id, entry);
    const result = new Map<number, Series>();
    for (const id of tmdbIds) {
      const cached = this.cache.get(id);
      if (cached) result.set(id, cached);
    }
    return result;
  }

  private load(ids: number[]) {
    const result = new Map<number, Series>();
    const rows = this.db.select().from(series).where(inArray(series.tmdbId, ids)).all();
    for (const row of rows) result.set(row.tmdbId, { ...row, episodes: [], seasonNames: {} });
    const eps = this.db
      .select()
      .from(episodes)
      .where(inArray(episodes.seriesId, ids))
      .orderBy(asc(episodes.season), asc(episodes.number))
      .all();
    for (const { seriesId, ...ep } of eps) result.get(seriesId)?.episodes.push(ep satisfies Episode);
    for (const season of this.db.select().from(seasons).where(inArray(seasons.seriesId, ids)).all()) {
      const names = result.get(season.seriesId)?.seasonNames;
      if (names) names[season.number] = season.name;
    }
    return result;
  }

  async save({ episodes: eps, seasonNames = {}, ...row }: Series) {
    this.db.transaction((tx) => {
      tx.insert(series).values(row).onConflictDoUpdate({ target: series.tmdbId, set: row }).run();
      tx.delete(episodes).where(eq(episodes.seriesId, row.tmdbId)).run();
      if (eps.length) tx.insert(episodes).values(eps.map((episode) => ({ ...episode, seriesId: row.tmdbId }))).run();
      tx.delete(seasons).where(eq(seasons.seriesId, row.tmdbId)).run();
      const named = Object.entries(seasonNames).map(([number, name]) => ({ seriesId: row.tmdbId, number: Number(number), name }));
      if (named.length) tx.insert(seasons).values(named).run();
    });
    this.cache.delete(row.tmdbId);
  }

  async setTvdbId(tmdbId: number, tvdbId: number | null) {
    this.db.update(series).set({ tvdbId }).where(eq(series.tmdbId, tmdbId)).run();
    this.cache.delete(tmdbId);
  }

  async stale(tmdbIds: readonly number[], before: Date) {
    if (!tmdbIds.length) return [];
    const ids = [...tmdbIds];
    const known = new Set(
      this.db
        .select({ id: series.tmdbId })
        .from(series)
        .where(inArray(series.tmdbId, ids))
        .all()
        .map((row) => row.id),
    );
    const old = this.db
      .select({ id: series.tmdbId })
      .from(series)
      .where(and(inArray(series.tmdbId, ids), lt(series.fetchedAt, before)))
      .all()
      .map((row) => row.id);
    return [...ids.filter((id) => !known.has(id)), ...old];
  }
}
