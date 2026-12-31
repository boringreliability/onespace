/**
 * v5 sub-plan 1, Task 3 (phase A) — the inputs the brief is silent on.
 *
 * Rules chosen here, so that nothing is left to a guess:
 *
 *   1. recipe(id) with an id that is not in the table throws.
 *   2. The refine row has no listed cost (its price is "all the ice").
 *   3. build-start / build-finish with a hand recipe (refine, repair) is
 *      'unknown': only PRINT_IDS can be built.
 *   4. build-start and build-finish report partsOut 0 and kgOut 0; those two
 *      numbers say what left the ship, and only jettison-part does that.
 *   5. Refusals in one order: unknown → invalid → empty.
 *   6. restore(record) with no parts argument empties the parts.
 *   7. A part count that is not an integer ≥ 0 (Infinity, a string) is 0.
 *   8. partsSnapshot() and ShipState.known are copies: writing to them does
 *      not change the ship.
 *   9. restoreKnown with something that is not an array knows nothing, and
 *      never calls onChange (the ship's numbers did not change).
 *
 * New exports and members are reached through local types and runtime checks,
 * so the failure says what is missing and `npm run typecheck` stays clean.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import * as cargoModule from './cargo';
import { CARGO_CAPACITY_KG, Cargo, type Resource } from './cargo';
import { ShipState } from './ShipState';

type PartId = 'frame' | 'circuit' | 'coil' | 'core' | 'drone';

interface BuildResult {
  ok: boolean;
  partsOut: number;
  kgOut: number;
  reason?: string;
}

interface WithParts {
  parts(p: PartId): number;
  partsSnapshot(): Readonly<Record<PartId, number>>;
  restore(record: Partial<Record<Resource, number>>, parts?: Record<string, unknown>): void;
}

interface RecipesModule {
  recipe?: (id: string) => { id: string; cost: ReadonlyArray<unknown> };
}

let recipes: RecipesModule = {};

beforeAll(async () => {
  const path = './recipes';
  recipes = (await import(/* @vite-ignore */ path).catch(() => ({}))) as RecipesModule;
});

function recipe(id: string) {
  if (recipes.recipe === undefined) throw new Error('src/ship/recipes.ts does not export recipe yet');
  return recipes.recipe(id);
}

function withParts(c: Cargo): Cargo & WithParts {
  const w = c as unknown as Partial<WithParts>;
  if (typeof w.parts !== 'function') throw new Error('Cargo has no parts() yet');
  if (typeof w.partsSnapshot !== 'function') throw new Error('Cargo has no partsSnapshot() yet');
  return c as unknown as Cargo & WithParts;
}

function loaded(raw: Partial<Record<Resource, number>>, parts: Record<string, unknown> = {}): Cargo & WithParts {
  const c = withParts(new Cargo(CARGO_CAPACITY_KG));
  c.restore(raw, parts);
  return c;
}

function applyBuild(c: Cargo, a: Record<string, unknown>): BuildResult {
  const f = (cargoModule as unknown as Record<string, unknown>).applyBuildAction;
  if (typeof f !== 'function') throw new Error('src/ship/cargo.ts does not export applyBuildAction yet');
  return (f as (cargo: Cargo, a: unknown) => BuildResult)(c, a);
}

const state = (c: Cargo & WithParts) => ({ raw: c.snapshot(), parts: c.partsSnapshot(), total: c.totalKg });

const anyBus = bus as unknown as { on(event: string, fn: (p: unknown) => void): () => void };
let offs: Array<() => void> = [];
beforeEach(() => {
  offs = [anyBus.on('build:action', () => undefined)];
});
afterEach(() => {
  for (const o of offs) o();
});

describe('the table: ids that are not in it, and the refine row', () => {
  for (const id of ['gold', '', '__proto__', 'constructor']) {
    it(`Given the table, When recipe(${JSON.stringify(id)}) is asked for, Then it throws`, () => {
      expect(recipes.recipe, 'src/ship/recipes.ts does not export recipe yet').toBeTypeOf('function');
      expect(() => recipe(id)).toThrow();
    });
  }

  it('Given the refine row, When its cost is read, Then it lists nothing (the price is all the ice)', () => {
    expect(recipe('refine').cost).toEqual([]);
  });
});

describe('applyBuildAction: a hand recipe cannot be built', () => {
  for (const kind of ['build-start', 'build-finish']) {
    for (const id of ['refine', 'repair']) {
      it(`Given a hold with the repair price aboard, When ${kind} ${id}, Then it is refused as unknown and the hold is unchanged`, () => {
        const c = loaded({ ice: 500, metal: 600, silicate: 400 }, { frame: 1 });
        const before = state(c);
        const r = applyBuild(c, { kind, recipe: id });
        expect(r.ok).toBe(false);
        expect(r.reason).toBe('unknown');
        expect(state(c)).toEqual(before);
      });
    }
  }
});

describe('applyBuildAction: what left the ship', () => {
  it('Given 400 kg metal, When build-start frame succeeds, Then partsOut and kgOut are 0 (nothing left the ship)', () => {
    const r = applyBuild(loaded({ metal: 400 }), { kind: 'build-start', recipe: 'frame' });
    expect(r.ok).toBe(true);
    expect(r.partsOut).toBe(0);
    expect(r.kgOut).toBe(0);
  });

  it('Given three frames, When build-start cargo-bay succeeds, Then partsOut and kgOut are 0 (the parts were used, not thrown out)', () => {
    const r = applyBuild(loaded({}, { frame: 3 }), { kind: 'build-start', recipe: 'cargo-bay' });
    expect(r.ok).toBe(true);
    expect(r.partsOut).toBe(0);
    expect(r.kgOut).toBe(0);
  });

  it('Given an empty hold, When build-finish frame succeeds, Then partsOut and kgOut are 0', () => {
    const r = applyBuild(loaded({}), { kind: 'build-finish', recipe: 'frame' });
    expect(r.ok).toBe(true);
    expect(r.partsOut).toBe(0);
    expect(r.kgOut).toBe(0);
  });

  it('Given any refusal, When the result is read, Then partsOut and kgOut are 0', () => {
    const r = applyBuild(loaded({ metal: 399 }), { kind: 'build-start', recipe: 'frame' });
    expect(r.ok).toBe(false);
    expect(r.partsOut).toBe(0);
    expect(r.kgOut).toBe(0);
  });
});

describe('applyBuildAction: one order of refusal — unknown, invalid, empty', () => {
  it('Given a part id that does not exist and a count of 0, When jettison-part, Then the answer is unknown', () => {
    const r = applyBuild(loaded({}, { frame: 1 }), { kind: 'jettison-part', part: 'gold', count: 0 });
    expect(r.reason).toBe('unknown');
  });

  it('Given no frames aboard and a count of 0, When jettison-part frame, Then the answer is invalid, not empty', () => {
    const r = applyBuild(loaded({}), { kind: 'jettison-part', part: 'frame', count: 0 });
    expect(r.reason).toBe('invalid');
  });

  it('Given no frames aboard and a count of 1, When jettison-part frame, Then the answer is empty', () => {
    const r = applyBuild(loaded({}), { kind: 'jettison-part', part: 'frame', count: 1 });
    expect(r.reason).toBe('empty');
  });

  it('Given an action of a kind that does not exist, When it is applied, Then it is refused as unknown and the hold is unchanged', () => {
    const c = loaded({ metal: 400 }, { frame: 2 });
    const before = state(c);
    const r = applyBuild(c, { kind: 'build-cancel', recipe: 'frame' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('unknown');
    expect(state(c)).toEqual(before);
  });
});

describe('Cargo.restore: parts that are not counts', () => {
  it('Given a hold with two frames and a coil, When restore(record) is called with no parts argument, Then the hold has no parts', () => {
    const c = loaded({ ice: 100 }, { frame: 2, coil: 1 });
    c.restore({ ice: 100 });
    expect(c.partsSnapshot()).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(c.totalKg).toBe(100);
  });

  it('Given parts given as Infinity, a string and a boolean, When restore, Then each is 0', () => {
    const c = loaded({}, { frame: Number.POSITIVE_INFINITY, circuit: '2', coil: true });
    expect(c.partsSnapshot()).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(c.totalKg).toBe(0);
  });
});

describe('what the ship hands out are copies', () => {
  it('Given a hold with two frames, When the object from partsSnapshot() is written to, Then the hold still has two frames', () => {
    const c = loaded({}, { frame: 2 });
    const snap = c.partsSnapshot() as Record<PartId, number>;
    try {
      snap.frame = 99;
    } catch {
      // frozen is as good as a copy
    }
    expect(c.parts('frame')).toBe(2);
    expect(c.totalKg).toBe(800);
  });

  it('Given a new ShipState, When the array from known is emptied, Then the ship still knows frame', () => {
    const s = new ShipState() as unknown as { known: string[]; knows(id: string): boolean };
    if (!('known' in s) || typeof s.knows !== 'function') throw new Error('ShipState has no known / knows() yet');
    try {
      s.known.length = 0;
    } catch {
      // frozen is as good as a copy
    }
    expect(s.knows('frame')).toBe(true);
    expect(s.known).toHaveLength(9);
  });
});

describe('ShipState.restoreKnown: not an array, and onChange', () => {
  for (const bad of [null, undefined, 'frame', { 0: 'frame', length: 1 }, 7]) {
    it(`Given ${JSON.stringify(bad) ?? 'undefined'} instead of an array, When restoreKnown, Then the ship knows nothing`, () => {
      const s = new ShipState() as unknown as { known: string[]; restoreKnown(ids: unknown): void };
      if (typeof s.restoreKnown !== 'function') throw new Error('ShipState has no restoreKnown() yet');
      s.restoreKnown(bad);
      expect([...s.known]).toEqual([]);
    });
  }

  it('Given a ShipState with an onChange, When restoreKnown is called, Then onChange is not called (the ship\'s numbers did not change)', () => {
    let calls = 0;
    const s = new ShipState(() => calls++) as unknown as { restoreKnown(ids: unknown): void };
    if (typeof s.restoreKnown !== 'function') throw new Error('ShipState has no restoreKnown() yet');
    s.restoreKnown(['frame']);
    expect(calls).toBe(0);
  });
});
