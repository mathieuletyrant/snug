import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/shared/db";
import {
  type Rating,
  type Status,
  TrackedSeries,
  type TrackedSeriesRepository,
  type Watch,
} from "@/modules/tracking/domain/tracked-series";
import { ratings, trackedSeries, watches } from "./schema";

type Row = typeof trackedSeries.$inferSelect;
type Snapshot = Parameters<typeof TrackedSeries.restore>[0];

/**
 * A User's TrackedSeries are read on every screen, so they are kept in memory as stored once read: each read
 * restores fresh aggregates from them, and `save` and `delete` (the only writers) read the one they wrote back.
 * ponytail: one process owns the database; share invalidation if Snug ever runs several.
 */
export class DrizzleTrackedSeriesRepository implements TrackedSeriesRepository {
  private readonly byUser = new Map<string, Map<number, Snapshot>>();

  constructor(private readonly db: Db) {}

  async find(userId: string, seriesId: number) {
    const snapshot = this.byUser.has(userId) ? this.byUser.get(userId)!.get(seriesId) : this.load(userId, seriesId);
    return snapshot ? TrackedSeries.restore(snapshot) : null;
  }

  async listByUser(userId: string) {
    let snapshots = this.byUser.get(userId);
    if (!snapshots) {
      const rows = this.db.select().from(trackedSeries).where(eq(trackedSeries.userId, userId)).all();
      snapshots = new Map(this.snapshots(rows).map((snapshot) => [snapshot.seriesId, snapshot]));
      this.byUser.set(userId, snapshots);
    }
    return [...snapshots.values()].map((snapshot) => TrackedSeries.restore(snapshot));
  }

  async listBySeries(seriesId: number) {
    return this.snapshots(this.db.select().from(trackedSeries).where(eq(trackedSeries.seriesId, seriesId)).all()).map((snapshot) =>
      TrackedSeries.restore(snapshot),
    );
  }

  async seriesIdsWithStatus(statuses: readonly Status[]) {
    return this.db
      .selectDistinct({ id: trackedSeries.seriesId })
      .from(trackedSeries)
      .where(inArray(trackedSeries.status, [...statuses]))
      .all()
      .map((row) => row.id);
  }

  async save(t: TrackedSeries) {
    const key = and(eq(watches.userId, t.userId), eq(watches.seriesId, t.seriesId));
    const row = {
      userId: t.userId,
      seriesId: t.seriesId,
      status: t.status,
      addedAt: t.addedAt,
      savingTarget: t.savingTarget,
      absoluteNumbering: t.absoluteNumbering,
      namedSeasons: t.namedSeasons,
    };
    this.db.transaction((tx) => {
      tx.insert(trackedSeries)
        .values(row)
        .onConflictDoUpdate({
          target: [trackedSeries.userId, trackedSeries.seriesId],
          set: { status: t.status, savingTarget: t.savingTarget, absoluteNumbering: t.absoluteNumbering, namedSeasons: t.namedSeasons },
        })
        .run();
      // A Watch never changes once stored, so only the ones added or removed are written.
      const stored = tx.select({ season: watches.season, number: watches.number }).from(watches).where(key).all();
      for (const gone of stored.filter((watch) => !t.hasWatched(watch))) {
        tx.delete(watches).where(and(key, eq(watches.season, gone.season), eq(watches.number, gone.number))).run();
      }
      const storedKeys = new Set(stored.map((watch) => `${watch.season}x${watch.number}`));
      const rows = t.watches
        .filter((watch) => !storedKeys.has(`${watch.season}x${watch.number}`))
        .map((watch) => ({ ...watch, userId: t.userId, seriesId: t.seriesId }));
      for (let i = 0; i < rows.length; i += 500) tx.insert(watches).values(rows.slice(i, i + 500)).run();
      tx.delete(ratings)
        .where(and(eq(ratings.userId, t.userId), eq(ratings.seriesId, t.seriesId), eq(ratings.episode, 0)))
        .run();
      if (t.ratings.length) {
        tx.insert(ratings).values(t.ratings.map((rating) => ({ ...rating, userId: t.userId, seriesId: t.seriesId }))).run();
      }
    });
    this.reread(t.userId, t.seriesId);
  }

  async delete(userId: string, seriesId: number) {
    this.db.transaction((tx) => {
      tx.delete(watches).where(and(eq(watches.userId, userId), eq(watches.seriesId, seriesId))).run();
      tx.delete(ratings).where(and(eq(ratings.userId, userId), eq(ratings.seriesId, seriesId))).run();
      tx.delete(trackedSeries)
        .where(and(eq(trackedSeries.userId, userId), eq(trackedSeries.seriesId, seriesId)))
        .run();
    });
    this.reread(userId, seriesId);
  }

  /** The TrackedSeries as stored (watch times rounded to the second), or undefined when not tracked. */
  private load(userId: string, seriesId: number): Snapshot | undefined {
    const row = this.db
      .select()
      .from(trackedSeries)
      .where(and(eq(trackedSeries.userId, userId), eq(trackedSeries.seriesId, seriesId)))
      .get();
    return row && this.snapshots([row])[0];
  }

  private reread(userId: string, seriesId: number) {
    const snapshots = this.byUser.get(userId);
    if (!snapshots) return;
    const snapshot = this.load(userId, seriesId);
    if (snapshot) snapshots.set(seriesId, snapshot);
    else snapshots.delete(seriesId);
  }

  /** Loads Watches and Ratings for many rows in one query each per user. */
  private snapshots(rows: Row[]): Snapshot[] {
    if (!rows.length) return [];
    const byKey = new Map<string, Watch[]>();
    const ratingsByKey = new Map<string, Rating[]>();
    for (const userId of new Set(rows.map((row) => row.userId))) {
      const ids = rows.filter((row) => row.userId === userId).map((row) => row.seriesId);
      const ws = this.db
        .select()
        .from(watches)
        .where(and(eq(watches.userId, userId), inArray(watches.seriesId, ids)))
        .all();
      for (const { userId: u, seriesId, ...w } of ws) {
        const k = `${u}:${seriesId}`;
        const list = byKey.get(k);
        if (list) list.push(w);
        else byKey.set(k, [w]);
      }
      const rs = this.db
        .select()
        .from(ratings)
        // Episode Ratings aren't rated in Snug yet.
        .where(and(eq(ratings.userId, userId), inArray(ratings.seriesId, ids), eq(ratings.episode, 0)))
        .all();
      for (const { userId: u, seriesId, episode: _, ...r } of rs) {
        const k = `${u}:${seriesId}`;
        ratingsByKey.set(k, [...(ratingsByKey.get(k) ?? []), r]);
      }
    }
    return rows.map((row) => {
      const key = `${row.userId}:${row.seriesId}`;
      return { ...row, watches: byKey.get(key) ?? [], ratings: ratingsByKey.get(key) ?? [] };
    });
  }
}
