import { expect, test } from "bun:test";
import { type SeriesCard, TIME_BUDGETS } from "@snug/shared";
import { forAll, type Random } from "@snug/shared/property";
import { picks, shortest } from "./pick";

function cards(random: Random) {
  return random.array(0, 6, (inner) => {
    const ahead = inner.array(0, 6, (episode) => ({ season: 1, number: 1, absolute: 1, minutes: episode.int(1, 70), seasonEnd: false }));
    const saving = inner.bool(0.3) ? { target: 3, out: 3, needed: inner.int(1, 4), reached: true, completeOn: null } : null;
    return { seriesId: inner.int(1, 1e6), fresh: inner.bool(), rating: inner.bool() ? inner.int(1, 10) : null, saving, ahead } as unknown as SeriesCard;
  });
}

test("a Pick fits its budget, starts at the Next Episode, takes all a Saving up Series needs, and New ones come first", () =>
  forAll(
    (random) => ({ list: cards(random), budget: random.pick(TIME_BUDGETS) }),
    ({ list, budget }) => {
      const found = picks(list, budget, Math.random);
      for (const pick of found) {
        expect(pick.minutes).toBeLessThanOrEqual(budget);
        expect(pick.episodes).toEqual(pick.card.ahead.slice(0, pick.episodes.length));
        expect(pick.episodes.length).toBeGreaterThanOrEqual(pick.card.saving?.needed ?? 1);
      }
      const fresh = found.map((pick) => pick.card.fresh);
      expect(fresh).toEqual([...fresh].sort((a, b) => Number(b) - Number(a)));
      const fallback = shortest(list);
      if (fallback) expect(fallback.episodes.length).toBe(fallback.card.saving?.needed ?? 1);
    },
    500,
  ));
