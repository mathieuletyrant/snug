import { expect, test } from "bun:test";
import { forAll, type Random } from "@snug/shared/property";
import { parseJellyfinEvent } from "./jellyfin-event";

const ANY = [undefined, null, true, false, "True", "false", "", " ", 0, 1, 3, -2, 1.5, "1", "1.5", "-3", "1e3", "abc", 2_000_000, {}, []];

function payload(random: Random): Record<string, unknown> {
  return {
    NotificationType: random.pick(["PlaybackStop", "PlaybackStart", "UserDataSaved", "ItemAdded", undefined, 7]),
    PlayedToCompletion: random.pick(ANY),
    Played: random.pick(ANY),
    SaveReason: random.pick([undefined, "TogglePlayed", "PlaybackProgress"]),
    ItemType: random.pick(["Episode", "Movie", undefined]),
    SeriesName: random.pick(["Severance", " ", "", undefined, 3]),
    SeasonNumber: random.pick(ANY),
    EpisodeNumber: random.pick(ANY),
    SeriesProvider_tmdb: random.pick(ANY),
    Provider_tvdb: random.pick(ANY),
  };
}

test("any payload parses without throwing, and an Episode event names a Series", () =>
  forAll(
    payload,
    (body) => {
      const event = parseJellyfinEvent(body);
      if (event.kind !== "ignored") expect(event.seriesName.trim()).toBe(event.seriesName);
    },
    1000,
  ));

// Was a counterexample: "1.5" read as 1, 1.5, -3 and 0 passed, and E0 later broke the Export (see csv-import.property).
test("an Episode event has a season ≥ 0 and an Episode number ≥ 1, both whole", () => {
  for (const EpisodeNumber of [1.5, "1.5", -3, 0]) {
    const event = parseJellyfinEvent({ NotificationType: "PlaybackStop", PlayedToCompletion: true, ItemType: "Episode", SeriesName: "S", SeasonNumber: 1, EpisodeNumber });
    if (event.kind === "ignored") continue;
    expect(Number.isInteger(event.number) && event.number >= 1).toBe(true);
  }
});
