/**
 * v5 sub-plan 1, Task 3 (phase A) — which recipes the ship knows (DESIGN-1
 * §5.4 "Kendt eller ikke"): all nine printable recipes are known from start
 * in this sub-plan; the table carries the field so sub-plan 2 can tie a recipe
 * to a find.
 *
 * Assumed surface (src/ship/ShipState.ts):
 *
 *   get known(): readonly PrintId[]        // start: the table's knownFromStart, in table order
 *   knows(id: PrintId): boolean
 *   restoreKnown(ids: readonly unknown[]): void
 *     // whitelist (only PrintIds), no duplicates, in the table's order
 *
 * The new members are reached through a local type and a runtime check, so the
 * failure says what is missing and `npm run typecheck` stays clean.
 */

import { describe, expect, it } from 'vitest';

import { ShipState } from './ShipState';

type PrintId =
  | 'frame'
  | 'circuit'
  | 'coil'
  | 'cargo-bay'
  | 'tank-section'
  | 'beam-emitter'
  | 'printer'
  | 'drone'
  | 'jump-drive';

interface Knowing {
  readonly known: readonly PrintId[];
  knows(id: PrintId): boolean;
  restoreKnown(ids: readonly unknown[]): void;
}

function knowing(s: ShipState): ShipState & Knowing {
  const k = s as unknown as Partial<Knowing>;
  if (!('known' in s)) throw new Error('ShipState has no known yet');
  if (typeof k.knows !== 'function') throw new Error('ShipState has no knows() yet');
  if (typeof k.restoreKnown !== 'function') throw new Error('ShipState has no restoreKnown() yet');
  return s as ShipState & Knowing;
}

const ALL_NINE: readonly PrintId[] = [
  'frame',
  'circuit',
  'coil',
  'drone',
  'cargo-bay',
  'tank-section',
  'beam-emitter',
  'printer',
  'jump-drive',
];

describe('ShipState.known: a new ship', () => {
  it('Given a new ShipState, When known is read, Then it is the nine printable recipes in table order', () => {
    const s = knowing(new ShipState());
    expect([...s.known]).toEqual(ALL_NINE);
  });

  it('Given a new ShipState, When knows is asked for each of the nine, Then every answer is true', () => {
    const s = knowing(new ShipState());
    for (const id of ALL_NINE) expect(s.knows(id), id).toBe(true);
  });

  it("Given a new ShipState, When knows is asked for 'gold', 'refine' or '__proto__', Then every answer is false", () => {
    const s = knowing(new ShipState());
    for (const id of ['gold', 'refine', '__proto__']) expect(s.knows(id as PrintId), id).toBe(false);
  });
});

describe('ShipState.restoreKnown: a whitelist', () => {
  it("Given a new ShipState, When restoreKnown(['frame', 'gold', 'frame', 3]), Then known is ['frame'] and only frame is known", () => {
    const s = knowing(new ShipState());
    s.restoreKnown(['frame', 'gold', 'frame', 3]);
    expect([...s.known]).toEqual(['frame']);
    expect(s.knows('frame')).toBe(true);
    expect(s.knows('cargo-bay')).toBe(false);
    expect(s.knows('jump-drive')).toBe(false);
  });

  it("Given ids out of order, When restoreKnown(['jump-drive', 'coil', 'frame']), Then known is in the table's order: frame, coil, jump-drive", () => {
    const s = knowing(new ShipState());
    s.restoreKnown(['jump-drive', 'coil', 'frame']);
    expect([...s.known]).toEqual(['frame', 'coil', 'jump-drive']);
  });

  it('Given an empty list, When restoreKnown([]), Then nothing is known', () => {
    const s = knowing(new ShipState());
    s.restoreKnown([]);
    expect([...s.known]).toEqual([]);
    for (const id of ALL_NINE) expect(s.knows(id), id).toBe(false);
  });

  it("Given hand rows and prototype keys, When restoreKnown(['refine', 'repair', '__proto__', 'constructor', 'toString', null, {}]), Then nothing is known", () => {
    const s = knowing(new ShipState());
    s.restoreKnown(['refine', 'repair', '__proto__', 'constructor', 'toString', null, {}]);
    expect([...s.known]).toEqual([]);
  });

  it('Given a ship that knows only frame, When restoreKnown with all nine (shuffled, with duplicates), Then known is the nine in table order, once each', () => {
    const s = knowing(new ShipState());
    s.restoreKnown(['frame']);
    s.restoreKnown(['printer', 'frame', 'drone', 'coil', 'jump-drive', 'circuit', 'cargo-bay', 'beam-emitter', 'tank-section', 'coil']);
    expect([...s.known]).toEqual(ALL_NINE);
  });
});

describe('ShipState.learn: a recipe found at a site (v5 sub-plan 2)', () => {
  it('Given a new ship, Then CORE is not known; When it learns CORE, Then true, and known is the table order with CORE after COIL', () => {
    const s = new ShipState();
    expect(s.knows('core')).toBe(false);
    expect(s.learn('core')).toBe(true);
    expect(s.knows('core')).toBe(true);
    expect([...s.known]).toEqual(['frame', 'circuit', 'coil', 'core', 'drone', 'cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive']);
  });

  it('Given a ship that knows CORE, When it learns it again, Then false and known is unchanged', () => {
    const s = new ShipState();
    s.learn('core');
    const before = [...s.known];
    expect(s.learn('core')).toBe(false);
    expect([...s.known]).toEqual(before);
  });

  it("Given ids that cannot be printed, When learned, Then false and nothing new is known", () => {
    const s = new ShipState();
    const before = [...s.known];
    for (const id of ['refine', 'gold', '', '__proto__']) expect(s.learn(id as 'core'), id).toBe(false);
    expect([...s.known]).toEqual(before);
  });

  it('Given a ship with an onChange, When it learns a recipe, Then onChange is not called (its numbers did not change)', () => {
    let calls = 0;
    const s = new ShipState(() => (calls += 1));
    const before = calls;
    expect(s.learn('core')).toBe(true);
    expect(calls).toBe(before);
  });
});
