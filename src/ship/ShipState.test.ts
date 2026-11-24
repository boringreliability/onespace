/**
 * v5 sub-plan 1, Task 2 (phase A) — ShipState: what is installed, and the
 * numbers that follow from it (DESIGN-1 §5.2 "Én sandhed").
 *
 * Assumed surface (src/ship/ShipState.ts):
 *
 *   class ShipState {
 *     constructor(onChange?: (s: ShipStats) => void)
 *     get installed(): Installed
 *     get inheritedDrive(): boolean
 *     get stats(): ShipStats                // shipStats(installed, inheritedDrive)
 *     install(thing: ThingId): void          // +1 of that thing; onChange once
 *     restore(s: { installed: Partial<Record<ThingId, number>>; inheritedDrive: boolean }): void
 *       // whitelist: only the five ids; non-integers and negatives → 0; onChange once
 *   }
 *
 * Choices this file pins (phase A, for the owner's approval):
 *  - `restore` is one change: onChange is called once, with the new stats.
 *  - `restore` sets the WHOLE record: an id the save leaves out is 0.
 *  - `inheritedDrive` counts only when it is exactly `true` (whitelist).
 *  - An unknown id given to `install` at runtime changes nothing and calls
 *    nothing (throwing is also accepted).
 *  - Writing to the object `installed` returns does not change the ship.
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';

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

interface ShipStateLike {
  readonly installed: Installed;
  readonly inheritedDrive: boolean;
  readonly stats: ShipStats;
  install(thing: ThingId): void;
  restore(s: { installed: Partial<Record<ThingId, number>>; inheritedDrive: boolean }): void;
}

interface ShipStateModule {
  ShipState?: new (onChange?: (s: ShipStats) => void) => ShipStateLike;
}
interface ShipStatsModule {
  THING_IDS?: readonly ThingId[];
  NOTHING_INSTALLED?: Installed;
  DEFAULT_SHIP_STATS?: ShipStats;
  shipStats?: (installed: Installed, inheritedDrive: boolean) => ShipStats;
}

let stateMod: ShipStateModule = {};
let statsMod: ShipStatsModule = {};

beforeAll(async () => {
  const a = './ShipState';
  const b = './shipStats';
  stateMod = (await import(/* @vite-ignore */ a).catch(() => ({}))) as ShipStateModule;
  statsMod = (await import(/* @vite-ignore */ b).catch(() => ({}))) as ShipStatsModule;
});

function needState(): NonNullable<ShipStateModule['ShipState']> {
  if (stateMod.ShipState === undefined) throw new Error('src/ship/ShipState.ts does not export ShipState yet');
  return stateMod.ShipState;
}
function needStats<K extends keyof ShipStatsModule>(name: K): NonNullable<ShipStatsModule[K]> {
  const v = statsMod[name];
  if (v === undefined) throw new Error(`src/ship/shipStats.ts does not export ${String(name)} yet`);
  return v as NonNullable<ShipStatsModule[K]>;
}

const NONE: Installed = { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 };

function make() {
  const onChange = vi.fn<(s: ShipStats) => void>();
  const s = new (needState())(onChange);
  return { s, onChange };
}

describe('ShipState: a new ship', () => {
  it('Given a new ShipState, Then nothing is installed, there is no inherited drive, and stats is DEFAULT_SHIP_STATS', () => {
    const { s, onChange } = make();
    expect(s.installed).toEqual(NONE);
    expect(s.installed).toEqual(needStats('NOTHING_INSTALLED'));
    expect(s.inheritedDrive).toBe(false);
    expect(s.stats).toEqual(needStats('DEFAULT_SHIP_STATS'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Given a ShipState without onChange, When a thing is installed, Then nothing throws and stats follow', () => {
    const s = new (needState())();
    expect(() => s.install('cargo-bay')).not.toThrow();
    expect(s.stats.cargoCapacityKg).toBe(12_000);
  });
});

describe('ShipState: install', () => {
  it('Given a new ShipState, When cargo-bay is installed, Then installed counts 1, stats.cargoCapacityKg is 12 000, and onChange is called once with the new stats', () => {
    const { s, onChange } = make();
    s.install('cargo-bay');
    expect(s.installed).toEqual({ ...NONE, 'cargo-bay': 1 });
    expect(s.stats.cargoCapacityKg).toBe(12_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0]).toEqual(s.stats);
  });

  it('Given a new ShipState, When tank-section is installed twice, Then the tank is 30 000 and onChange was called twice, the last time with 30 000', () => {
    const { s, onChange } = make();
    s.install('tank-section');
    s.install('tank-section');
    expect(s.stats.tankBaseCapacityKg).toBe(30_000);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[0]![0].tankBaseCapacityKg).toBe(25_000);
    expect(onChange.mock.calls[1]![0].tankBaseCapacityKg).toBe(30_000);
  });

  it('Given a new ShipState, When each thing is installed once, Then stats equals shipStats of that record', () => {
    const { s } = make();
    for (const id of needStats('THING_IDS')) s.install(id);
    const all: Installed = { 'cargo-bay': 1, 'tank-section': 1, 'beam-emitter': 1, printer: 1, 'jump-drive': 1 };
    expect(s.installed).toEqual(all);
    expect(s.stats).toEqual(needStats('shipStats')(all, false));
  });

  it('Given a new ShipState, When an unknown id is installed at runtime, Then nothing changes and onChange is not called', () => {
    const { s, onChange } = make();
    try {
      s.install('warp-core' as ThingId);
    } catch {
      // refusing loudly is also fine
    }
    expect(s.installed).toEqual(NONE);
    expect(Object.keys(s.installed).sort()).toEqual([...needStats('THING_IDS')].sort());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Given a ShipState, When the object returned by installed is written to, Then the ship does not change', () => {
    const { s } = make();
    const got = s.installed as Record<ThingId, number>;
    try {
      got['cargo-bay'] = 9;
    } catch {
      // a frozen object is fine
    }
    expect(s.installed['cargo-bay']).toBe(0);
    expect(s.stats.cargoCapacityKg).toBe(8_000);
  });
});

describe('ShipState: restore', () => {
  it('Given a new ShipState, When restored with two tank-sections, one printer and an inherited drive, Then stats follow and onChange is called once with them', () => {
    const { s, onChange } = make();
    s.restore({ installed: { 'tank-section': 2, printer: 1 }, inheritedDrive: true });
    expect(s.installed).toEqual({ ...NONE, 'tank-section': 2, printer: 1 });
    expect(s.inheritedDrive).toBe(true);
    expect(s.stats.tankBaseCapacityKg).toBe(30_000);
    expect(s.stats.printers).toBe(2);
    expect(s.stats.hasJumpDrive).toBe(true);
    expect(s.stats.jumpRangeLy).toBe(140);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0]).toEqual(s.stats);
  });

  it('Given a ship with a cargo-bay, When restored with an empty record, Then every id is 0 again (restore sets the whole record)', () => {
    const { s } = make();
    s.install('cargo-bay');
    s.restore({ installed: {}, inheritedDrive: false });
    expect(s.installed).toEqual(NONE);
    expect(s.stats.cargoCapacityKg).toBe(8_000);
  });

  it('Given a record with an unknown key, 1.5, −1, NaN, Infinity and a string, When restored, Then only clean integers ≥ 0 of the five ids survive', () => {
    const { s } = make();
    const dirty = {
      'cargo-bay': 1.5,
      'tank-section': -1,
      'beam-emitter': Number.NaN,
      printer: 1,
      'jump-drive': Number.POSITIVE_INFINITY,
      'warp-core': 5,
    } as unknown as Partial<Record<ThingId, number>>;
    s.restore({ installed: dirty, inheritedDrive: false });
    expect(s.installed).toEqual({ ...NONE, printer: 1 });
    expect(Object.keys(s.installed).sort()).toEqual([...needStats('THING_IDS')].sort());
    expect(s.stats).toEqual(needStats('shipStats')({ ...NONE, printer: 1 }, false));

    s.restore({ installed: { 'cargo-bay': '2' } as unknown as Partial<Record<ThingId, number>>, inheritedDrive: false });
    expect(s.installed).toEqual(NONE);
  });

  it('Given a record parsed from JSON with a "__proto__" key, When restored, Then installed has only the five ids, all numbers, and no prototype is polluted', () => {
    const { s } = make();
    const parsed = JSON.parse('{"__proto__": {"polluted": true, "cargo-bay": 7}, "tank-section": 1}') as Partial<
      Record<ThingId, number>
    >;
    s.restore({ installed: parsed, inheritedDrive: false });
    const inst = s.installed;
    expect(inst).toEqual({ ...NONE, 'tank-section': 1 });
    expect(Object.keys(inst).sort()).toEqual([...needStats('THING_IDS')].sort());
    expect(Object.prototype.hasOwnProperty.call(inst, '__proto__')).toBe(false);
    for (const id of needStats('THING_IDS')) expect(typeof inst[id]).toBe('number');
    expect((inst as unknown as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(({} as Record<string, unknown>)['cargo-bay']).toBeUndefined();
    expect(s.stats.cargoCapacityKg).toBe(8_000);
    expect(s.stats.tankBaseCapacityKg).toBe(25_000);
  });

  it('Given inheritedDrive that is not exactly true (1, "true"), When restored, Then there is no inherited drive', () => {
    const { s } = make();
    for (const v of [1, 'true']) {
      s.restore({ installed: {}, inheritedDrive: v as unknown as boolean });
      expect(s.inheritedDrive).toBe(false);
      expect(s.stats.hasJumpDrive).toBe(false);
    }
  });
});
