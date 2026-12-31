/**
 * v5 sub-plan 1, Task 3 (phase A) — the recipe table: raw resources → parts →
 * things (DESIGN-1 §5.4). One table; REFINE and REPAIR are rows in it, marked
 * as hand actions, with v4's price and time.
 *
 * Assumed surface (src/ship/recipes.ts), from the plan's Task 3 interfaces:
 *
 *   PART_IDS = ['frame', 'circuit', 'coil'] as const;  type PartId
 *   PRINT_IDS = [...PART_IDS, ...THING_IDS];           type PrintId
 *   type RecipeId = 'refine' | 'repair' | PrintId
 *   interface Recipe {
 *     id: RecipeId; name: string; by: 'hand' | 'printer';
 *     cost: ReadonlyArray<{ item: Resource | PartId; n: number }>;
 *     seconds: number;
 *     result: { kind: 'hand' } | { kind: 'part'; part: PartId } | { kind: 'thing'; thing: ThingId };
 *     cap: number | null; knownFromStart: boolean;
 *   }
 *   RECIPES                      — the ten rows, in table order
 *   recipe(id: RecipeId): Recipe
 *   partWeightKg(p: PartId): number   — the sum of its raw price: 400 / 320 / 340
 *   ITEM_NAME                    — ICE, RARE, METAL, SILICATE, FRAME, CIRCUIT, COIL
 *   costText(r: Recipe): string
 *
 * Choices this file pins (phase A, for the owner's approval):
 *  - RECIPES is an ordered array (`readonly Recipe[]`), so "the ten rows in
 *    order" is the order of its ids.
 *  - `name` is the spec's table name, upper case as the log line
 *    `BUILT · FRAME` shows it (FRAME, CARGO BAY, …; REFINE, REPAIR). Pinned in
 *    one separate test so it can be dropped without touching the rest.
 *  - `ITEM_NAME` is a record keyed by item id.
 *
 * Every number is written out here, never read from the table under test.
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs, so a failure
 * says what is missing and `npm run typecheck` stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { REFINE_ACTION_S, REPAIR_ACTION_S } from '@/game/miningRules';
import { REPAIR_METAL_KG, REPAIR_SILICATE_KG } from './cargo';

type Resource = 'ice' | 'metal' | 'silicate' | 'rare';
type PartId = 'frame' | 'circuit' | 'coil' | 'core' | 'drone';
type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type PrintId = PartId | ThingId;
type RecipeId = 'refine' | 'repair' | PrintId;

interface Recipe {
  id: RecipeId;
  name: string;
  by: 'hand' | 'printer';
  cost: ReadonlyArray<{ item: Resource | PartId; n: number }>;
  seconds: number;
  result: { kind: 'hand' } | { kind: 'part'; part: PartId } | { kind: 'thing'; thing: ThingId };
  cap: number | null;
  knownFromStart: boolean;
}

interface RecipesModule {
  PART_IDS?: readonly PartId[];
  PRINT_IDS?: readonly PrintId[];
  RECIPES?: readonly Recipe[];
  recipe?: (id: RecipeId) => Recipe;
  partWeightKg?: (p: PartId) => number;
  ITEM_NAME?: Readonly<Record<Resource | PartId, string>>;
  costText?: (r: Recipe) => string;
}

let mod: RecipesModule = {};

beforeAll(async () => {
  const path = './recipes';
  mod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as RecipesModule;
});

function need<K extends keyof RecipesModule>(name: K): NonNullable<RecipesModule[K]> {
  const v = mod[name];
  if (v === undefined) throw new Error(`src/ship/recipes.ts does not export ${String(name)} yet`);
  return v as NonNullable<RecipesModule[K]>;
}

const row = (id: RecipeId): Recipe => need('recipe')(id);

describe('recipes: the ids', () => {
  it("Given the module, When PART_IDS is read, Then it is ['frame', 'circuit', 'coil', 'core', 'drone']", () => {
    expect(need('PART_IDS')).toEqual(['frame', 'circuit', 'coil', 'core', 'drone']);
  });

  it('Given the module, When PRINT_IDS is read, Then it is the five parts followed by the five things, in table order', () => {
    expect(need('PRINT_IDS')).toEqual([
      'frame',
      'circuit',
      'coil',
      'core',
      'drone',
      'cargo-bay',
      'tank-section',
      'beam-emitter',
      'printer',
      'jump-drive',
    ]);
  });
});

describe('recipes: the table', () => {
  it('Given RECIPES, When its ids are read in order, Then there are twelve rows: refine, repair, frame, circuit, coil, core, drone, cargo-bay, tank-section, beam-emitter, printer, jump-drive', () => {
    expect(need('RECIPES').map((r) => r.id)).toEqual([
      'refine',
      'repair',
      'frame',
      'circuit',
      'coil',
      'core',
      'drone',
      'cargo-bay',
      'tank-section',
      'beam-emitter',
      'printer',
      'jump-drive',
    ]);
  });

  it('Given every row, When recipe(id) is asked for its id, Then it returns that very row', () => {
    const all = need('RECIPES');
    expect(all).toHaveLength(12);
    for (const r of all) expect(row(r.id)).toBe(r);
  });

  it('Given every row, When knownFromStart is read, Then all are known from start but CORE, which an outpost teaches (DESIGN-2 S5)', () => {
    expect(need('RECIPES').filter((r) => !r.knownFromStart).map((r) => r.id)).toEqual(['core']);
    expect(row('core').knownFromStart).toBe(false);
  });

  it('Given every row, When the name is read, Then it is the spec table name in upper case (choice: see header)', () => {
    expect(need('RECIPES').map((r) => r.name)).toEqual([
      'REFINE',
      'REPAIR',
      'FRAME',
      'CIRCUIT',
      'COIL',
      'CORE',
      'MINING DRONE',
      'CARGO BAY',
      'TANK SECTION',
      'BEAM EMITTER',
      'PRINTER',
      'JUMP DRIVE',
    ]);
  });
});

describe('recipes: the hand rows (v4 price and time)', () => {
  it("Given the refine row, Then it is by 'hand', 8 s, result hand, no cap", () => {
    const r = row('refine');
    expect(r.id).toBe('refine');
    expect(r.by).toBe('hand');
    expect(r.seconds).toBe(8);
    expect(r.result).toEqual({ kind: 'hand' });
    expect(r.cap).toBeNull();
  });

  it("Given the repair row, Then it is by 'hand', 10 s, 600 metal then 400 silicate, result hand, no cap", () => {
    const r = row('repair');
    expect(r.id).toBe('repair');
    expect(r.by).toBe('hand');
    expect(r.seconds).toBe(10);
    expect(r.cost).toEqual([
      { item: 'metal', n: 600 },
      { item: 'silicate', n: 400 },
    ]);
    expect(r.result).toEqual({ kind: 'hand' });
    expect(r.cap).toBeNull();
  });

  it('Given the table, When the old constants are compared with it, Then REFINE_ACTION_S and REPAIR_ACTION_S are its seconds and REPAIR_METAL_KG / REPAIR_SILICATE_KG its repair cost', () => {
    expect(REFINE_ACTION_S).toBe(row('refine').seconds);
    expect(REPAIR_ACTION_S).toBe(row('repair').seconds);
    expect(row('repair').cost).toEqual([
      { item: 'metal', n: REPAIR_METAL_KG },
      { item: 'silicate', n: REPAIR_SILICATE_KG },
    ]);
  });
});

describe('recipes: the four old constants keep their numbers (lock: as today)', () => {
  it('Given miningRules, When REFINE_ACTION_S and REPAIR_ACTION_S are read, Then they are 8 and 10 (lock: as today)', () => {
    expect(REFINE_ACTION_S).toBe(8);
    expect(REPAIR_ACTION_S).toBe(10);
  });

  it('Given cargo, When REPAIR_METAL_KG and REPAIR_SILICATE_KG are read, Then they are 600 and 400 (lock: as today)', () => {
    expect(REPAIR_METAL_KG).toBe(600);
    expect(REPAIR_SILICATE_KG).toBe(400);
  });
});

describe('recipes: the printer rows, written out (§5.4)', () => {
  it('Given the frame row, Then by printer, 400 metal, 60 s, a FRAME part, no cap', () => {
    const r = row('frame');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([{ item: 'metal', n: 400 }]);
    expect(r.seconds).toBe(60);
    expect(r.result).toEqual({ kind: 'part', part: 'frame' });
    expect(r.cap).toBeNull();
  });

  it('Given the circuit row, Then by printer, 300 silicate + 20 rare, 90 s, a CIRCUIT part, no cap', () => {
    const r = row('circuit');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([
      { item: 'silicate', n: 300 },
      { item: 'rare', n: 20 },
    ]);
    expect(r.seconds).toBe(90);
    expect(r.result).toEqual({ kind: 'part', part: 'circuit' });
    expect(r.cap).toBeNull();
  });

  it('Given the coil row, Then by printer, 300 metal + 40 rare, 90 s, a COIL part, no cap', () => {
    const r = row('coil');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([
      { item: 'metal', n: 300 },
      { item: 'rare', n: 40 },
    ]);
    expect(r.seconds).toBe(90);
    expect(r.result).toEqual({ kind: 'part', part: 'coil' });
    expect(r.cap).toBeNull();
  });

  it('Given the core row, Then by printer, 4 CIRCUIT, 120 s, a CORE part, no cap (DESIGN-2 S5)', () => {
    const r = row('core');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([{ item: 'circuit', n: 4 }]);
    expect(r.seconds).toBe(120);
    expect(r.result).toEqual({ kind: 'part', part: 'core' });
    expect(r.cap).toBeNull();
  });

  it('Given the cargo-bay row, Then by printer, 3 FRAME, 180 s, the thing cargo-bay, cap 2', () => {
    const r = row('cargo-bay');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([{ item: 'frame', n: 3 }]);
    expect(r.seconds).toBe(180);
    expect(r.result).toEqual({ kind: 'thing', thing: 'cargo-bay' });
    expect(r.cap).toBe(2);
  });

  it('Given the tank-section row, Then by printer, 3 FRAME + 1 CIRCUIT, 180 s, the thing tank-section, cap 2', () => {
    const r = row('tank-section');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([
      { item: 'frame', n: 3 },
      { item: 'circuit', n: 1 },
    ]);
    expect(r.seconds).toBe(180);
    expect(r.result).toEqual({ kind: 'thing', thing: 'tank-section' });
    expect(r.cap).toBe(2);
  });

  it('Given the beam-emitter row, Then by printer, 2 COIL + 1 CIRCUIT, 240 s, the thing beam-emitter, cap 2', () => {
    const r = row('beam-emitter');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([
      { item: 'coil', n: 2 },
      { item: 'circuit', n: 1 },
    ]);
    expect(r.seconds).toBe(240);
    expect(r.result).toEqual({ kind: 'thing', thing: 'beam-emitter' });
    expect(r.cap).toBe(2);
  });

  it('Given the printer row, Then by printer, 4 FRAME + 2 CIRCUIT + 1 COIL, 300 s, the thing printer, cap 1', () => {
    const r = row('printer');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([
      { item: 'frame', n: 4 },
      { item: 'circuit', n: 2 },
      { item: 'coil', n: 1 },
    ]);
    expect(r.seconds).toBe(300);
    expect(r.result).toEqual({ kind: 'thing', thing: 'printer' });
    expect(r.cap).toBe(1);
  });

  it('Given the mine drone row, Then by printer, 2 FRAME + 2 CIRCUIT + 1 COIL, 240 s, a part, four at most (DESIGN-4 §2)', () => {
    const r = row('drone');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([{ item: 'frame', n: 2 }, { item: 'circuit', n: 2 }, { item: 'coil', n: 1 }]);
    expect(r.seconds).toBe(240);
    expect(r.result).toEqual({ kind: 'part', part: 'drone' });
    expect(r.cap).toBe(4);
  });

  it('Given the jump-drive row, Then by printer, 6 FRAME + 4 COIL + 1 CORE, 600 s, the thing jump-drive, cap 1', () => {
    const r = row('jump-drive');
    expect(r.by).toBe('printer');
    expect(r.cost).toEqual([
      { item: 'frame', n: 6 },
      { item: 'coil', n: 4 },
      { item: 'core', n: 1 },
    ]);
    expect(r.seconds).toBe(600);
    expect(r.result).toEqual({ kind: 'thing', thing: 'jump-drive' });
    expect(r.cap).toBe(1);
  });
});

describe('recipes: what a part weighs', () => {
  it('Given the five parts, When partWeightKg is asked, Then FRAME 400, CIRCUIT 320, COIL 340, CORE 1 280 kg (its 4 CIRCUIT)', () => {
    const w = need('partWeightKg');
    expect(w('frame')).toBe(400);
    expect(w('circuit')).toBe(320);
    expect(w('coil')).toBe(340);
    expect(w('core')).toBe(1_280);
    // v5 sub-plan 4: 2 × 400 + 2 × 320 + 340.
    expect(w('drone')).toBe(1_780);
  });

  it('Given every part recipe, When its raw price is summed, Then the payment frees at least the part\'s weight (hold-full can never be the answer at start with today\'s numbers)', () => {
    const w = need('partWeightKg');
    const parts: PartId[] = ['frame', 'circuit', 'coil', 'core', 'drone'];
    const kgOf = (item: Resource | PartId): number => ((parts as string[]).includes(item) ? w(item as PartId) : 1);
    for (const p of parts) {
      const paid = row(p).cost.reduce((s, c) => s + c.n * kgOf(c.item), 0);
      expect(paid).toBeGreaterThanOrEqual(w(p));
    }
  });
});

describe('recipes: item names', () => {
  it('Given ITEM_NAME, Then ICE, RARE, METAL, SILICATE, FRAME, CIRCUIT, COIL, CORE, MINING DRONE', () => {
    expect(need('ITEM_NAME')).toEqual({
      ice: 'ICE',
      rare: 'RARE',
      metal: 'METAL',
      silicate: 'SILICATE',
      frame: 'FRAME',
      circuit: 'CIRCUIT',
      coil: 'COIL',
      core: 'CORE',
      drone: 'MINING DRONE',
    });
  });
});

describe('recipes: costText', () => {
  const cases: ReadonlyArray<[RecipeId, string]> = [
    ['frame', '400 METAL'],
    ['circuit', '300 SIL + 20 RARE'],
    ['coil', '300 METAL + 40 RARE'],
    ['core', '4 CIRCUIT'],
    ['drone', '2 FRAME 2 CIRCUIT 1 COIL'],
    ['cargo-bay', '3 FRAME'],
    ['tank-section', '3 FRAME + 1 CIRCUIT'],
    ['beam-emitter', '2 COIL + 1 CIRCUIT'],
    ['printer', '4 FRAME 2 CIRCUIT 1 COIL'],
    ['jump-drive', '6 FRAME 4 COIL 1 CORE'],
    ['repair', '600 METAL + 400 SIL'],
    ['refine', 'ICE → PROPELLANT'],
  ];

  it.each(cases)('Given the %s row, When costText is asked, Then it is %j', (id, text) => {
    expect(need('costText')(row(id))).toBe(text);
  });

  it('Given every row in the table, When costText is asked, Then none is over 24 characters', () => {
    const text = need('costText');
    const all = need('RECIPES');
    expect(all).toHaveLength(12);
    for (const r of all) expect(text(r).length, `${r.id}: ${text(r)}`).toBeLessThanOrEqual(24);
  });
});
