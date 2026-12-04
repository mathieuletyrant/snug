import { expect, test } from "bun:test";
import { forAll, type Random } from "@snug/shared/property";
import { numberAbsolutely } from "./series";

/** Seasons numbered from 1 each, or on from the season before (One Piece), as TMDB does. */
function wellNumbered(random: Random) {
  const episodes = [];
  let before = 0;
  for (let season = 1; season <= random.int(1, 6); season++) {
    const count = random.int(1, 30);
    const first = random.bool() ? 1 : before + 1;
    for (let index = 0; index < count; index++) episodes.push({ season, number: first + index });
    before += count;
  }
  return episodes;
}

const absolutes = (episodes: { season: number; number: number }[]) => episodes.map(numberAbsolutely(episodes)).map((episode) => episode.absolute);

test("Absolute numbers of a Series numbered like TMDB's count 1, 2, 3… in Episode order", () =>
  forAll(wellNumbered, (episodes) => {
    expect(absolutes(episodes)).toEqual(episodes.map((_, index) => index + 1));
  }));

// COUNTEREXAMPLE (smallest, 2 Episodes): a season with a gap in its numbers. S1 = {E2} counts 1 Episode, so S2
// starting at E2 keeps its own numbers (2 > 1): S1E2 and S2E2 both read "Ep. 2". Same with S1 = {E1, E100}, S2 from E4.
// Impact: two Episodes with the same label in Absolute numbering; only when TMDB skips an Episode number.
test.failing("Absolute numbers are unique and increase in Episode order, even with gaps", () => {
  const episodes = [
    { season: 1, number: 2 },
    { season: 2, number: 2 },
  ];
  const numbers = absolutes(episodes);
  expect(new Set(numbers).size).toBe(numbers.length);
  for (let i = 1; i < numbers.length; i++) expect(numbers[i]!).toBeGreaterThan(numbers[i - 1]!);
});
