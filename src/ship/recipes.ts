/**
 * v5 sub-plan 1 (stranded) — the recipe table: raw resources → parts → things
 * (DESIGN-1 §5.4). One table; REFINE and REPAIR are rows in it, marked as
 * hand actions, with v4's price and time. Numbers are provisional.
 *
 * Pure: imports only shipStats.ts (and the `Resource` type from gen/belt).
 * Never cargo.ts, never anything under src/game/ (import direction:
 * propellant ← shipStats ← recipes ← printRules ← cargo).
 */

import type { Resource } from '@/gen/belt';
import { THING_IDS, type ThingId } from './shipStats';

/** Every part the printer makes, in table order. */
export const PART_IDS = ['frame', 'circuit', 'coil', 'core', 'drone'] as const;
export type PartId = (typeof PART_IDS)[number];

/** v5 sub-plan 4: how many mine drones there can be: at work, in the hold and in the printers together. */
export const MAX_DRONES = 4;

/** Everything the printer can build: the parts, then the things. */
export const PRINT_IDS = [...PART_IDS, ...THING_IDS] as const;
export type PrintId = (typeof PRINT_IDS)[number];

export type RecipeId = 'refine' | 'repair' | PrintId;

export interface Recipe {
  readonly id: RecipeId;
  readonly name: string;
  readonly by: 'hand' | 'printer';
  /** In the spec's order. Refine lists nothing: its price is all the ice. */
  readonly cost: ReadonlyArray<{ readonly item: Resource | PartId; readonly n: number }>;
  /** Play seconds. */
  readonly seconds: number;
  readonly result: { readonly kind: 'hand' } | { readonly kind: 'part'; readonly part: PartId } | { readonly kind: 'thing'; readonly thing: ThingId };
  /** How many times a thing can be built, or how many drones there can be; null for hand rows and the other parts. */
  readonly cap: number | null;
  readonly knownFromStart: boolean;
}

type Cost = Recipe['cost'][number];

function row(r: Recipe): Recipe {
  return Object.freeze({
    ...r,
    cost: Object.freeze(r.cost.map((c: Cost) => Object.freeze({ ...c }))),
    result: Object.freeze({ ...r.result }),
  });
}

const hand = { by: 'hand', result: { kind: 'hand' }, cap: null, knownFromStart: true } as const;
const part = (p: PartId, knownFromStart = true) => ({ by: 'printer', result: { kind: 'part', part: p }, cap: null, knownFromStart }) as const;
const thing = (t: ThingId, cap: number) => ({ by: 'printer', result: { kind: 'thing', thing: t }, cap, knownFromStart: true }) as const;

/** The rows, in table order. */
export const RECIPES: readonly Recipe[] = Object.freeze([
  row({ id: 'refine', name: 'REFINE', cost: [], seconds: 8, ...hand }),
  row({ id: 'repair', name: 'REPAIR', cost: [{ item: 'metal', n: 600 }, { item: 'silicate', n: 400 }], seconds: 10, ...hand }),
  row({ id: 'frame', name: 'FRAME', cost: [{ item: 'metal', n: 400 }], seconds: 60, ...part('frame') }),
  row({ id: 'circuit', name: 'CIRCUIT', cost: [{ item: 'silicate', n: 300 }, { item: 'rare', n: 20 }], seconds: 90, ...part('circuit') }),
  row({ id: 'coil', name: 'COIL', cost: [{ item: 'metal', n: 300 }, { item: 'rare', n: 40 }], seconds: 90, ...part('coil') }),
  // v5 sub-plan 2: the part the drive lacks; an outpost teaches it (game/Sites.ts).
  row({ id: 'core', name: 'CORE', cost: [{ item: 'circuit', n: 4 }], seconds: 120, ...part('core', false) }),
  // v5 sub-plan 4: a finished drone lies in the hold until it is set out (game/Drones.ts).
  row({
    id: 'drone',
    name: 'MINING DRONE',
    cost: [{ item: 'frame', n: 2 }, { item: 'circuit', n: 2 }, { item: 'coil', n: 1 }],
    seconds: 240,
    ...part('drone'),
    cap: MAX_DRONES,
  }),
  row({ id: 'cargo-bay', name: 'CARGO BAY', cost: [{ item: 'frame', n: 3 }], seconds: 180, ...thing('cargo-bay', 2) }),
  row({
    id: 'tank-section',
    name: 'TANK SECTION',
    cost: [{ item: 'frame', n: 3 }, { item: 'circuit', n: 1 }],
    seconds: 180,
    ...thing('tank-section', 2),
  }),
  row({
    id: 'beam-emitter',
    name: 'BEAM EMITTER',
    cost: [{ item: 'coil', n: 2 }, { item: 'circuit', n: 1 }],
    seconds: 240,
    ...thing('beam-emitter', 2),
  }),
  row({
    id: 'printer',
    name: 'PRINTER',
    cost: [{ item: 'frame', n: 4 }, { item: 'circuit', n: 2 }, { item: 'coil', n: 1 }],
    seconds: 300,
    ...thing('printer', 1),
  }),
  row({
    id: 'jump-drive',
    name: 'JUMP DRIVE',
    cost: [{ item: 'frame', n: 6 }, { item: 'coil', n: 4 }, { item: 'core', n: 1 }],
    seconds: 600,
    ...thing('jump-drive', 1),
  }),
]);

const BY_ID = new Map<string, Recipe>(RECIPES.map((r) => [r.id, r]));

/** The row for `id`. An id not in the table is a program error: it throws. */
export function recipe(id: RecipeId): Recipe {
  const r = BY_ID.get(id);
  if (!r) throw new Error(`no recipe ${JSON.stringify(id)}`);
  return r;
}

/** How much of `item` the recipe costs (0 when it is not in the price). */
export function priceOf(r: Recipe, item: Resource | PartId): number {
  let n = 0;
  for (const c of r.cost) if (c.item === item) n += c.n;
  return n;
}

/**
 * Prices a recipe had before, for builds a log or a WAL holds from then
 * (v5 sub-plan 2, S8). A `build-start` paid at today's price carries
 * `prices: 2`; one without it paid this price. A recipe not listed has only
 * ever had one price.
 */
export const FORMER_COST: Readonly<Partial<Record<PrintId, Recipe['cost']>>> = Object.freeze({
  'jump-drive': Object.freeze([{ item: 'frame', n: 6 }, { item: 'coil', n: 4 }, { item: 'circuit', n: 4 }] as const),
});

/** What a `build-start` paid: today's price with the stamp, the former one without. */
export function paidCost(a: { readonly recipe: PrintId; readonly prices?: 2 }): Recipe['cost'] {
  return a.prices === 2 ? recipe(a.recipe).cost : (FORMER_COST[a.recipe] ?? recipe(a.recipe).cost);
}

/** A part weighs what its raw price weighs (DESIGN-1 §5.4), the parts in it included. */
const PART_WEIGHT_KG: Readonly<Record<PartId, number>> = (() => {
  const rawKg = (id: PartId): number =>
    recipe(id).cost.reduce((s, c) => s + c.n * ((PART_IDS as readonly string[]).includes(c.item) ? rawKg(c.item as PartId) : 1), 0);
  return Object.freeze(Object.fromEntries(PART_IDS.map((p) => [p, rawKg(p)])) as Record<PartId, number>);
})();

/** What one part weighs, kg: FRAME 400, CIRCUIT 320, COIL 340, CORE 1,280, a MINING DRONE 1,780. */
export function partWeightKg(p: PartId): number {
  return PART_WEIGHT_KG[p];
}

/** Display names of every item a price can name. */
export const ITEM_NAME: Readonly<Record<Resource | PartId, string>> = Object.freeze({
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


/**
 * The price as one short line (≤ 24 characters): `400 METAL`,
 * `3 FRAME + 1 CIRCUIT`, `4 FRAME 2 CIRCUIT 1 COIL`; SILICATE is `SIL`; refine is `ICE → PROPELLANT`.
 */
export function costText(r: Recipe): string {
  if (r.id === 'refine') return 'ICE → PROPELLANT';
  const name = (item: Resource | PartId): string => (item === 'silicate' ? 'SIL' : ITEM_NAME[item]);
  return r.cost.map((c) => `${c.n} ${name(c.item)}`).join(r.cost.length >= 3 ? ' ' : ' + ');
}

/** The logbook key of the first jump drive's note (one entry, however often it comes). */
export const DRIVE_BUILT_KEY = 'drive:built';

/**
 * The logbook note a finished JUMP DRIVE writes, as a WAL recovery
 * (bootLoad's `mergeCritical`) writes it. It is word for word the note the
 * live path writes (registry's `build:finished` listener, kept literal there:
 * driveBuilt.registry.test.ts reads that source); change both together.
 */
export function driveBuiltNote(system: string, rangeLy: number): {
  readonly key: string;
  readonly kind: 'note';
  readonly system: string;
  readonly title: string;
  readonly body: string[];
} {
  return {
    key: DRIVE_BUILT_KEY,
    kind: 'note',
    system,
    title: 'JUMP DRIVE BUILT',
    body: [`built in ${system} · range ${Math.round(rangeLy)} ly`],
  };
}
