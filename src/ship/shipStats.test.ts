/**
 * v5 sub-plan 1, Task 2 (phase A) — the ship owns its numbers (DESIGN-1 §5.2).
 *
 * Assumed surface (src/ship/shipStats.ts), from the plan's Task 2 interfaces:
 *
 *   THING_IDS = ['cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'] as const
 *   type ThingId = (typeof THING_IDS)[number]
 *   type Installed = Readonly<Record<ThingId, number>>
 *   NOTHING_INSTALLED: Installed                      // every id 0
 *   BASE_CARGO_CAPACITY_KG = 8_000, BASE_MINE_RATE_KG_S = 150,
 *   CARGO_BAY_KG = 4_000, TANK_SECTION_KG = 5_000, BEAM_EMITTER_KG_S = 75,
 *   INHERITED_JUMP_RANGE_LY = 140, JUMP_DRIVE_RANGE_LY (provisional; Task 6 measures)
 *   interface ShipStats { tankBaseCapacityKg; cargoCapacityKg; mineRateKgS; printers;
 *                         hasJumpDrive: boolean; jumpRangeLy }
 *   shipStats(installed: Installed, inheritedDrive: boolean): ShipStats
 *     // standard + the sum of what is installed; hasJumpDrive = inherited or built;
 *     // jumpRangeLy = 140 inherited, JUMP_DRIVE_RANGE_LY built, 0 neither.
 *   DEFAULT_SHIP_STATS = shipStats(NOTHING_INSTALLED, false)
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs, so a failure
 * says what is missing and `npm run typecheck` stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { MINE_RATE_KG_S } from '@/game/extraction';
import { CARGO_CAPACITY_KG } from './cargo';
import { PROBE_TANK_CAPACITY_KG } from './propellant';

type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type Installed = Readonly<Record<ThingId, number>>;

interface ShipStats {
  readonly tankBaseCapacityKg: number;
  readonly cargoCapacityKg: number;
  readonly mineRateKgS: number;
  readonly printers: number;
  readonly hasJumpDrive: boolean;
  readonly jumpRangeLy: number;
}

interface ShipStatsModule {
  THING_IDS?: readonly ThingId[];
  NOTHING_INSTALLED?: Installed;
  BASE_CARGO_CAPACITY_KG?: number;
  BASE_MINE_RATE_KG_S?: number;
  CARGO_BAY_KG?: number;
  TANK_SECTION_KG?: number;
  BEAM_EMITTER_KG_S?: number;
  INHERITED_JUMP_RANGE_LY?: number;
  JUMP_DRIVE_RANGE_LY?: number;
  shipStats?: (installed: Installed, inheritedDrive: boolean) => ShipStats;
  DEFAULT_SHIP_STATS?: ShipStats;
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

const NONE: Installed = { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 };
const with_ = (over: Partial<Record<ThingId, number>>): Installed => ({ ...NONE, ...over });

/** Today's ship, written out: the numbers every reader of the old constants sees. */
const TODAY: ShipStats = {
  tankBaseCapacityKg: 20_000,
  cargoCapacityKg: 8_000,
  mineRateKgS: 150,
  printers: 1,
  hasJumpDrive: false,
  jumpRangeLy: 0,
};

describe('shipStats: the ids and the constants', () => {
  it("Given the module, When THING_IDS is read, Then it is the five things in the plan's order", () => {
    expect(need('THING_IDS')).toEqual(['cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive']);
  });

  it('Given the module, When NOTHING_INSTALLED is read, Then it has exactly the five ids, each 0', () => {
    expect(need('NOTHING_INSTALLED')).toEqual(NONE);
    expect(Object.keys(need('NOTHING_INSTALLED')).sort()).toEqual([...need('THING_IDS')].sort());
  });

  it('Given the module, When the constants are read, Then they are the plan\'s numbers (spec §5.4)', () => {
    expect(need('BASE_CARGO_CAPACITY_KG')).toBe(8_000);
    expect(need('BASE_MINE_RATE_KG_S')).toBe(150);
    expect(need('CARGO_BAY_KG')).toBe(4_000);
    expect(need('TANK_SECTION_KG')).toBe(5_000);
    expect(need('BEAM_EMITTER_KG_S')).toBe(75);
    expect(need('INHERITED_JUMP_RANGE_LY')).toBe(140);
  });

  it('Given the module, When JUMP_DRIVE_RANGE_LY is read, Then it is a finite positive number of light years (its value is Task 6\'s)', () => {
    const ly = need('JUMP_DRIVE_RANGE_LY');
    expect(Number.isFinite(ly)).toBe(true);
    expect(ly).toBeGreaterThan(0);
  });

  it('Given the old constant names, When read, Then CARGO_CAPACITY_KG and MINE_RATE_KG_S still equal the new base constants', () => {
    expect(CARGO_CAPACITY_KG).toBe(need('BASE_CARGO_CAPACITY_KG'));
    expect(MINE_RATE_KG_S).toBe(need('BASE_MINE_RATE_KG_S'));
  });
});

describe('shipStats: the standard ship', () => {
  it('Given the module, When DEFAULT_SHIP_STATS is read, Then it is 20 000 / 8 000 / 150 / 1 / false / 0', () => {
    expect(need('DEFAULT_SHIP_STATS')).toEqual(TODAY);
  });

  it("Given the module, When DEFAULT_SHIP_STATS is read, Then it equals today's constants (tank, hold, rate)", () => {
    const d = need('DEFAULT_SHIP_STATS');
    expect(d.tankBaseCapacityKg).toBe(PROBE_TANK_CAPACITY_KG);
    expect(d.cargoCapacityKg).toBe(CARGO_CAPACITY_KG);
    expect(d.mineRateKgS).toBe(MINE_RATE_KG_S);
  });

  it('Given nothing installed and no inherited drive, When shipStats is called, Then it equals DEFAULT_SHIP_STATS', () => {
    expect(need('shipStats')(NONE, false)).toEqual(need('DEFAULT_SHIP_STATS'));
  });
});

describe('shipStats: one and two of each thing', () => {
  const cases: ReadonlyArray<{ thing: ThingId; n: number; field: keyof ShipStats; value: number }> = [
    { thing: 'cargo-bay', n: 1, field: 'cargoCapacityKg', value: 12_000 },
    { thing: 'cargo-bay', n: 2, field: 'cargoCapacityKg', value: 16_000 },
    { thing: 'tank-section', n: 1, field: 'tankBaseCapacityKg', value: 25_000 },
    { thing: 'tank-section', n: 2, field: 'tankBaseCapacityKg', value: 30_000 },
    { thing: 'beam-emitter', n: 1, field: 'mineRateKgS', value: 225 },
    { thing: 'beam-emitter', n: 2, field: 'mineRateKgS', value: 300 },
    { thing: 'printer', n: 1, field: 'printers', value: 2 },
  ];
  for (const c of cases) {
    it(`Given ${c.n} ${c.thing} installed, When shipStats is called, Then ${c.field} is ${c.value} and every other number is the standard ship's`, () => {
      const s = need('shipStats')(with_({ [c.thing]: c.n }), false);
      expect(s).toEqual({ ...TODAY, [c.field]: c.value });
    });
  }

  it('Given one jump-drive built and no inherited drive, When shipStats is called, Then hasJumpDrive is true and jumpRangeLy is JUMP_DRIVE_RANGE_LY', () => {
    const s = need('shipStats')(with_({ 'jump-drive': 1 }), false);
    expect(s.hasJumpDrive).toBe(true);
    expect(s.jumpRangeLy).toBe(need('JUMP_DRIVE_RANGE_LY'));
    expect({ ...s, hasJumpDrive: false, jumpRangeLy: 0 }).toEqual(TODAY);
  });

  it('Given nothing built but an inherited drive, When shipStats is called, Then hasJumpDrive is true and jumpRangeLy is 140', () => {
    const s = need('shipStats')(NONE, true);
    expect(s.hasJumpDrive).toBe(true);
    expect(s.jumpRangeLy).toBe(140);
    expect(s.jumpRangeLy).toBe(need('INHERITED_JUMP_RANGE_LY'));
  });

  it('Given one of cargo-bay, tank-section and beam-emitter and two printers, When shipStats is called, Then each number is the standard plus its own sum', () => {
    const s = need('shipStats')(with_({ 'cargo-bay': 1, 'tank-section': 1, 'beam-emitter': 1, printer: 2 }), false);
    expect(s).toEqual({ ...TODAY, cargoCapacityKg: 12_000, tankBaseCapacityKg: 25_000, mineRateKgS: 225, printers: 3 });
  });

  it('Given an Installed record, When shipStats is called, Then the record is not changed', () => {
    const inst = with_({ 'cargo-bay': 2 });
    const copy = { ...inst };
    need('shipStats')(inst, true);
    expect(inst).toEqual(copy);
  });
});
