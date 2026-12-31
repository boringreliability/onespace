/**
 * Recompute the ship from its action log (v4 sub-plan 3, ruling R8).
 *
 * Pure: `replay(initial, actions)` returns a new state and never touches its
 * inputs. It is the oracle for the log — the tank (mass and capacity loss),
 * the hold, the depletion per asteroid and the emergency counts the live game
 * reached must all come back out of it — and the reason a checkpoint carries
 * NET effects: replaying [checkpoint, …rest] equals replaying the full log.
 *
 * Rules, per entry:
 *  - propellant: the tank moves by `tankDeltaKg` (refused entries too — a leg
 *    that ran dry took what it took); an ok tank cannibalization adds
 *    `cannibalizeLossFrac(timesUsed)` to the capacity loss;
 *  - thrust: the tank falls by its kg;
 *  - cargo: a mine adds `kgIn`; a refine takes `kgOut` ice and adds `fuelKg` to
 *    the tank; a repair takes 600 kg metal + 400 kg silicate and lowers the
 *    loss by `restoredFrac`; a jettison-all empties the hold; a jettison of
 *    one resource takes its `kgOut` (what really left, not the kg asked for);
 *    a cargo cannibalization empties the hold and adds `fuelKg` to the tank;
 *  - mined: the asteroid's depletion grows;
 *  - emergency: counted by kind;
 *  - build (format 3; only ok entries count): a build-start opens a build
 *    of its recipe and its price leaves — raw resources from the hold (and
 *    into `buildSpentKg`), parts from `parts`; a build-finish closes one and
 *    puts its part in `parts` or its thing in `installed`; a jettison-part
 *    takes its `partsOut`. A cargo jettison-all or cannibalization empties
 *    the parts too; its `kgOut` (the whole hold, parts included) is never
 *    subtracted from anything;
 *  - site (format 4): the parts found there go in the hold;
 *  - drone (format 6): what it took from the rocks since its last entry; a haul adds `kg` to the
 *    hold, a place takes the drone out of the parts, a pack puts it back;
 *  - checkpoint: its net effects are added (`build`: absent = zero).
 *
 * Nothing is clamped: the deltas were measured on the real tank and hold.
 */

import type { Resource } from '@/gen/belt';
import { REPAIR_METAL_KG, REPAIR_SILICATE_KG } from '@/ship/cargo';
import { cannibalizeLossFrac } from '@/ship/emergency';
import { PART_IDS, PRINT_IDS, paidCost, recipe, type PartId, type PrintId } from '@/ship/recipes';
import { THING_IDS, type ThingId } from '@/ship/shipStats';
import type { ActionEntry } from './schema';

/** [v5] What building did: the parts, the things, the open builds and the raw kg paid. */
export interface BuildBooks {
  parts: Record<PartId, number>;
  installed: Record<ThingId, number>;
  /** Open builds per print id (started and not finished). */
  building: Record<PrintId, number>;
  /** Raw resources build-starts paid, kg. */
  buildSpentKg: Record<Resource, number>;
}

export interface ReplayState extends Partial<BuildBooks> {
  tank: { massKg: number; capacityLossFrac: number };
  cargo: Record<Resource, number>;
  /**
   * kg taken per asteroid id, per resource. R25 I1: a null-prototype map, so
   * no key (not even "__proto__") can reach Object.prototype.
   */
  depletion: Record<string, Record<Resource, number>>;
  emergency: { cannibalize: number; cannibalizeCargo: number; beacon: number };
}

/**
 * A replay state with its build books. A state without them has seen no
 * building: the books are opened (at zero) by the first entry that needs
 * them, so a log of formats 1 and 2 replays to exactly the state it always did.
 */
export type FullReplayState = ReplayState & BuildBooks;

const RESOURCES: readonly Resource[] = ['ice', 'metal', 'silicate', 'rare'];

function perResource(): Record<Resource, number> {
  return { ice: 0, metal: 0, silicate: 0, rare: 0 };
}

function zerosOf<K extends string>(ids: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const id of ids) out[id] = 0;
  return out;
}

/** `src`'s value for each id (missing: 0); a fresh object. */
function copyOf<K extends string>(ids: readonly K[], src: Partial<Record<K, number>> | undefined): Record<K, number> {
  const out = zerosOf(ids);
  if (src) for (const id of ids) if (Object.prototype.hasOwnProperty.call(src, id)) out[id] = src[id] ?? 0;
  return out;
}

/** An empty depletion map without a prototype (R25 I1). */
function depletionMap(): ReplayState['depletion'] {
  return Object.create(null) as ReplayState['depletion'];
}

/** Nothing at all: the start a checkpoint's net effects are measured from. */
export function zeroState(): FullReplayState {
  return {
    tank: { massKg: 0, capacityLossFrac: 0 },
    cargo: perResource(),
    depletion: depletionMap(),
    emergency: { cannibalize: 0, cannibalizeCargo: 0, beacon: 0 },
    parts: zerosOf(PART_IDS),
    installed: zerosOf(THING_IDS),
    building: zerosOf(PRINT_IDS),
    buildSpentKg: perResource(),
  };
}

function copyState(s: ReplayState): ReplayState {
  const depletion = depletionMap();
  for (const [id, d] of Object.entries(s.depletion)) depletion[id] = { ...d };
  const out: ReplayState = {
    tank: { ...s.tank },
    cargo: { ...s.cargo },
    depletion,
    emergency: { ...s.emergency },
  };
  // [v5] The build books ride only when the initial state has them (see FullReplayState).
  if (s.parts) out.parts = copyOf(PART_IDS, s.parts);
  if (s.installed) out.installed = copyOf(THING_IDS, s.installed);
  if (s.building) out.building = copyOf(PRINT_IDS, s.building);
  if (s.buildSpentKg) out.buildSpentKg = copyOf(RESOURCES, s.buildSpentKg);
  return out;
}

/** `s` with every build book open (missing ones at zero), in place. */
function books(s: ReplayState): FullReplayState {
  s.parts ??= zerosOf(PART_IDS);
  s.installed ??= zerosOf(THING_IDS);
  s.building ??= zerosOf(PRINT_IDS);
  s.buildSpentKg ??= perResource();
  return s as FullReplayState;
}

/** Everything out of the hold: the raw resources and [v5] the parts (if the books are open). */
function emptyHold(s: ReplayState): void {
  for (const r of RESOURCES) s.cargo[r] = 0;
  if (s.parts) for (const p of PART_IDS) s.parts[p] = 0;
}

function isPartId(item: string): item is PartId {
  return (PART_IDS as readonly string[]).includes(item);
}

function deplete(s: ReplayState, id: string): Record<Resource, number> {
  // An initial state from outside may be a plain object: own keys only.
  let d = Object.prototype.hasOwnProperty.call(s.depletion, id) ? s.depletion[id] : undefined;
  if (!d) {
    d = perResource();
    // defineProperty, not `=`: on a plain object `["__proto__"] =` would set its prototype.
    Object.defineProperty(s.depletion, id, { value: d, writable: true, enumerable: true, configurable: true });
  }
  return d;
}

/** Apply one entry to `s`, in place. */
export function applyEntry(s: ReplayState, e: ActionEntry): void {
  switch (e.source) {
    case 'propellant': {
      s.tank.massKg += e.payload.tankDeltaKg;
      const a = e.payload.action;
      if (a.kind === 'cannibalize' && e.payload.ok) s.tank.capacityLossFrac += cannibalizeLossFrac(a.timesUsed ?? 0);
      break;
    }
    case 'thrust':
      s.tank.massKg -= e.payload.kg;
      break;
    case 'cargo': {
      const { action: a, result: r } = e.payload;
      if (!r.ok) break;
      switch (a.kind) {
        case 'mine':
          s.cargo[a.resource] += r.kgIn;
          break;
        case 'refine':
          s.cargo.ice -= r.kgOut;
          s.tank.massKg += r.fuelKg;
          break;
        case 'repair':
          s.cargo.metal -= REPAIR_METAL_KG;
          s.cargo.silicate -= REPAIR_SILICATE_KG;
          s.tank.capacityLossFrac -= r.restoredFrac;
          break;
        case 'jettison-all':
          emptyHold(s);
          break;
        case 'cannibalize-cargo':
          emptyHold(s);
          s.tank.massKg += r.fuelKg;
          break;
        case 'jettison':
          s.cargo[a.resource] -= r.kgOut;
          break;
        default: {
          // R3: a cargo kind without a case here is a type error, not silently lost cargo.
          const unknownKind: never = a;
          void unknownKind;
        }
      }
      break;
    }
    case 'build': {
      const { action: a, result: r } = e.payload;
      if (!r.ok) break;
      const b = books(s);
      switch (a.kind) {
        case 'build-start':
          b.building[a.recipe] += 1;
          for (const c of paidCost(a)) {
            if (isPartId(c.item)) {
              b.parts[c.item] -= c.n;
            } else {
              b.cargo[c.item] -= c.n;
              b.buildSpentKg[c.item] += c.n;
            }
          }
          break;
        case 'build-finish': {
          b.building[a.recipe] -= 1;
          const out = recipe(a.recipe).result;
          if (out.kind === 'part') b.parts[out.part] += 1;
          else if (out.kind === 'thing') b.installed[out.thing] += 1;
          break;
        }
        case 'jettison-part':
          b.parts[a.part] -= r.partsOut;
          break;
        default: {
          // A build kind without a case here is a type error, not silently lost parts.
          const unknownKind: never = a;
          void unknownKind;
        }
      }
      break;
    }
    case 'site': {
      // The marks are the world's (`world.sites`); only the parts move the ship.
      const b = books(s);
      for (const id of PART_IDS) b.parts[id] += e.payload.partsIn[id];
      break;
    }
    case 'drone': {
      // What it took leaves the rocks; its store is the world's (`world.drones`), the hold's share and the part are the ship's.
      const { act, drone, mined, kg } = e.payload;
      for (const m of mined) deplete(s, m.id)[drone.resource] += m.kg;
      if (act === 'haul') s.cargo[drone.resource] += kg;
      if (act === 'place') books(s).parts.drone -= 1;
      if (act === 'pack') books(s).parts.drone += 1;
      break;
    }
    case 'mined':
      deplete(s, e.payload.id)[e.payload.resource] += e.payload.kg;
      break;
    case 'emergency':
      if (e.payload.kind === 'cannibalize') s.emergency.cannibalize++;
      else if (e.payload.kind === 'cannibalize-cargo') s.emergency.cannibalizeCargo++;
      else s.emergency.beacon++;
      break;
    case 'checkpoint': {
      const p = e.payload;
      s.tank.massKg += p.tankNetKg;
      s.tank.capacityLossFrac += p.capacityLossNetFrac;
      for (const r of RESOURCES) s.cargo[r] += p.cargoNetKg[r];
      for (const [id, kg] of Object.entries(p.minedByAsteroid)) {
        const d = deplete(s, id);
        for (const r of RESOURCES) d[r] += kg[r];
      }
      s.emergency.cannibalize += p.emergency.cannibalize;
      s.emergency.cannibalizeCargo += p.emergency.cannibalizeCargo;
      s.emergency.beacon += p.emergency.beacon;
      if (p.build) {
        const b = books(s);
        for (const id of PART_IDS) b.parts[id] += p.build.partsNet[id];
        for (const id of THING_IDS) b.installed[id] += p.build.installedNet[id];
        for (const id of PRINT_IDS) b.building[id] += p.build.buildingNet[id];
        for (const r of RESOURCES) b.buildSpentKg[r] += p.build.spentKg[r];
      }
      break;
    }
    default: {
      // A source without a case here is a type error.
      const unknownSource: never = e;
      void unknownSource;
    }
  }
}

export function replay(initial: FullReplayState, actions: readonly ActionEntry[]): FullReplayState;
export function replay(initial: ReplayState, actions: readonly ActionEntry[]): ReplayState;
export function replay(initial: ReplayState, actions: readonly ActionEntry[]): ReplayState {
  const s = copyState(initial);
  for (const e of actions) applyEntry(s, e);
  return s;
}
