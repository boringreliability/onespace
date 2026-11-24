/**
 * v5 sub-plan 1, Task 2 (phase A) — the inputs the brief is silent on.
 *
 * Four rules, chosen so that a bad number can never reach the ship:
 *
 *   1. An inherited drive AND a built one: the range is the larger, 140 ly.
 *   2. Propellant.setBaseCapacity with a number that is not finite and > 0:
 *      ignored, the tank is exactly as it was.
 *   3. Cargo.setCapacity with a number that is not finite and > 0: ignored.
 *   4. accrue with a rate that is not finite and >= 0: nothing accrues.
 *
 * New members are reached through local types and runtime checks, so the
 * failure says what is missing and `npm run typecheck` stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { accrue, startExtraction, type Extraction } from '@/game/extraction';
import { CARGO_CAPACITY_KG, Cargo } from './cargo';
import { Propellant } from './propellant';

type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type Installed = Readonly<Record<ThingId, number>>;

interface ShipStatsModule {
  INHERITED_JUMP_RANGE_LY?: number;
  JUMP_DRIVE_RANGE_LY?: number;
  shipStats?: (installed: Installed, inheritedDrive: boolean) => { hasJumpDrive: boolean; jumpRangeLy: number };
}

let mod: ShipStatsModule = {};

beforeAll(async () => {
  const path = './shipStats';
  mod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as ShipStatsModule;
});

function need<K extends keyof ShipStatsModule>(name: K): NonNullable<ShipStatsModule[K]> {
  const v = mod[name];
  if (v === undefined) throw new Error(`src/ship/shipStats.ts does not export ${String(name)} yet`);
  return v as NonNullable<ShipStatsModule[K]>;
}

function tank(p: Propellant): Propellant & { setBaseCapacity(kg: number): void } {
  if (typeof (p as unknown as { setBaseCapacity?: unknown }).setBaseCapacity !== 'function') {
    throw new Error('Propellant has no setBaseCapacity yet');
  }
  return p as Propellant & { setBaseCapacity(kg: number): void };
}

function hold(c: Cargo): Cargo & { setCapacity(kg: number): void } {
  if (typeof (c as unknown as { setCapacity?: unknown }).setCapacity !== 'function') {
    throw new Error('Cargo has no setCapacity yet');
  }
  return c as Cargo & { setCapacity(kg: number): void };
}

const BAD_SIZES: ReadonlyArray<[string, number]> = [
  ['NaN', Number.NaN],
  ['-1', -1],
  ['0', 0],
  ['Infinity', Number.POSITIVE_INFINITY],
];

describe('shipStats: an inherited drive and a built one', () => {
  it('Given an inherited drive and one jump-drive built, When shipStats is called, Then the ship has a drive and its range is the inherited 140 ly', () => {
    const s = need('shipStats')(
      { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 1 },
      true,
    );
    expect(s.hasJumpDrive).toBe(true);
    expect(s.jumpRangeLy).toBe(140);
    expect(s.jumpRangeLy).toBe(need('INHERITED_JUMP_RANGE_LY'));
    expect(s.jumpRangeLy).toBeGreaterThanOrEqual(need('JUMP_DRIVE_RANGE_LY'));
  });
});

describe('Propellant.setBaseCapacity: a size that is not a size', () => {
  for (const [name, bad] of BAD_SIZES) {
    it(`Given a 20 000 kg tank holding 10 000 kg with loss 0.1, When setBaseCapacity(${name}), Then the tank is exactly as it was`, () => {
      const p = new Propellant(20_000, 0.5);
      p.capacityLossFrac = 0.1;
      tank(p).setBaseCapacity(bad);
      expect(p.baseCapacityKg).toBe(20_000);
      expect(p.capacityKg).toBeCloseTo(18_000, 9);
      expect(p.massKg).toBe(10_000);
      expect(p.capacityLossFrac).toBe(0.1);
    });
  }
});

describe('Cargo.setCapacity: a size that is not a size', () => {
  for (const [name, bad] of BAD_SIZES) {
    it(`Given an 8 000 kg hold with 3 000 kg of metal, When setCapacity(${name}), Then the hold is exactly as it was`, () => {
      const c = new Cargo(CARGO_CAPACITY_KG);
      c.restore({ metal: 3_000 });
      hold(c).setCapacity(bad);
      expect(c.capacityKg).toBe(8_000);
      expect(c.freeKg).toBe(5_000);
      expect(c.kg('metal')).toBe(3_000);
    });
  }
});

describe('accrue: a rate that is not a rate', () => {
  const accrueAt = accrue as (e: Extraction, simSeconds: number, rateKgS?: number) => void;

  for (const [name, bad] of [
    ['NaN', Number.NaN],
    ['-1', -1],
    ['Infinity', Number.POSITIVE_INFINITY],
  ] as ReadonlyArray<[string, number]>) {
    it(`Given a fresh extraction, When accrue(e, 2, ${name}), Then nothing accrues`, () => {
      const e = startExtraction('ast-1', 'ice');
      accrueAt(e, 2, bad);
      expect(e.carryKg).toBe(0);
    });
  }
});
