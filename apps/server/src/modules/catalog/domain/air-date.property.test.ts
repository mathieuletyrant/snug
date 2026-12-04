import { expect, test } from "bun:test";
import { forAll, type Random } from "@snug/shared/property";
import { addDays, atHourIn } from "@/shared/day";
import { airDateHere, type Release } from "./air-date";

const ZONES = [
  "UTC", "America/Los_Angeles", "America/New_York", "America/Toronto", "America/Santiago", "America/Havana",
  "Europe/London", "Europe/Paris", "Asia/Tokyo", "Asia/Seoul", "Asia/Beirut", "Australia/Lord_Howe", "Pacific/Chatham",
  "Asia/Kolkata", "Pacific/Kiritimati", "Pacific/Pago_Pago",
];
const release = (random: Random): Release => ({ timeZone: random.pick(ZONES), hour: random.pick([0, 18, 21]) });

/** The wall-clock day and hour of a moment in a time zone. */
const wallClock = (at: Date, timeZone: string) => {
  const [day, time] = at.toLocaleString("sv-SE", { timeZone }).split(" ");
  return { day, hour: Number(time!.slice(0, 2)) };
};

// ad933c6: an Episode out at 18:00 in Los Angeles was Aired a day early in Paris.
test("without a known release, the Air date is TMDB's day", () =>
  forAll((random) => random.day(), (day) => expect(airDateHere(day, null)).toBe(day)));

test("the Air date is TMDB's day give or take one, and never goes back when TMDB's day goes forward", () =>
  forAll(
    (random) => ({ day: random.day(), later: random.int(0, 3), release: release(random) }),
    ({ day, later, release }) => {
      const here = airDateHere(day, release);
      expect([addDays(day, -1), day, addDays(day, 1)]).toContain(here);
      expect(airDateHere(addDays(day, later), release) >= here).toBe(true);
    },
    500,
  ));

/** The time zones `releaseOf` can answer (platforms, prime time per country). */
const RELEASE_ZONES = ["UTC", "America/Los_Angeles", "America/New_York", "America/Toronto", "Europe/London", "Asia/Tokyo", "Asia/Seoul"];

test("the release moment reads back as that day and hour in the release's time zone", () =>
  forAll(
    (random) => ({ day: random.day(), release: { timeZone: random.pick(RELEASE_ZONES), hour: random.pick([0, 18, 21]) } }),
    ({ day, release }) => {
      expect(wallClock(atHourIn(day, release.hour, release.timeZone), release.timeZone)).toEqual({ day, hour: release.hour });
    },
    1000,
  ));

// Counterexample: one offset correction is wrong when a DST change falls between the guess and the answer, which
// takes an offset past ±12 h (Chatham +12:45/+13:45). No release zone has one; this pins it for the day one does.
test.failing("Chatham's DST change days read back an hour late", () => {
  expect(wallClock(atHourIn("1996-03-16", 21, "Pacific/Chatham"), "Pacific/Chatham")).toEqual({ day: "1996-03-16", hour: 21 });
});
