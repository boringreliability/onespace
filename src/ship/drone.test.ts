/** v5 sub-plan 4 — what a mine drone does with time: the pure rule (M3, M4, M8; D2, D4, D7). */
import { describe, expect, it } from 'vitest';

import { beltFor, fieldRocks, fieldSpec, type AsteroidSpec, type Resource } from '@/gen/belt';
import { startSystem } from '@/game/testing/beltFixture';
import { DRONE_STORE_KG, advance, droneRate, droneStatus, freeDroneId, isDroneId, type DroneRecord } from './drone';

const rock = (n: number, x: number, kg: Partial<Record<Resource, number>>): AsteroidSpec => ({
  id: `ast:s:0:${n}`,
  offsetKm: [x, 0, 0],
  radiusKm: 1,
  seed: n,
  composition: { ice: 0, metal: 0, silicate: 0, rare: 0, ...kg },
});
const drone = (over: Partial<DroneRecord> = {}): DroneRecord => ({
  id: 'drone:1',
  system: { id: 's', seed: 1, name: 'S' },
  field: 0,
  rock: 0,
  resource: 'metal',
  storeKg: 0,
  ...over,
});
/** The rocks' books: what is gone from each. */
function books() {
  const gone = new Map<string, number>();
  return {
    gone,
    depleted: (id: string, _r: Resource) => gone.get(id) ?? 0,
    take: (id: string, _r: Resource, kg: number) => void gone.set(id, (gone.get(id) ?? 0) + kg),
    total: () => [...gone.values()].reduce((a, b) => a + b, 0),
  };
}

describe('fieldRocks', () => {
  it('Given a real field, Then its rocks are the generated ones, from the id and the seed alone', () => {
    const sys = startSystem();
    for (const k of [0, 17, 511]) {
      expect(fieldRocks(sys.id, sys.seed, k)).toEqual(fieldSpec(beltFor(sys)!, sys.seed, k).asteroids);
    }
  });
});

describe('advance', () => {
  it('Given a rich rock, When 60 s pass, Then 600 kg moved from the rock to the store', () => {
    const d = drone();
    const b = books();
    expect(advance(d, [rock(0, 0, { metal: 5_000 })], b, 60)).toBe('mining');
    expect(d.storeKg).toBeCloseTo(600, 6);
    expect(b.gone.get('ast:s:0:0')).toBeCloseTo(600, 6);
  });

  it('Given rare, Then it goes ten times slower', () => {
    expect(droneRate('rare') * 10).toBe(droneRate('ice'));
    const d = drone({ resource: 'rare' });
    advance(d, [rock(0, 0, { rare: 500 })], books(), 60);
    expect(d.storeKg).toBeCloseTo(60, 6);
  });

  it('Given one hour of play at ×1 and at ×100, Then the yield is the same, rock for rock', () => {
    const sys = startSystem();
    const rocks = fieldRocks(sys.id, sys.seed, 3);
    const run = (dt: number, steps: number) => {
      const d = drone({ resource: 'rare', rock: 0 });
      const b = books();
      for (let i = 0; i < steps; i++) advance(d, rocks, b, dt);
      return { d, b };
    };
    const slow = run(1 / 60, 3_600 * 60);
    const fast = run(100 / 60, 36 * 60);
    expect(slow.d.rock).toBe(fast.d.rock);
    expect(slow.d.storeKg).toBeCloseTo(fast.d.storeKg, 3);
    expect(slow.d.storeKg).toBeGreaterThan(1_000);
    for (const [id, kg] of slow.b.gone) expect(fast.b.gone.get(id), id).toBeCloseTo(kg, 3);
  });

  it('Given its rock runs out, Then it goes to the nearest rock that has the resource, not the next in the list', () => {
    const rocks = [rock(0, 0, { metal: 100 }), rock(1, 50, { metal: 900 }), rock(2, 5, { ice: 900 }), rock(3, -10, { metal: 900 })];
    const d = drone();
    expect(advance(d, rocks, books(), 30)).toBe('mining');
    expect(d.rock).toBe(3);
    expect(d.storeKg).toBeCloseTo(300, 6);
  });

  it('Given the store is full, Then it stops, and nothing more leaves the rock', () => {
    const d = drone({ storeKg: DRONE_STORE_KG - 50 });
    const b = books();
    expect(advance(d, [rock(0, 0, { metal: 60_000 })], b, 1_000)).toBe('full');
    expect(d.storeKg).toBe(DRONE_STORE_KG);
    expect(b.total()).toBeCloseTo(50, 6);
  });

  it('Given a whole real field, Then it takes all of the resource but dust, and says the field is empty', () => {
    const sys = startSystem();
    const rocks = fieldRocks(sys.id, sys.seed, 3);
    const all = rocks.reduce((s, r) => s + r.composition.rare, 0);
    const d = drone({ resource: 'rare' });
    const b = books();
    let kept = 0;
    let state = 'mining';
    for (let i = 0; i < 400 && state !== 'empty'; i++) {
      state = advance(d, rocks, b, 100);
      kept += d.storeKg;
      d.storeKg = 0;
    }
    expect(state).toBe('empty');
    expect(kept).toBeGreaterThan(all - 0.5 * rocks.length);
    expect(kept).toBeLessThanOrEqual(all + 1e-6);
    expect(b.total()).toBeCloseTo(kept, 5);
  });

  it('Given no time, a negative time or NaN, Then nothing moves', () => {
    for (const dt of [0, -5, Number.NaN]) {
      const d = drone();
      const b = books();
      expect(advance(d, [rock(0, 0, { metal: 900 })], b, dt)).toBe('mining');
      expect(d.storeKg + b.total()).toBe(0);
    }
  });

  it('Given a rock number that is not in the field (a damaged save), Then it finds one that is', () => {
    const d = drone({ rock: 99 });
    expect(advance(d, [rock(0, 0, { metal: 900 })], books(), 10)).toBe('mining');
    expect(d.rock).toBe(0);
  });
});

describe('droneStatus', () => {
  it('Given the player empties its rock while another has some, Then it still mines', () => {
    const rocks = [rock(0, 0, { metal: 100 }), rock(1, 50, { metal: 900 })];
    const b = books();
    b.gone.set('ast:s:0:0', 100);
    expect(droneStatus(drone(), rocks, b)).toBe('mining');
    b.gone.set('ast:s:0:1', 900);
    expect(droneStatus(drone(), rocks, b)).toBe('empty');
    expect(droneStatus(drone({ storeKg: DRONE_STORE_KG }), rocks, b)).toBe('full');
  });
});

describe('ids', () => {
  it('Given drones 1 and 3, Then the next is 2; the numbers are 1 to 4', () => {
    expect(freeDroneId([])).toBe('drone:1');
    expect(freeDroneId(['drone:1', 'drone:3'])).toBe('drone:2');
    expect(freeDroneId(['drone:1', 'drone:2', 'drone:3', 'drone:4'])).toBeNull();
  });
  it('Only drone:1 to drone:4 are ids', () => {
    expect(['drone:1', 'drone:4'].every(isDroneId)).toBe(true);
    expect(['drone:0', 'drone:5', 'drone:', 'drone:1x', 'wreck:s:0', '__proto__', null].some((x) => isDroneId(x))).toBe(false);
  });
});
