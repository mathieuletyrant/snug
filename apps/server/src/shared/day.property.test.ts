import { expect, test } from "bun:test";
import { forAll } from "@snug/shared/property";
import { addDays, startOf, today } from "./day";

/** Zones with odd offsets, DST at midnight (Santiago, Havana, Asunción), or a day skipped once (Apia). */
const ZONES = ["UTC", "Europe/Paris", "America/Los_Angeles", "America/Santiago", "America/Havana", "America/Asuncion", "Asia/Kathmandu", "Australia/Lord_Howe", "Pacific/Apia", "Pacific/Chatham"];

function inZone<T>(zone: string, fn: () => T): T {
  const saved = process.env.TZ;
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
}

test("addDays: moving back undoes moving forward, and two moves add up", () =>
  forAll(
    (random) => ({ day: random.day(), a: random.int(-400, 400), b: random.int(-400, 400) }),
    ({ day, a, b }) => {
      expect(addDays(addDays(day, a), -a)).toBe(day);
      expect(addDays(addDays(day, a), b)).toBe(addDays(day, a + b));
      expect(addDays(day, 1) > day).toBe(true);
    },
  ));

test("the start of a day reads back as that day, in every time zone, across DST changes", () =>
  forAll(
    (random) => ({ day: random.day(), zone: random.pick(ZONES) }),
    ({ day, zone }) => inZone(zone, () => expect(today(startOf(day))).toBe(day)),
    500,
  ));

// COUNTEREXAMPLE: Samoa skipped 2011-12-30 (it jumped across the date line), so its start is the 31st. No user
// impact: a Day that never existed there can't be an air date or a Watch day of a Snug running in Pacific/Apia.
test.failing("a day skipped by its time zone still reads back as itself", () =>
  inZone("Pacific/Apia", () => expect(today(startOf("2011-12-30"))).toBe("2011-12-30")),
);
