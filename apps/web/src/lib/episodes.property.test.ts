import { expect, test } from "bun:test";
import type { SeriesDetail } from "@snug/shared";
import { forAll } from "@snug/shared/property";
import { currentSeason } from "./episodes";

// 619f4ad: the season progress showed on the last season, not the one being watched.
test("the current season is the Next Episode's, or the last one once caught up", () =>
  forAll(
    (random) => {
      const numbers = [...new Set(random.array(0, 6, () => random.int(1, 30)))].sort((a, b) => a - b);
      const seasons = numbers.map((number) => ({
        number,
        episodes: random.array(1, 5, () => ({ season: number, number: random.int(1, 20) })),
      })) as unknown as SeriesDetail["seasons"];
      const next = seasons.length && random.bool() ? random.pick(seasons).episodes[0]! : null;
      return { next, seasons } as Pick<SeriesDetail, "next" | "seasons">;
    },
    (series) => {
      const current = currentSeason(series);
      if (!series.seasons.length) return expect(current).toBeUndefined();
      expect(series.seasons.map((season) => season.number)).toContain(current!);
      expect(current).toBe(series.next ? series.next.season : series.seasons.at(-1)!.number);
    },
  ));
