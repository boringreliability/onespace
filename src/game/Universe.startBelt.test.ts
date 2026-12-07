/**
 * v5 sub-plan 1, Task 6 (phase A) — a start with a belt.
 *
 * A new game wakes without a jump drive, so the start system is where the
 * player stays until one is built: it must have an asteroid belt.
 * `Universe.pickStartSystem` skips candidates without `hasAsteroidBelt`; the
 * score is unchanged. (The fallbacks when none of the 24 has a belt are in
 * Universe.startBelt.fallback.test.ts.)
 *
 * Seeds (as passed to `new Universe({ seed })`):
 *  - DEFAULT_UNIVERSE_SEED → Fyss, `gx-1mwhji--377.-3.266.1` (beltFixture's
 *    start system, and the system of v2-golden.json) — lock.
 *  - 1, 2, 4, 7, 9, 10: today's start already has a belt; the pick is
 *    unchanged (the score did not move) — lock.
 *  - 1…50: every start has a belt. Today 18 of them do not
 *    (3, 5, 6, 8, 14, 16, 18, 20, 21, 25, 28, 30, 32, 38, 40, 43, 49, 50).
 *  - 7919, 39595, 87109, 118785, 126704, 150461: today's start has NO belt
 *    (Cold Retainer, SGR 85-5, Vil-va, JT 18-9, The Modest Crossing,
 *    Nightmoor — verified with today's code), while 10–12 of their 24
 *    candidates have one: the new start is one of those.
 *
 * Runs a REAL `Universe.init` (renderer and scene stubbed, as beltFixture).
 */

import { describe, expect, it } from 'vitest';

import { generateGalaxy, sampleSystemsNear } from '@/gen/galaxy';
import { generateSystem } from '@/gen/system';
import type { StarSystemSpec, Vec3 } from '@/gen/types';
import { Rng, hashSeed } from '@/math/rng';
import { DEFAULT_UNIVERSE_SEED, Universe } from './Universe';
import { nodeCtx, startSystem } from './testing/beltFixture';

function startOf(seed: number): StarSystemSpec {
  const u = new Universe({ seed });
  u.init(nodeCtx());
  return u.system;
}

/** The 24 candidates `pickStartSystem` scores (as src/gen/belt.test.ts finds them). */
function candidates24(seed: number): StarSystemSpec[] {
  const galaxy = generateGalaxy(seed);
  const rng = new Rng(hashSeed(seed, 'start'));
  const r = galaxy.radiusLy * 0.34;
  const theta = rng.range(0, Math.PI * 2);
  const probe: Vec3 = [r * Math.cos(theta), rng.gaussian(0, 30), r * Math.sin(theta)];
  return sampleSystemsNear(galaxy, probe, 260, 96)
    .slice(0, 24)
    .map((stub) => generateSystem(galaxy, stub));
}

const FYSS_ID = 'gx-1mwhji--377.-3.266.1';

describe('the start system for the default seed is still Fyss', () => {
  it("Given the default seed, When a new game starts, Then the start is Fyss with beltFixture's id, and it has a belt — lock", () => {
    const s = startOf(DEFAULT_UNIVERSE_SEED);
    expect(s.name).toBe('Fyss');
    expect(s.id).toBe(FYSS_ID);
    expect(s.id).toBe(startSystem().id);
    expect(s.hasAsteroidBelt).toBe(true);
  });
});

describe('the score is unchanged where the start already had a belt', () => {
  const TODAY: ReadonlyArray<[number, string]> = [
    [1, 'gx-1--302.1.-34.12'],
    [2, 'gx-2-222.1.114.10'],
    [4, 'gx-4-12.4.-281.14'],
    [7, 'gx-7--131.0.-124.26'],
    [9, 'gx-9--1730.0.411.9'],
    [10, 'gx-a-385.3.467.12'],
  ];
  for (const [seed, id] of TODAY) {
    it(`Given seed ${seed}, whose start has a belt today, When a new game starts, Then the start is the same system (${id}) — lock`, () => {
      const s = startOf(seed);
      expect(s.id).toBe(id);
      expect(s.hasAsteroidBelt).toBe(true);
    });
  }
});

describe('every start has a belt', () => {
  it('Given seeds 1 to 50, When a new game starts on each, Then every start system has an asteroid belt', () => {
    const without: string[] = [];
    for (let seed = 1; seed <= 50; seed++) {
      const s = startOf(seed);
      if (!s.hasAsteroidBelt) without.push(`${seed}:${s.name}`);
    }
    expect(without).toEqual([]);
  });

  const NO_BELT_TODAY: ReadonlyArray<[number, string]> = [
    [7919, 'Cold Retainer'],
    [39595, 'SGR 85-5'],
    [87109, 'Vil-va'],
    [118785, 'JT 18-9'],
    [126704, 'The Modest Crossing'],
    [150461, 'Nightmoor'],
  ];

  for (const [seed, todays] of NO_BELT_TODAY) {
    it(`Given seed ${seed} (today's start ${todays} has no belt), When a new game starts, Then the start has a belt and is one of the 24 candidates`, () => {
      const c = candidates24(seed);
      // Precondition (lock): today's start is a candidate without a belt, and a belted one exists.
      expect(c.some((s) => s.name === todays && !s.hasAsteroidBelt)).toBe(true);
      expect(c.some((s) => s.hasAsteroidBelt)).toBe(true);
      const s = startOf(seed);
      expect(s.hasAsteroidBelt).toBe(true);
      expect(c.map((x) => x.id)).toContain(s.id);
    });
  }
});
