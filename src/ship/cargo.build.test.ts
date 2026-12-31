/**
 * v5 sub-plan 1, Task 3 (phase A) — building touches the hold through its own
 * kind of action (DESIGN-1 §5.5): `applyBuildAction`, announced as
 * `build:action`, never as a cargo action. `CargoAction` and `CargoResult` are
 * unchanged (the save's shape may not change before Task 5).
 *
 * Assumed surface (src/ship/cargo.ts):
 *
 *   type BuildAction =
 *     | { kind: 'build-start'; recipe: PrintId }
 *     | { kind: 'build-finish'; recipe: PrintId }
 *     | { kind: 'jettison-part'; part: PartId; count: number };
 *   interface BuildResult {
 *     ok: boolean; partsOut: number; kgOut: number;
 *     reason?: 'unknown' | 'insufficient' | 'hold-full' | 'empty' | 'invalid';
 *   }
 *   applyBuildAction(cargo: Cargo, a: BuildAction): BuildResult
 *     // build-start: the whole price or nothing ('insufficient')
 *     // build-finish: the part into the hold ('hold-full' without room);
 *     //               a thing: ok, the hold untouched
 *     // jettison-part: min(count, held) out ('empty' with none held,
 *     //               'invalid' for a count that is not an integer ≥ 1)
 *     // an unknown id: 'unknown'
 *     // announces `build:action` { action, result } once per call, refusals too
 *   GameEvents['build:action'] = { action: BuildAction; result: BuildResult }
 *
 * The export and the event are new: `applyBuildAction` is looked up on the
 * module namespace and `build:action` is listened to through a widened bus
 * type, so `npm run typecheck` stays clean and a failure says what is missing.
 * Parts get into a hold through `restore(record, parts)` (cargo.parts.test.ts).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import * as cargoModule from './cargo';
import { CARGO_CAPACITY_KG, Cargo, type CargoAction, type CargoResult, type Resource } from './cargo';

type PartId = 'frame' | 'circuit' | 'coil' | 'core';
type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type PrintId = PartId | ThingId;

type BuildAction =
  | { kind: 'build-start'; recipe: PrintId }
  | { kind: 'build-finish'; recipe: PrintId }
  | { kind: 'jettison-part'; part: PartId; count: number };

interface BuildResult {
  ok: boolean;
  partsOut: number;
  kgOut: number;
  reason?: 'unknown' | 'insufficient' | 'hold-full' | 'empty' | 'invalid';
}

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

function loaded(
  raw: Partial<Record<Resource, number>>,
  parts: Partial<Record<PartId, number>> = {},
  cap = CARGO_CAPACITY_KG,
): Cargo & WithParts {
  const c = withParts(new Cargo(cap));
  c.restore(raw, parts);
  return c;
}

function applyBuild(c: Cargo, a: BuildAction): BuildResult {
  const f = (cargoModule as unknown as Record<string, unknown>).applyBuildAction;
  if (typeof f !== 'function') throw new Error('src/ship/cargo.ts does not export applyBuildAction yet');
  return (f as (cargo: Cargo, a: BuildAction) => BuildResult)(c, a);
}

const start = (recipe: PrintId): BuildAction => ({ kind: 'build-start', recipe });
const finish = (recipe: PrintId): BuildAction => ({ kind: 'build-finish', recipe });
const throwOut = (part: PartId, count: number): BuildAction => ({ kind: 'jettison-part', part, count });

/** Everything in the hold, for "bit for bit unchanged". */
const state = (c: Cargo & WithParts) => ({ raw: c.snapshot(), parts: c.partsSnapshot(), total: c.totalKg });

/** The bus, widened: `build:action` is not in GameEvents yet. */
const anyBus = bus as unknown as { on(event: string, fn: (p: unknown) => void): () => void };

type BuildSeen = { action: BuildAction; result: BuildResult };
let built: BuildSeen[] = [];
let cargoSeen: Array<{ action: CargoAction; result: CargoResult }> = [];
let offs: Array<() => void> = [];

beforeEach(() => {
  built = [];
  cargoSeen = [];
  offs = [
    anyBus.on('build:action', (p) => built.push(p as BuildSeen)),
    bus.on('cargo:action', (e) => cargoSeen.push(e)),
  ];
});
afterEach(() => {
  for (const o of offs) o();
});

describe('build-start: the whole price or nothing', () => {
  it('Given 400 kg metal, When build-start frame, Then it is ok and the metal is 0 (the part is not in the hold yet)', () => {
    const c = loaded({ metal: 400 });
    const r = applyBuild(c, start('frame'));
    expect(r.ok).toBe(true);
    expect(r.reason).toBeUndefined();
    expect(c.kg('metal')).toBe(0);
    expect(c.parts('frame')).toBe(0);
    expect(c.totalKg).toBe(0);
  });

  it('Given 500 kg metal and 300 kg ice, When build-start frame, Then 100 kg metal is left and the ice is untouched', () => {
    const c = loaded({ metal: 500, ice: 300 });
    expect(applyBuild(c, start('frame')).ok).toBe(true);
    expect(c.kg('metal')).toBe(100);
    expect(c.kg('ice')).toBe(300);
  });

  it("Given 399 kg metal, When build-start frame, Then it is refused 'insufficient' and the hold is bit for bit unchanged", () => {
    const c = loaded({ metal: 399, ice: 50 }, { coil: 1 });
    const before = state(c);
    const r = applyBuild(c, start('frame'));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(state(c)).toEqual(before);
  });

  it("Given 300 kg silicate and 19 kg rare (a two-item price, only rare short), When build-start circuit, Then 'insufficient' and neither is taken", () => {
    const c = loaded({ silicate: 300, rare: 19 });
    const before = state(c);
    const r = applyBuild(c, start('circuit'));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(state(c)).toEqual(before);
    expect(c.kg('silicate')).toBe(300);
    expect(c.kg('rare')).toBe(19);
  });

  it('Given 300 kg silicate and 20 kg rare, When build-start circuit, Then both are taken', () => {
    const c = loaded({ silicate: 300, rare: 20 });
    expect(applyBuild(c, start('circuit')).ok).toBe(true);
    expect(c.kg('silicate')).toBe(0);
    expect(c.kg('rare')).toBe(0);
  });

  it("Given 2 FRAME, When build-start cargo-bay, Then 'insufficient' and both frames stay", () => {
    const c = loaded({}, { frame: 2 });
    const r = applyBuild(c, start('cargo-bay'));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(c.parts('frame')).toBe(2);
    expect(c.totalKg).toBe(800);
  });

  it('Given 3 FRAME, When build-start cargo-bay, Then it is ok and the frames are gone', () => {
    const c = loaded({}, { frame: 3 });
    const r = applyBuild(c, start('cargo-bay'));
    expect(r.ok).toBe(true);
    expect(c.parts('frame')).toBe(0);
    expect(c.totalKg).toBe(0);
  });

  it("Given 3 FRAME and no CIRCUIT (a two-item price, only the circuit short), When build-start tank-section, Then 'insufficient' and the frames stay", () => {
    const c = loaded({}, { frame: 3 });
    const before = state(c);
    const r = applyBuild(c, start('tank-section'));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(state(c)).toEqual(before);
  });

  it("Given 4 FRAME, 2 CIRCUIT and no COIL, When build-start printer, Then 'insufficient' and nothing is taken", () => {
    const c = loaded({ metal: 1_000 }, { frame: 4, circuit: 2 });
    const before = state(c);
    const r = applyBuild(c, start('printer'));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('insufficient');
    expect(state(c)).toEqual(before);
  });

  it('Given 7 FRAME, 5 COIL and 1 CORE, When build-start jump-drive, Then 6 FRAME, 4 COIL, 1 CORE are taken and 1 FRAME and 1 COIL are left', () => {
    const c = loaded({}, { frame: 7, coil: 5, core: 1 });
    expect(applyBuild(c, start('jump-drive')).ok).toBe(true);
    expect(c.partsSnapshot()).toEqual({ frame: 1, circuit: 0, coil: 1, core: 0, drone: 0 });
    expect(c.totalKg).toBe(740);
  });
});

describe('build-finish: a part lands in the hold, a thing does not touch it', () => {
  it('Given an empty hold, When build-finish frame, Then FRAME is 1 and totalKg is +400', () => {
    const c = loaded({});
    const r = applyBuild(c, finish('frame'));
    expect(r.ok).toBe(true);
    expect(c.parts('frame')).toBe(1);
    expect(c.totalKg).toBe(400);
  });

  it('Given 1 000 kg ice, When build-finish circuit and then coil, Then totalKg is 1 320 and then 1 660', () => {
    const c = loaded({ ice: 1_000 });
    expect(applyBuild(c, finish('circuit')).ok).toBe(true);
    expect(c.totalKg).toBe(1_320);
    expect(applyBuild(c, finish('coil')).ok).toBe(true);
    expect(c.totalKg).toBe(1_660);
    expect(c.partsSnapshot()).toEqual({ frame: 0, circuit: 1, coil: 1, core: 0, drone: 0 });
  });

  it("Given 7 601 kg ice (399 kg free), When build-finish frame, Then it is refused 'hold-full' and the hold is unchanged", () => {
    const c = loaded({ ice: 7_601 });
    expect(c.freeKg).toBe(399);
    const before = state(c);
    const r = applyBuild(c, finish('frame'));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('hold-full');
    expect(state(c)).toEqual(before);
  });

  it('Given 7 600 kg ice (exactly 400 kg free), When build-finish frame, Then it fits and freeKg is 0', () => {
    const c = loaded({ ice: 7_600 });
    const r = applyBuild(c, finish('frame'));
    expect(r.ok).toBe(true);
    expect(c.parts('frame')).toBe(1);
    expect(c.freeKg).toBe(0);
  });

  it('Given a hold with 2 000 kg metal and 1 COIL, When build-finish cargo-bay, Then it is ok and the hold is bit for bit unchanged', () => {
    const c = loaded({ metal: 2_000 }, { coil: 1 });
    const before = state(c);
    const r = applyBuild(c, finish('cargo-bay'));
    expect(r.ok).toBe(true);
    expect(state(c)).toEqual(before);
  });

  it('Given a full hold (8 000 kg ice), When build-finish jump-drive, Then it is ok (a thing does not lie in the hold) and the hold is unchanged', () => {
    const c = loaded({ ice: 8_000 });
    const before = state(c);
    const r = applyBuild(c, finish('jump-drive'));
    expect(r.ok).toBe(true);
    expect(state(c)).toEqual(before);
  });
});

describe('jettison-part', () => {
  it('Given 3 FRAME, When 1 FRAME is jettisoned, Then 2 are left, partsOut 1, kgOut 400', () => {
    const c = loaded({}, { frame: 3 });
    const r = applyBuild(c, throwOut('frame', 1));
    expect(r.ok).toBe(true);
    expect(r.partsOut).toBe(1);
    expect(r.kgOut).toBe(400);
    expect(c.parts('frame')).toBe(2);
    expect(c.totalKg).toBe(800);
  });

  it('Given 3 FRAME, When 5 FRAME are jettisoned, Then 0 are left, partsOut 3, kgOut 1 200', () => {
    const c = loaded({}, { frame: 3 });
    const r = applyBuild(c, throwOut('frame', 5));
    expect(r.ok).toBe(true);
    expect(r.partsOut).toBe(3);
    expect(r.kgOut).toBe(1_200);
    expect(c.parts('frame')).toBe(0);
  });

  it('Given 2 CIRCUIT and 1 COIL, When 2 CIRCUIT and then 1 COIL are jettisoned, Then kgOut is 640 and then 340', () => {
    const c = loaded({}, { circuit: 2, coil: 1 });
    expect(applyBuild(c, throwOut('circuit', 2)).kgOut).toBe(640);
    expect(applyBuild(c, throwOut('coil', 1)).kgOut).toBe(340);
    expect(c.partsSnapshot()).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
  });

  it("Given no FRAME (but other cargo and parts), When 1 FRAME is jettisoned, Then it is refused 'empty' and nothing changes", () => {
    const c = loaded({ ice: 500 }, { coil: 1 });
    const before = state(c);
    const r = applyBuild(c, throwOut('frame', 1));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('empty');
    expect(r.partsOut).toBe(0);
    expect(r.kgOut).toBe(0);
    expect(state(c)).toEqual(before);
  });

  it.each([
    ['0', 0],
    ['1.5', 1.5],
    ['-1', -1],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])("Given 3 FRAME, When jettison-part frame with count %s, Then it is refused 'invalid' and nothing changes", (_n, count) => {
    const c = loaded({ metal: 100 }, { frame: 3 });
    const before = state(c);
    const r = applyBuild(c, throwOut('frame', count));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('invalid');
    expect(r.partsOut).toBe(0);
    expect(r.kgOut).toBe(0);
    expect(state(c)).toEqual(before);
  });

  it('Given 500 kg ice, 300 kg metal, 200 kg silicate, 100 kg rare and 3 FRAME, When FRAMEs are jettisoned (1, then 5), Then the raw resources are never touched', () => {
    const c = loaded({ ice: 500, metal: 300, silicate: 200, rare: 100 }, { frame: 3 });
    const raw = { ice: 500, metal: 300, silicate: 200, rare: 100 };
    applyBuild(c, throwOut('frame', 1));
    expect(c.snapshot()).toEqual(raw);
    applyBuild(c, throwOut('frame', 5));
    expect(c.snapshot()).toEqual(raw);
    expect(c.totalKg).toBe(1_100);
  });
});

describe('an unknown id', () => {
  it.each([
    ['build-start', { kind: 'build-start', recipe: 'gold' }],
    ['build-finish', { kind: 'build-finish', recipe: 'gold' }],
    ['build-start __proto__', { kind: 'build-start', recipe: '__proto__' }],
    ['jettison-part', { kind: 'jettison-part', part: 'gold', count: 1 }],
  ])("Given a hold with metal and parts, When %s names an id that is not in the table, Then it is refused 'unknown' and nothing changes", (_n, a) => {
    const c = loaded({ metal: 2_000 }, { frame: 6, circuit: 4, coil: 4 });
    const before = state(c);
    const r = applyBuild(c, a as unknown as BuildAction);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('unknown');
    expect(state(c)).toEqual(before);
  });
});

describe('build:action: once per call, never cargo:action', () => {
  const cases: ReadonlyArray<[string, () => Cargo & WithParts, BuildAction]> = [
    ['start ok', () => loaded({ metal: 400 }), start('frame')],
    ['start insufficient', () => loaded({ metal: 399 }), start('frame')],
    ['finish part ok', () => loaded({}), finish('coil')],
    ['finish hold-full', () => loaded({ ice: 8_000 }), finish('frame')],
    ['finish thing ok', () => loaded({}), finish('printer')],
    ['jettison-part ok', () => loaded({}, { frame: 2 }), throwOut('frame', 1)],
    ['jettison-part empty', () => loaded({}), throwOut('frame', 1)],
    ['jettison-part invalid', () => loaded({}, { frame: 2 }), throwOut('frame', 0)],
    ['unknown', () => loaded({}), { kind: 'build-start', recipe: 'gold' } as unknown as BuildAction],
  ];

  it.each(cases)('Given a build action that is %s, When applyBuildAction, Then exactly one build:action carries the action and the result, and no cargo:action is emitted', (_n, mk, a) => {
    const c = mk();
    built = [];
    cargoSeen = [];
    const r = applyBuild(c, a);
    expect(built).toHaveLength(1);
    expect(built[0]!.action).toEqual(a);
    expect(built[0]!.result).toEqual(r);
    expect(cargoSeen).toHaveLength(0);
  });
});
