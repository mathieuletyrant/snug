import { expect, test } from "bun:test";
import { SAVING_TARGETS, STATUSES } from "@snug/shared";
import { forAll, type Random } from "@snug/shared/property";
import { TrackedSeries } from "@/modules/tracking/domain/tracked-series";
import { today } from "@/shared/day";
import { writeCsvExport } from "./csv-export";
import { CsvImportError, csvRowsToEntries, parseCsvImport, readCsv } from "./csv-import";
import { parseImportFile } from "./import-file";

const TITLE_CHARS = ['a', 'Z', ' ', ',', '"', "\n", "é", "'", "\r\n"];

function library(random: Random) {
  return random.array(1, 5, (inner) => {
    const tracked = TrackedSeries.start("u", inner.int(1, 1e6), inner.pick(STATUSES), new Date(0), inner.pick(SAVING_TARGETS), inner.bool());
    tracked.nameSeasons(inner.bool());
    for (const _ of inner.array(0, 8, () => 0)) {
      tracked.merge([{ season: inner.int(1, 5), number: inner.int(1, 30), watchedAt: new Date(inner.int(0, 2e12)) }]);
    }
    if (inner.bool()) tracked.rate({ rating: inner.int(1, 10) });
    for (const _ of inner.array(0, 2, () => 0)) tracked.rate({ rating: inner.int(1, 10), season: inner.int(1, 6) });
    const title = inner.array(1, 12, (chars) => chars.pick(TITLE_CHARS)).join("");
    return { tracked, title };
  });
}

/** What the Import makes of an entry, as TrackingService.import does for a Series not tracked yet. */
const restored = (entry: ReturnType<typeof csvRowsToEntries>[number]) => {
  const tracked = TrackedSeries.start("u", entry.seriesId, entry.status, new Date(0), entry.savingTarget, entry.absoluteNumbering);
  if (entry.namedSeasons !== undefined) tracked.nameSeasons(entry.namedSeasons);
  tracked.merge(entry.watches);
  tracked.mergeRatings(entry.ratings ?? []);
  return tracked;
};

const shape = (tracked: TrackedSeries) => ({
  seriesId: tracked.seriesId,
  status: tracked.status,
  savingTarget: tracked.savingTarget,
  absoluteNumbering: tracked.absoluteNumbering,
  namedSeasons: tracked.namedSeasons,
  ratings: tracked.ratings.sort((a, b) => a.season - b.season),
  // The Export keeps the Day of a Watch, not its time.
  watches: tracked.watches.map((watch) => `${watch.season}x${watch.number}@${today(watch.watchedAt)}`).sort(),
});

test("the Export reads back through the Import without loss (ADR 0003), titles with commas, quotes and line breaks included", () =>
  forAll(library, (entries) => {
    const unique = [...new Map(entries.map((entry) => [entry.tracked.seriesId, entry])).values()];
    const titles = new Map(unique.map((entry) => [entry.tracked.seriesId, entry.title]));
    const csv = writeCsvExport(
      unique.map((entry) => entry.tracked),
      (id) => titles.get(id)!,
    );
    const back = csvRowsToEntries(parseCsvImport(csv), () => null, new Date(0)).map(restored);
    expect(back.map(shape).sort((a, b) => a.seriesId - b.seriesId)).toEqual(unique.map((entry) => shape(entry.tracked)).sort((a, b) => a.seriesId - b.seriesId));
  }));

test("any text either imports or fails with the Import's own error, never another one", () =>
  forAll(
    (random) => random.array(0, 80, (inner) => inner.pick(["title", "tmdb_id", "season", "episode", ",", "\n", '"', "1", "-2", "x", "true", "2026-01-01", "watching", " "])).join(""),
    (text) => {
      try {
        parseCsvImport(text);
      } catch (error) {
        expect(error).toBeInstanceOf(CsvImportError);
      }
      // Quoted fields keep their line breaks: rows never hold an unbalanced reading of the text.
      expect(Array.isArray(readCsv(text))).toBe(true);
    },
    500,
  ));

// Was a counterexample: a Watch numbered 0 from the JSON Import was exported, then refused by the CSV Import.
test("an Export of a Watch the Import file accepted reads back", () => {
  const entries = parseImportFile({
    library: [{ tmdbId: 1 }],
    episodeWatches: [{ showTmdbId: 1, seasonNumber: 1, episodeNumber: 0, watchedAt: "2026-01-01" }],
  });
  expect(entries[0]?.watches).toEqual([]); // E0 is skipped on the way in
  expect(() => parseCsvImport(writeCsvExport(entries.map(restored), () => "Show"))).not.toThrow();
});
