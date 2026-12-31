/**
 * v4 sub-plan 2, Task 2 — the hold and its named resource actions.
 *
 * Pure: no three.js. The hold changes only through `applyCargoAction`,
 * `applyBuildAction` [v5] (and the sanitizing `restore`); each announces its
 * event (`cargo:action`, `build:action`) exactly once per call, refusals
 * included. [v5] Parts lie in the hold and weigh what they cost (DESIGN-1
 * §5.4): they count in totalKg / freeKg and leave with the whole hold. The
 * tank is touched only through Propellant.consume/add/capacityLossFrac (its
 * size is set by the ship's fit, through setBaseCapacity).
 */

import { bus } from '@/core/EventBus';
import type { Resource } from '@/gen/belt';
import { PRICE_REFERENCE_KG, type Propellant } from './propellant';
import { firstMissing, isPartId, isPrintId } from './printRules';
import { FORMER_COST, PART_IDS, partWeightKg, priceOf, recipe, type PartId, type PrintId } from './recipes';
import { BASE_CARGO_CAPACITY_KG, wholeCount } from './shipStats';

export type { Resource } from '@/gen/belt';

/** Hold capacity of the standard probe, kg (the ship's fit adds to it: shipStats). */
export const CARGO_CAPACITY_KG = BASE_CARGO_CAPACITY_KG;
/** Fuel kg per kg of ice refined. */
export const REFINE_ICE_TO_FUEL = 0.8;
/** Materials one repair consumes, kg (the recipe table's repair row). */
export const REPAIR_METAL_KG = priceOf(recipe('repair'), 'metal');
export const REPAIR_SILICATE_KG = priceOf(recipe('repair'), 'silicate');
/** Tank capacity-loss fraction one repair restores. */
export const REPAIR_RESTORE_FRAC = 0.04;
/** kg one press of the resource screen's jettison throws out (one beam bite). */
export const JETTISON_STEP_KG = 250;
/** Least cargo worth burning for propellant, kg. */
export const CANNIBALIZE_CARGO_MIN_KG = 1_000;
/** Cargo cannibalization gives this share of the price reference (PRICE_REFERENCE_KG). */
const CANNIBALIZE_CARGO_FRAC = 0.03;

/** Below this many kg a hold counts as full, and a hold of ice as empty. */
export const CARGO_EPS_KG = 1e-6;
const EPS_KG = CARGO_EPS_KG;
/** Below this a capacity-loss fraction counts as zero. */
const EPS_LOSS = 1e-9;

const RESOURCES: readonly Resource[] = ['ice', 'metal', 'silicate', 'rare'];
/** Order in which a restored record is clamped to capacity. */
const RESTORE_ORDER: readonly Resource[] = ['ice', 'rare', 'metal', 'silicate'];

/** The hold's contents. Module-private: only the actions and `restore` write. */
const contents = new WeakMap<Cargo, Record<Resource, number>>();
/** [v5] The whole parts in the hold, by id. Same rule as `contents`. */
const partsHeld = new WeakMap<Cargo, Record<PartId, number>>();

/** Everything out: every resource and every part. */
function emptyHold(c: Cargo): void {
  for (const r of RESOURCES) take(c, r, c.kg(r));
  const p = partsHeld.get(c)!;
  for (const id of PART_IDS) p[id] = 0;
}

function put(c: Cargo, r: Resource, kg: number): void {
  contents.get(c)![r] += kg;
}
function take(c: Cargo, r: Resource, kg: number): void {
  const h = contents.get(c)!;
  // R18: snap at the source. A remainder below EPS_KG is float dust (e.g.
  // (x·0.8)/0.8 one ulp under x), not cargo: it would show as "ICE 0 KG".
  const left = h[r] - kg;
  h[r] = left < EPS_KG ? 0 : left;
}

export class Cargo {
  private capKg: number;

  constructor(capacityKg: number) {
    this.capKg = Number.isFinite(capacityKg) && capacityKg > 0 ? capacityKg : 0;
    contents.set(this, { ice: 0, metal: 0, silicate: 0, rare: 0 });
    partsHeld.set(this, { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
  }

  /** The hold's size, kg. Set by the ship's fit (setCapacity). */
  get capacityKg(): number {
    return this.capKg;
  }

  /**
   * [v5] Resize the hold. The contents are never touched: a hold that shrinks
   * below what it carries is simply full (freeKg 0) until it is emptied. A
   * size that is not finite and > 0 is ignored.
   */
  setCapacity(kg: number): void {
    if (!(Number.isFinite(kg) && kg > 0)) return;
    this.capKg = kg;
  }

  kg(r: Resource): number {
    return contents.get(this)![r];
  }

  get totalKg(): number {
    // A plain loop: Universe reads this every frame for the mass sync, and a
    // reduce would allocate its closure each call.
    const h = contents.get(this)!;
    let s = 0;
    for (let i = 0; i < RESOURCES.length; i++) s += h[RESOURCES[i]!];
    const p = partsHeld.get(this)!;
    let partsKg = 0;
    for (let i = 0; i < PART_IDS.length; i++) partsKg += p[PART_IDS[i]!] * partWeightKg(PART_IDS[i]!);
    // A hold without parts sums exactly as before [v5].
    return partsKg > 0 ? s + partsKg : s;
  }

  get freeKg(): number {
    return Math.max(0, this.capacityKg - this.totalKg);
  }

  /** A copy of the raw contents (no parts); later changes to the hold do not touch it. */
  snapshot(): Readonly<Record<Resource, number>> {
    return { ...contents.get(this)! };
  }

  /** [v5] Whole parts of one kind in the hold; an id that is not a part is 0. */
  parts(p: PartId): number {
    return isPartId(p) ? partsHeld.get(this)![p] : 0;
  }

  /** [v5] A copy of the parts; later changes to the hold do not touch it. */
  partsSnapshot(): Readonly<Record<PartId, number>> {
    return { ...partsHeld.get(this)! };
  }

  /**
   * Sets the contents from a saved record. [v5] Whole parts first, in PART_IDS
   * order, as many as there is room for (a count that is not an integer ≥ 0
   * is 0; only the three ids, own keys); no `parts` means none. Then the raw
   * resources: non-finite or negative amounts become 0, missing resources
   * are 0, and the total is clamped to what is left in the order ice, rare,
   * metal, silicate. Announces nothing.
   */
  restore(record: Partial<Record<Resource, number>>, parts?: Partial<Record<PartId, number>>): void {
    const h = contents.get(this)!;
    const held = partsHeld.get(this)!;
    let room = this.capacityKg;
    for (const id of PART_IDS) {
      const own = typeof parts === 'object' && parts !== null && Object.prototype.hasOwnProperty.call(parts, id);
      const want = own ? wholeCount((parts as Record<string, unknown>)[id]) : 0;
      const w = partWeightKg(id);
      const n = Math.min(want, Math.max(0, Math.floor(room / w)));
      held[id] = n;
      room -= n * w;
    }
    for (const r of RESTORE_ORDER) {
      const v = record[r];
      const clean = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
      const kg = Math.min(clean, room);
      h[r] = kg;
      room -= kg;
    }
  }
}

export type CargoAction =
  | { kind: 'mine'; asteroidId: string; resource: Resource; kg: number }
  | { kind: 'refine' }
  | { kind: 'repair' }
  | { kind: 'jettison-all' }
  | { kind: 'cannibalize-cargo' }
  /** Throw out up to `kg` of one resource; `kgOut` is what really left. */
  | { kind: 'jettison'; resource: Resource; kg: number };

export interface CargoResult {
  ok: boolean;
  kgIn: number;
  kgOut: number;
  fuelKg: number;
  restoredFrac: number;
  reason?:
    | 'hold-full'
    | 'nothing-to-refine'
    | 'tank-full'
    | 'insufficient'
    | 'nothing-to-repair'
    | 'empty'
    | 'not-empty'
    | 'no-tank'
    | 'invalid';
}

function result(ok: boolean, p: Partial<CargoResult> = {}): CargoResult {
  return { ok, kgIn: 0, kgOut: 0, fuelKg: 0, restoredFrac: 0, ...p };
}
const refuse = (reason: NonNullable<CargoResult['reason']>): CargoResult => result(false, { reason });

type Reason = NonNullable<CargoResult['reason']>;

/**
 * Why a refine would be refused right now, or null if it would run. The same
 * check `applyCargoAction` makes, so a caller can judge a key press without
 * applying (or announcing) anything.
 */
export function refineRefusal(cargo: Cargo, tank: Propellant | null): Reason | null {
  if (!tank) return 'no-tank';
  if (cargo.kg('ice') < EPS_KG) return 'nothing-to-refine';
  if (tank.capacityKg - tank.massKg <= 0) return 'tank-full';
  return null;
}

/** Why a repair would be refused right now, or null if it would run. */
export function repairRefusal(cargo: Cargo, tank: Propellant | null): Reason | null {
  if (!tank) return 'no-tank';
  if (tank.capacityLossFrac < EPS_LOSS) return 'nothing-to-repair';
  if (cargo.kg('metal') < REPAIR_METAL_KG || cargo.kg('silicate') < REPAIR_SILICATE_KG) return 'insufficient';
  return null;
}

function run(cargo: Cargo, tank: Propellant | null, a: CargoAction): CargoResult {
  switch (a.kind) {
    case 'mine': {
      if (!Number.isFinite(a.kg) || a.kg < 0) return refuse('invalid');
      if (cargo.freeKg < EPS_KG) return refuse('hold-full');
      const kg = Math.min(a.kg, cargo.freeKg);
      put(cargo, a.resource, kg);
      return result(true, { kgIn: kg });
    }
    case 'refine': {
      const no = refineRefusal(cargo, tank);
      if (no || !tank) return refuse(no ?? 'no-tank');
      const ice = cargo.kg('ice');
      const fuel = tank.add(ice * REFINE_ICE_TO_FUEL);
      let used = Math.min(ice, fuel / REFINE_ICE_TO_FUEL);
      // R18: dust left over is part of what was used.
      if (ice - used < EPS_KG) used = ice;
      take(cargo, 'ice', used);
      return result(true, { kgOut: used, fuelKg: fuel });
    }
    case 'repair': {
      const no = repairRefusal(cargo, tank);
      if (no || !tank) return refuse(no ?? 'no-tank');
      const before = tank.capacityLossFrac;
      const after = Math.max(0, before - REPAIR_RESTORE_FRAC);
      tank.capacityLossFrac = after;
      take(cargo, 'metal', REPAIR_METAL_KG);
      take(cargo, 'silicate', REPAIR_SILICATE_KG);
      return result(true, {
        kgOut: REPAIR_METAL_KG + REPAIR_SILICATE_KG,
        restoredFrac: before - after,
      });
    }
    case 'jettison-all': {
      const total = cargo.totalKg;
      if (total <= 0) return refuse('empty');
      emptyHold(cargo);
      return result(true, { kgOut: total });
    }
    case 'jettison': {
      // A whitelist of resources too: the action may come from outside (a save, a test).
      if (!RESOURCES.includes(a.resource) || !Number.isFinite(a.kg) || a.kg <= 0) return refuse('invalid');
      const held = cargo.kg(a.resource);
      if (held <= 0) return refuse('empty');
      let kg = Math.min(a.kg, held);
      // R18: dust left over leaves with it (take() snaps it to 0), so kgOut is what really left.
      if (held - kg < EPS_KG) kg = held;
      take(cargo, a.resource, kg);
      return result(true, { kgOut: kg });
    }
    case 'cannibalize-cargo': {
      const total = cargo.totalKg;
      if (!tank) return refuse('no-tank');
      if (total < CANNIBALIZE_CARGO_MIN_KG) return refuse('insufficient');
      if (!tank.empty) return refuse('not-empty');
      if (tank.capacityKg < EPS_KG) return refuse('tank-full');
      // Emergency: the whole hold burns even if the (damaged) tank takes less.
      // [v5] The gain follows the fixed reference, not this tank's size (DESIGN-1 §5.2).
      const fuel = tank.add(CANNIBALIZE_CARGO_FRAC * PRICE_REFERENCE_KG);
      emptyHold(cargo);
      return result(true, { kgOut: total, fuelKg: fuel });
    }
  }
}

/** Applies one named action to the hold (and tank); announces `cargo:action` once. */
export function applyCargoAction(
  cargo: Cargo,
  tank: Propellant | null,
  a: CargoAction,
): CargoResult {
  const r = run(cargo, tank, a);
  bus.emit('cargo:action', { action: a, result: r });
  return r;
}

// --- [v5] building (DESIGN-1 §5.5) -------------------------------------------

/**
 * What building does to the hold. Never a CargoAction: format 2 cannot hold
 * parts, so nothing a player can reach applies these before the save is
 * lifted (plan 1, Task 5).
 */
export type BuildAction =
  /** `prices: 2`: paid at today's price, where the recipe had another before (recipes.ts FORMER_COST). */
  | { kind: 'build-start'; recipe: PrintId; prices?: 2 }
  | { kind: 'build-finish'; recipe: PrintId }
  | { kind: 'jettison-part'; part: PartId; count: number };

export interface BuildResult {
  ok: boolean;
  /** Parts that left the ship (only jettison-part), and their kg. */
  partsOut: number;
  kgOut: number;
  reason?: 'unknown' | 'insufficient' | 'hold-full' | 'empty' | 'invalid';
}

function built(ok: boolean, p: Partial<BuildResult> = {}): BuildResult {
  return { ok, partsOut: 0, kgOut: 0, ...p };
}
const refuseBuild = (reason: NonNullable<BuildResult['reason']>): BuildResult => built(false, { reason });

/**
 * The rules only: whether the recipe is known, its cap and a free printer
 * belong to the printer (Task 4). Refusals in one order: unknown, invalid,
 * empty. The action may come from outside (a journal, a test): every field is
 * checked against a whitelist.
 */
function runBuild(cargo: Cargo, a: BuildAction): BuildResult {
  if (typeof a !== 'object' || a === null) return refuseBuild('unknown');
  switch (a.kind) {
    case 'build-start': {
      if (!isPrintId(a.recipe)) return refuseBuild('unknown');
      const cost = recipe(a.recipe).cost;
      // The whole price or nothing; the very comparison buildRefusal makes (printRules).
      if (firstMissing(cost, cargo) !== null) return refuseBuild('insufficient');
      const p = partsHeld.get(cargo)!;
      for (const c of cost) {
        if (isPartId(c.item)) p[c.item] -= c.n;
        else take(cargo, c.item, c.n);
      }
      return built(true);
    }
    case 'build-finish': {
      if (!isPrintId(a.recipe)) return refuseBuild('unknown');
      const r = recipe(a.recipe).result;
      // A thing is installed, not stowed: the hold is untouched.
      if (r.kind !== 'part') return built(true);
      if (cargo.freeKg < partWeightKg(r.part)) return refuseBuild('hold-full');
      partsHeld.get(cargo)![r.part] += 1;
      return built(true);
    }
    case 'jettison-part': {
      if (!isPartId(a.part)) return refuseBuild('unknown');
      if (!(Number.isInteger(a.count) && a.count >= 1)) return refuseBuild('invalid');
      const p = partsHeld.get(cargo)!;
      if (p[a.part] <= 0) return refuseBuild('empty');
      const n = Math.min(a.count, p[a.part]);
      p[a.part] -= n;
      return built(true, { partsOut: n, kgOut: n * partWeightKg(a.part) });
    }
    default:
      return refuseBuild('unknown');
  }
}

/** Applies one build action to the hold; announces `build:action` once (never `cargo:action`). */
export function applyBuildAction(cargo: Cargo, a: BuildAction): BuildResult {
  const r = runBuild(cargo, a);
  // Stamped here, once, so no caller can pay today's price and log the former one.
  const action: BuildAction = r.ok && a.kind === 'build-start' && FORMER_COST[a.recipe] ? { ...a, prices: 2 } : a;
  bus.emit('build:action', { action, result: r });
  return r;
}

/** What `parts` weigh, kg. */
export function partsKg(parts: Partial<Record<PartId, number>>): number {
  let kg = 0;
  for (const p of PART_IDS) kg += (parts[p] ?? 0) * partWeightKg(p);
  return kg;
}

/**
 * v5 sub-plan 2: stow parts found at a site — all of them, or none and false
 * when they do not fit. The site's own action announces it (game/Sites.ts).
 */
export function stowParts(cargo: Cargo, parts: Partial<Record<PartId, number>>): boolean {
  if (cargo.freeKg < partsKg(parts)) return false;
  const held = partsHeld.get(cargo)!;
  for (const p of PART_IDS) held[p] += wholeCount(parts[p]);
  return true;
}

/** v5 sub-plan 4: one part out of the hold, set out in space. False when there is none. Its own action announces it. */
export function takePart(cargo: Cargo, p: PartId): boolean {
  const held = partsHeld.get(cargo)!;
  if (!isPartId(p) || held[p] < 1) return false;
  held[p] -= 1;
  return true;
}

/** v5 sub-plan 4: raw kg into the hold, as much as there is room for; what went in. Its own action announces it. */
export function stowKg(cargo: Cargo, r: Resource, kg: number): number {
  if (!RESOURCES.includes(r) || !Number.isFinite(kg) || kg <= 0) return 0;
  const stowed = Math.min(kg, cargo.freeKg);
  put(cargo, r, stowed);
  return stowed;
}
