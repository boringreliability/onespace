/**
 * v5 sub-plan 1, Task 6 (phase A) — Review Focus 12: a seed where none of the
 * 24 candidates has a belt. The start has one anyway, and nothing throws.
 *
 * `pickStartSystem`: if none of the 24 has a belt, the rest of the 96 are
 * tried in batches of 24 (the best belted one of the first batch that has
 * one); then the same search with double the radius, at most three times;
 * the last resort is today's pick.
 *
 * No real seed has 24 beltless candidates (about 45 % of candidates have a
 * belt; 0.55^24 ≈ 6·10⁻⁷), so the case is made: `generateSystem` is wrapped
 * (vi.mock of '@/gen/system') to report `hasAsteroidBelt: false` for chosen
 * system ids, on seed 7919 (today's start: Cold Retainer, no belt; 12 of its
 * 24 candidates have one). Everything else is the real code.
 *
 * Not tested here (reported to the owner): what "double the radius" can
 * find. `sampleSystemsNear(…, radius, 96)` returns the 96 NEAREST systems in
 * the radius, so a larger radius with the same cap returns the same 96
 * wherever 96 systems lie within 260 ly — the doubled search finds nothing
 * new unless its cap grows too. The test for "all 96 beltless" therefore
 * only requires that a system is returned and nothing throws.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { generateGalaxy, sampleSystemsNear } from '@/gen/galaxy';
import type { Vec3 } from '@/gen/types';
import { Rng, hashSeed } from '@/math/rng';
import { Universe } from './Universe';
import { nodeCtx } from './testing/beltFixture';

const ctl = vi.hoisted(() => ({
  noBelt: (_id: string): boolean => false,
  calls: 0,
}));

vi.mock('@/gen/system', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/gen/system')>();
  return {
    ...real,
    generateSystem: (...args: Parameters<typeof real.generateSystem>) => {
      ctl.calls++;
      const s = real.generateSystem(...args);
      return ctl.noBelt(s.id) ? { ...s, hasAsteroidBelt: false } : s;
    },
  };
});

const SEED = 7919;
/** Today's start for seed 7919, chosen without regard to belts. */
const COLD_RETAINER_ID = 'gx-63z-646.0.-2052.12';

/** The 96 stubs `pickStartSystem` samples, nearest first. */
function stubs96(seed: number) {
  const galaxy = generateGalaxy(seed);
  const rng = new Rng(hashSeed(seed, 'start'));
  const r = galaxy.radiusLy * 0.34;
  const theta = rng.range(0, Math.PI * 2);
  const probe: Vec3 = [r * Math.cos(theta), rng.gaussian(0, 30), r * Math.sin(theta)];
  return { galaxy, stubs: sampleSystemsNear(galaxy, probe, 260, 96) };
}

async function realBelted(ids: readonly string[]): Promise<string[]> {
  const real = await vi.importActual<typeof import('@/gen/system')>('@/gen/system');
  const { galaxy, stubs } = stubs96(SEED);
  return stubs.filter((s) => ids.includes(s.id) && real.generateSystem(galaxy, s).hasAsteroidBelt).map((s) => s.id);
}

function startOf(seed: number) {
  const u = new Universe({ seed });
  u.init(nodeCtx());
  return u.system;
}

beforeEach(() => {
  ctl.noBelt = () => false;
  ctl.calls = 0;
});

const IDS = stubs96(SEED).stubs.map((s) => s.id);

describe('Review Focus 12 — none of the 24 has a belt', () => {
  it('Given the sample (lock), Then seed 7919 has 96 candidates', () => {
    expect(IDS).toHaveLength(96);
  });

  it('Given none of the first 24 candidates has a belt, When a new game starts, Then the start has a belt and comes from the second batch (candidates 25–48)', async () => {
    const first = new Set(IDS.slice(0, 24));
    const second = IDS.slice(24, 48);
    expect((await realBelted(second)).length).toBeGreaterThan(0); // precondition
    ctl.noBelt = (id) => first.has(id);
    const s = startOf(SEED);
    expect(s.hasAsteroidBelt).toBe(true);
    expect(second).toContain(s.id);
  });

  it('Given none of the first 48 has a belt, When a new game starts, Then the start has a belt and comes from the third batch (candidates 49–72)', async () => {
    const first = new Set(IDS.slice(0, 48));
    const third = IDS.slice(48, 72);
    expect((await realBelted(third)).length).toBeGreaterThan(0); // precondition
    ctl.noBelt = (id) => first.has(id);
    const s = startOf(SEED);
    expect(s.hasAsteroidBelt).toBe(true);
    expect(third).toContain(s.id);
  });

  it('Given none of the 96 has a belt, When a new game starts, Then nothing throws and the game has a start system', () => {
    const all = new Set(IDS);
    ctl.noBelt = (id) => all.has(id);
    let s: ReturnType<typeof startOf> | null = null;
    expect(() => {
      s = startOf(SEED);
    }).not.toThrow();
    expect(s).not.toBeNull();
  });

  it("Given no system anywhere has a belt, When a new game starts, Then nothing throws and the last resort is today's pick (Cold Retainer) — lock", () => {
    ctl.noBelt = () => true;
    const s = startOf(SEED);
    expect(s.id).toBe(COLD_RETAINER_ID);
    expect(s.name).toBe('Cold Retainer');
  });

  it('Given no system anywhere has a belt, When a new game starts, Then the search is bounded: at most the 96 and three wider searches of 96 are generated (plus one)', () => {
    ctl.noBelt = () => true;
    startOf(SEED);
    expect(ctl.calls).toBeGreaterThan(0);
    expect(ctl.calls).toBeLessThanOrEqual(96 + 3 * 96 + 1);
  });
});
