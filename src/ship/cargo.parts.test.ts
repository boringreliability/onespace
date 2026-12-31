/**
 * v5 sub-plan 1, Task 3 (phase A) — parts lie in the hold and weigh what they
 * cost (DESIGN-1 §5.4): FRAME 400, CIRCUIT 320, COIL 340 kg. They count in
 * `totalKg` / `freeKg`, and they follow the hold through jettison-all, the
 * beacon and cannibalization (Review Focus 3): the 1 000 kg line and `kgOut`
 * count them, and nothing goes negative.
 *
 * Assumed surface (src/ship/cargo.ts):
 *
 *   Cargo.parts(p: PartId): number
 *   Cargo.partsSnapshot(): Readonly<Record<PartId, number>>
 *   Cargo.totalKg / freeKg              — count the parts' weight too
 *   Cargo.restore(record, parts?: Partial<Record<PartId, number>>)
 *     // whole parts first, in PART_IDS order (frame, circuit, coil), as many
 *     // as there is room for; then the raw resources as today. Negative, NaN,
 *     // half and unknown parts → 0.
 *   CargoAction / CargoResult           — unchanged
 *
 * The new members are reached through a local type and a runtime check, so the
 * failure says what is missing and `npm run typecheck` stays clean. Parts get
 * into a hold through `restore(record, parts)`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import { CARGO_CAPACITY_KG, Cargo, applyCargoAction, partsKg, stowParts, type CargoAction, type CargoResult, type Resource } from './cargo';
import { payBeacon } from './emergency';
import { Propellant } from './propellant';

type PartId = 'frame' | 'circuit' | 'coil' | 'core' | 'drone';

interface WithParts {
  parts(p: PartId): number;
  partsSnapshot(): Readonly<Record<PartId, number>>;
  restore(record: Partial<Record<Resource, number>>, parts?: Partial<Record<PartId, number>>): void;
}

function withParts(c: Cargo): Cargo & WithParts {
  const w = c as unknown as Partial<WithParts>;
  if (typeof w.parts !== 'function') throw new Error('Cargo has no parts() yet');
  if (typeof w.partsSnapshot !== 'function') throw new Error('Cargo has no partsSnapshot() yet');
  return c as Cargo & WithParts;
}

/** A hold with the given raw contents and parts, put in through restore. */
function loaded(
  raw: Partial<Record<Resource, number>>,
  parts: Partial<Record<PartId, number>>,
  cap = CARGO_CAPACITY_KG,
): Cargo & WithParts {
  const c = withParts(new Cargo(cap));
  c.restore(raw, parts);
  return c;
}

const NO_PARTS = { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 };

type Seen = { action: CargoAction; result: CargoResult };
let seen: Seen[] = [];
let off: () => void;

beforeEach(() => {
  seen = [];
  off = bus.on('cargo:action', (e: Seen) => seen.push(e));
});
afterEach(() => off());

describe('Cargo: parts', () => {
  it('Given a new hold, When parts are read, Then every part is 0 and partsSnapshot has exactly frame, circuit, coil', () => {
    const c = withParts(new Cargo(CARGO_CAPACITY_KG));
    expect(c.parts('frame')).toBe(0);
    expect(c.parts('circuit')).toBe(0);
    expect(c.parts('coil')).toBe(0);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
  });

  it('Given 2 FRAME, 1 CIRCUIT and 3 COIL restored, When parts and partsSnapshot are read, Then they are 2, 1, 3', () => {
    const c = loaded({}, { frame: 2, circuit: 1, coil: 3 });
    expect(c.parts('frame')).toBe(2);
    expect(c.parts('circuit')).toBe(1);
    expect(c.parts('coil')).toBe(3);
    expect(c.partsSnapshot()).toEqual({ frame: 2, circuit: 1, coil: 3, core: 0, drone: 0 });
  });

  it('Given 1 000 kg ice and 2 FRAME, When totalKg and freeKg are read, Then 1 800 and 6 200, and kg(ice) is still 1 000', () => {
    const c = loaded({ ice: 1_000 }, { frame: 2 });
    expect(c.totalKg).toBe(1_800);
    expect(c.freeKg).toBe(6_200);
    expect(c.kg('ice')).toBe(1_000);
    expect(c.snapshot()).toEqual({ ice: 1_000, metal: 0, silicate: 0, rare: 0 });
  });

  it('Given 1 FRAME, 1 CIRCUIT and 1 COIL, When totalKg is read, Then 400 + 320 + 340 = 1 060', () => {
    const c = loaded({}, { frame: 1, circuit: 1, coil: 1 });
    expect(c.totalKg).toBe(1_060);
    expect(c.freeKg).toBe(6_940);
  });

  it('Given 7 600 kg ice and 1 FRAME in an 8 000 kg hold, When freeKg is read, Then it is 0', () => {
    const c = loaded({ ice: 7_600 }, { frame: 1 });
    expect(c.totalKg).toBe(8_000);
    expect(c.freeKg).toBe(0);
  });

  it('Given 7 600 kg ice and 1 FRAME in an 8 000 kg hold, When a mine action is applied, Then it is refused hold-full and nothing is added', () => {
    const c = loaded({ ice: 7_600 }, { frame: 1 });
    const r = applyCargoAction(c, null, { kind: 'mine', asteroidId: 'a', resource: 'metal', kg: 250 });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('hold-full');
    expect(r.kgIn).toBe(0);
    expect(c.kg('ice')).toBe(7_600);
    expect(c.kg('metal')).toBe(0);
    expect(c.parts('frame')).toBe(1);
  });

  it('Given 7 000 kg ice and 2 FRAME, When 250 kg is mined, Then only the 200 kg of room lands', () => {
    const c = loaded({ ice: 7_000 }, { frame: 2 });
    const r = applyCargoAction(c, null, { kind: 'mine', asteroidId: 'a', resource: 'metal', kg: 250 });
    expect(r.kgIn).toBe(200);
    expect(c.totalKg).toBe(8_000);
  });
});

describe('Cargo.restore with parts', () => {
  it('Given an 8 000 kg hold, When 10 FRAME, 10 CIRCUIT, 10 COIL and 500 kg ice are restored, Then all frames (4 000), all circuits (3 200), 2 coils (680) and 120 kg ice — whole parts first, in PART_IDS order', () => {
    const c = loaded({ ice: 500 }, { frame: 10, circuit: 10, coil: 10 });
    expect(c.partsSnapshot()).toEqual({ frame: 10, circuit: 10, coil: 2, core: 0, drone: 0 });
    expect(c.kg('ice')).toBe(120);
    expect(c.totalKg).toBe(8_000);
  });

  it('Given an 8 000 kg hold, When 25 FRAME and 1 CIRCUIT are restored, Then 20 frames fit and the circuit does not', () => {
    const c = loaded({}, { frame: 25, circuit: 1 });
    expect(c.partsSnapshot()).toEqual({ frame: 20, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(c.totalKg).toBe(8_000);
  });

  it('Given an 8 000 kg hold, When 5 FRAME and 7 000 kg ice are restored, Then the parts are whole and the ice is clipped to the 6 000 kg left', () => {
    const c = loaded({ ice: 7_000 }, { frame: 5 });
    expect(c.parts('frame')).toBe(5);
    expect(c.kg('ice')).toBe(6_000);
    expect(c.totalKg).toBe(8_000);
  });

  it('Given an 8 000 kg hold, When 2 FRAME and raw over capacity are restored, Then the raw resources are clipped in the order ice, rare, metal, silicate as today', () => {
    const c = loaded({ ice: 3_000, rare: 2_000, metal: 2_000, silicate: 1_000 }, { frame: 2 });
    expect(c.parts('frame')).toBe(2);
    expect(c.snapshot()).toEqual({ ice: 3_000, rare: 2_000, metal: 2_000, silicate: 200 });
    expect(c.totalKg).toBe(8_000);
  });

  it('Given parts that are negative, NaN or half, When restored, Then each is 0 and the raw resources are restored as if there were none', () => {
    const c = loaded({ ice: 1_000 }, { frame: -1, circuit: Number.NaN, coil: 1.5 });
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
    expect(c.kg('ice')).toBe(1_000);
    expect(c.totalKg).toBe(1_000);
  });

  it('Given an unknown part id in the record, When restored, Then it is ignored and partsSnapshot has only the five parts', () => {
    const c = loaded({}, { frame: 1, gold: 4 } as unknown as Partial<Record<PartId, number>>);
    const snap = c.partsSnapshot();
    expect(snap).toEqual({ frame: 1, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(Object.keys(snap).sort()).toEqual(['circuit', 'coil', 'core', 'drone', 'frame']);
    expect(c.totalKg).toBe(400);
  });

  it('Given a parts record carrying "__proto__" (as JSON.parse makes it), When restored, Then no part comes from it and Object.prototype is untouched', () => {
    const evil = JSON.parse('{"__proto__": {"frame": 5, "polluted": 1}, "circuit": 1}') as Partial<Record<PartId, number>>;
    const c = loaded({}, evil);
    expect(c.partsSnapshot()).toEqual({ frame: 0, circuit: 1, coil: 0, core: 0, drone: 0 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).frame).toBeUndefined();
    expect(c.totalKg).toBe(320);
  });

  it('Given a 12 000 kg hold (a CARGO BAY), When 15 FRAME and 5 000 kg ice are restored, Then nothing is clipped at 8 000', () => {
    const c = loaded({ ice: 5_000 }, { frame: 15 }, 12_000);
    expect(c.parts('frame')).toBe(15);
    expect(c.kg('ice')).toBe(5_000);
    expect(c.totalKg).toBe(11_000);
  });
});

describe('Review Focus 3: jettison-all with parts in the hold', () => {
  it('Given 1 000 kg ice and 2 FRAME, When jettison-all, Then kgOut is 1 800, the hold is empty and every part is 0', () => {
    const c = loaded({ ice: 1_000 }, { frame: 2 });
    const r = applyCargoAction(c, null, { kind: 'jettison-all' });
    expect(r.ok).toBe(true);
    expect(r.kgOut).toBe(1_800);
    expect(c.totalKg).toBe(0);
    expect(c.freeKg).toBe(8_000);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
    expect(c.snapshot()).toEqual({ ice: 0, metal: 0, silicate: 0, rare: 0 });
  });

  it('Given only parts (1 CIRCUIT, 1 COIL) and no raw resource, When jettison-all, Then it is ok, kgOut 660 and the parts are gone (not refused empty)', () => {
    const c = loaded({}, { circuit: 1, coil: 1 });
    const r = applyCargoAction(c, null, { kind: 'jettison-all' });
    expect(r.ok).toBe(true);
    expect(r.kgOut).toBe(660);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
    expect(c.totalKg).toBe(0);
  });

  it('Given 1 000 kg ice and 2 FRAME, When the beacon is paid, Then one jettison-all carries kgOut 1 800 and the hold and its parts are empty', () => {
    const c = loaded({ ice: 1_000 }, { frame: 2 });
    payBeacon(new Propellant(20_000, 0), c, null, 'Fyss');
    expect(seen.map((s) => [s.action.kind, s.result.kgOut])).toEqual([['jettison-all', 1_800]]);
    expect(c.totalKg).toBe(0);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
  });
});

describe('Review Focus 3: cannibalize-cargo with parts in the hold', () => {
  it('Given 600 kg ice and 1 FRAME (1 000 kg) and an empty tank, When cannibalize-cargo, Then it is lawful, kgOut 1 000, and the ice and the frame are both gone', () => {
    const c = loaded({ ice: 600 }, { frame: 1 });
    const t = new Propellant(20_000, 0);
    const r = applyCargoAction(c, t, { kind: 'cannibalize-cargo' });
    expect(r.ok).toBe(true);
    expect(r.kgOut).toBe(1_000);
    expect(r.fuelKg).toBeCloseTo(600, 6);
    expect(c.totalKg).toBe(0);
    expect(c.kg('ice')).toBe(0);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
  });

  it("Given 599 kg ice and 1 FRAME (999 kg) and an empty tank, When cannibalize-cargo, Then it is refused 'insufficient' and the ice and the frame stay", () => {
    const c = loaded({ ice: 599 }, { frame: 1 });
    const t = new Propellant(20_000, 0);
    const r = applyCargoAction(c, t, { kind: 'cannibalize-cargo' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(c.kg('ice')).toBe(599);
    expect(c.parts('frame')).toBe(1);
    expect(t.massKg).toBe(0);
  });

  it('Given only 3 FRAME (1 200 kg) and an empty tank, When cannibalize-cargo, Then it is lawful, kgOut 1 200, and no part is left', () => {
    const c = loaded({}, { frame: 3 });
    const r = applyCargoAction(c, new Propellant(20_000, 0), { kind: 'cannibalize-cargo' });
    expect(r.ok).toBe(true);
    expect(r.kgOut).toBe(1_200);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
    expect(c.totalKg).toBe(0);
  });

  it('Given 500 kg metal and 2 COIL and a tank that is not empty, When cannibalize-cargo, Then it is refused not-empty and the parts stay', () => {
    const c = loaded({ metal: 500 }, { coil: 2 });
    const r = applyCargoAction(c, new Propellant(20_000, 0.1), { kind: 'cannibalize-cargo' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('not-empty');
    expect(c.parts('coil')).toBe(2);
    expect(c.totalKg).toBe(1_180);
  });
});

describe('stowParts: parts found at a site, all or nothing (v5 sub-plan 2)', () => {
  const FOUND = { frame: 2, circuit: 1 };

  it('Given the wreck\'s 2 FRAME and 1 CIRCUIT, When weighed, Then 1 120 kg; and one CORE is 1 280', () => {
    expect(partsKg(FOUND)).toBe(1_120);
    expect(partsKg({ core: 1 })).toBe(1_280);
    expect(partsKg({})).toBe(0);
  });

  it('Given a hold with parts and raw cargo, When stowed, Then true, the counts are added and the raw cargo is as it was', () => {
    const c = loaded({ ice: 1_000 }, { frame: 1, coil: 1 });
    expect(stowParts(c, FOUND)).toBe(true);
    expect(c.partsSnapshot()).toEqual({ frame: 3, circuit: 1, coil: 1, core: 0, drone: 0 });
    expect(c.kg('ice')).toBe(1_000);
    expect(c.totalKg).toBe(1_000 + 400 + 340 + 1_120);
  });

  it('Given exactly 1 120 kg free, When stowed, Then it all fits and the hold is full', () => {
    const c = loaded({ ice: 6_880 }, {});
    expect(stowParts(c, FOUND)).toBe(true);
    expect(c.freeKg).toBe(0);
  });

  it('Given 1 119 kg free (both FRAMEs would fit), When stowed, Then false and nothing at all is taken aboard', () => {
    const c = loaded({ ice: 6_881 }, {});
    expect(stowParts(c, FOUND)).toBe(false);
    expect(c.partsSnapshot()).toEqual(NO_PARTS);
    expect(c.totalKg).toBe(6_881);
  });

  it('Given parts stowed, Then neither cargo:action nor build:action is announced (the site\'s own action says it)', () => {
    const heard: string[] = [];
    const offs = [bus.on('cargo:action', () => heard.push('cargo')), bus.on('build:action', () => heard.push('build'))];
    stowParts(loaded({}, {}), FOUND);
    for (const off of offs) off();
    expect(heard).toEqual([]);
  });
});
