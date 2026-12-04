/**
 * Property-based tests without a dependency (tests only): a check runs on many generated values, and a failure
 * names the seed that reproduces it: `PROPERTY_SEED=<seed> bun test <file>`.
 * ponytail: no shrinking, a failing value is reported as generated; fast-check if counterexamples get hard to read.
 */

/** A seeded random source (mulberry32) with the few shapes tests need. */
export class Random {
  constructor(private state: number) {}

  /** In [0, 1). */
  next() {
    let value = (this.state = (this.state + 0x6d2b79f5) | 0);
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  /** A whole number from `min` to `max`, both included. */
  int(min: number, max: number) {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  bool(chance = 0.5) {
    return this.next() < chance;
  }

  pick<T>(values: readonly T[]): T {
    return values[this.int(0, values.length - 1)]!;
  }

  array<T>(min: number, max: number, item: (random: Random) => T): T[] {
    return Array.from({ length: this.int(min, max) }, () => item(this));
  }

  /** A YYYY-MM-DD day from 1990 to 2039. */
  day() {
    return new Date(Date.UTC(1990, 0, 1) + this.int(0, 50 * 365) * 86_400_000).toISOString().slice(0, 10);
  }
}

// Read through globalThis: this package is typed for the browser too, where `process` is unknown.
const seedEnv = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.PROPERTY_SEED;
const fixedSeed = seedEnv ? Number(seedEnv) : null;

/** Runs `check` on `runs` values made by `generate`; throws with the seed and value of the first failure. */
export async function forAll<T>(generate: (random: Random) => T, check: (value: T) => unknown, runs = 200) {
  const base = fixedSeed ?? Math.floor(Math.random() * 2 ** 31);
  for (let run = 0; run < (fixedSeed === null ? runs : 1); run++) {
    const seed = base + run;
    const value = generate(new Random(seed));
    try {
      await check(value);
    } catch (error) {
      const shown = JSON.stringify(value, (_, inner) => (inner instanceof Map ? [...inner] : inner));
      throw new Error(`Property failed with PROPERTY_SEED=${seed} on ${shown?.slice(0, 2000)}\n${error instanceof Error ? error.message : error}`, {
        cause: error,
      });
    }
  }
}
