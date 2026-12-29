/**
 * v5 sub-plan 2 — wrecks and outposts as a function of the seed (S1, S3, S7;
 * B2's start field and B8: nobody can be stuck).
 */
import { describe, expect, it } from 'vitest';

import { Universe } from '@/game/Universe';
import { nodeCtx } from '@/game/testing/beltFixture';
import { FIELD_RADIUS_KM, beltFor, fieldOrbits, fieldSpec, nearestFieldIndex } from './belt';
import { generateGalaxy, sampleSystemsNear } from './galaxy';
import { PAD_KM, START_WRECK_PARTS, hostsOutpost, roughness, sitesFor, type OutpostSpec, type SystemSites } from './sites';
import { generateSystem } from './system';
import type { PlanetSpec, StarSystemSpec } from './types';

const bodies = (s: StarSystemSpec): PlanetSpec[] => s.planets.flatMap((p) => [p, ...p.moons]);

const STARTS = Array.from({ length: 100 }, (_, i) => {
  const u = new Universe({ seed: i + 1 });
  u.init(nodeCtx());
  const start = u.startPlace()!;
  return { seed: i + 1, u, start, sys: u.system, sites: sitesFor(u.system, start) };
});

describe('100 start systems (B8)', () => {
  it('Given a new game, Then there is exactly one wreck, and it points to the one outpost', () => {
    for (const { seed, sites } of STARTS) {
      expect(sites.wrecks.length, `seed ${seed}`).toBe(1);
      expect(sites.outposts.length, `seed ${seed}`).toBe(1);
      expect(sites.wrecks[0]!.outpostId).toBe(sites.outposts[0]!.id);
      expect(sites.wrecks[0]!.parts).toEqual(START_WRECK_PARTS);
    }
  });

  it('Given the ship where a new game wakes, Then the wreck lies in the field nearest to it', () => {
    for (const { seed, u, sys, sites } of STARTS) {
      const k = nearestFieldIndex(fieldOrbits(beltFor(sys)!, sys.seed), u.flight.worldPosition, 0);
      expect(sites.wrecks[0]!.field, `seed ${seed}`).toBe(k);
    }
  });

  it('Then the outpost stands on a solid, airless world, never the one the game wakes at when there is another', () => {
    for (const { seed, start, sys, sites } of STARTS) {
      const o = sites.outposts[0]!;
      const p = bodies(sys).find((b) => b.id === o.bodyId)!;
      expect(hostsOutpost(p), `seed ${seed}`).toBe(true);
      expect(p.name).toBe(o.bodyName);
      if (bodies(sys).filter(hostsOutpost).length > 1) expect(o.bodyId, `seed ${seed}`).not.toBe(start.bodyId);
      // The chart draws planets only: a moon is taken only where no other planet will do.
      if (sys.planets.some((x) => hostsOutpost(x) && x.id !== start.bodyId)) expect(p.isMoon, `seed ${seed}`).toBe(false);
    }
  });

  it('Then the ground at the structure and the pad is level enough to stand on (slope under 0.35)', () => {
    for (const { seed, sys, sites } of STARTS) {
      const o = sites.outposts[0]!;
      const p = bodies(sys).find((b) => b.id === o.bodyId)!;
      expect(roughness(p, o.dir, 0.08), `seed ${seed} structure`).toBeLessThan(0.35);
      expect(roughness(p, o.padDir, 0.05), `seed ${seed} pad`).toBeLessThan(0.35);
      expect(gapKm(o, p)).toBeCloseTo(PAD_KM, 3);
    }
  });

  it('Then the wreck is inside its field and clear of every rock', () => {
    for (const { seed, sys, sites } of STARTS) {
      const w = sites.wrecks[0]!;
      expect(Math.hypot(...w.offsetKm)).toBeLessThan(FIELD_RADIUS_KM);
      for (const a of fieldSpec(beltFor(sys)!, sys.seed, w.field).asteroids) {
        const d = Math.hypot(a.offsetKm[0] - w.offsetKm[0], a.offsetKm[1] - w.offsetKm[1], a.offsetKm[2] - w.offsetKm[2]);
        expect(d - a.radiusKm, `seed ${seed} ${a.id}`).toBeGreaterThan(1);
      }
    }
  });

  it('Given the same system again, Then the same sites', () => {
    const { sys, start, sites } = STARTS[0]!;
    expect(sitesFor(sys, start)).toEqual(sites);
  });
});

describe('other systems (S7)', () => {
  const galaxy = generateGalaxy(1);
  const near = sampleSystemsNear(galaxy, [galaxy.radiusLy * 0.34, 0, 0], 260, 96).map((x) => generateSystem(galaxy, x));
  const all = near.map((sys) => ({ sys, sites: sitesFor(sys, null) }));
  const count = (s: SystemSites): number => s.wrecks.length;

  it('Given no belt, Then nothing', () => {
    const bare = all.filter((x) => !x.sys.hasAsteroidBelt);
    expect(bare.length).toBeGreaterThan(5);
    for (const x of bare) expect(count(x.sites) + x.sites.outposts.length).toBe(0);
  });

  it('Given belts, Then none, one or two wrecks, more where the system is more civilised', () => {
    const belted = all.filter((x) => x.sys.hasAsteroidBelt).sort((a, b) => a.sys.civilisation - b.sys.civilisation);
    const half = Math.floor(belted.length / 2);
    const mean = (l: typeof belted): number => l.reduce((n, x) => n + count(x.sites), 0) / l.length;
    for (const x of belted) expect(count(x.sites)).toBeLessThanOrEqual(2);
    expect(mean(belted.slice(half))).toBeGreaterThan(mean(belted.slice(0, half)));
  });

  it('Then every line of a story fits the scan panel, which cuts and does not wrap', () => {
    const lines = new Set(all.flatMap(({ sites }) => [...sites.wrecks, ...sites.outposts].flatMap((x) => x.story)));
    expect(lines.size).toBe(12);
    for (const l of lines) expect(l.length, l).toBeLessThanOrEqual(46);
  });

  it('Then every outpost has a wreck that points to it, each on its own world', () => {
    for (const { sites } of all) {
      for (const o of sites.outposts) expect(sites.wrecks.some((w) => w.outpostId === o.id)).toBe(true);
      expect(new Set(sites.outposts.map((o) => o.bodyId)).size).toBe(sites.outposts.length);
    }
  });
});

function gapKm(o: OutpostSpec, p: PlanetSpec): number {
  return Math.hypot(o.dir[0] - o.padDir[0], o.dir[1] - o.padDir[1], o.dir[2] - o.padDir[2]) * p.radius;
}
