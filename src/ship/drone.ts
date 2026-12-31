/**
 * v5 sub-plan 4 — the mine drone: its numbers and what it does with time.
 *
 * Pure. A drone takes one resource from one rock at a time, straight into its
 * store; when the rock has no more it goes to the nearest rock of the same
 * field that does. The store and the rock's depletion always move together,
 * in `advance`, so whatever is saved between two calls adds up.
 *
 * The rocks come from the caller (`fieldRocks`, gen/belt.ts): they follow from
 * the system's id and seed alone, so a drone works in a system nobody is in.
 */

import type { AsteroidSpec, Resource } from '@/gen/belt';
import { MAX_DRONES } from './recipes';

/** What it takes, kg per second of play. */
export const DRONE_RATE_KG_S = 10;
export const DRONE_RARE_RATE_KG_S = 1;
/** What it holds before it stops, kg: three standard holds. */
export const DRONE_STORE_KG = 24_000;
/** Less than this of a resource is dust: no rock is chosen for it (as the ship's beam, MINE_MIN_KG). */
export const DRONE_MIN_KG = 0.5;
/** Below this, room is a full store and a rest is an empty rock. */
const EPS_KG = 1e-6;

/** `drone:<n>`, n from 1 to MAX_DRONES: the number the player knows it by. */
export const DRONE_ID = /^drone:[1-4]$/;

export function isDroneId(id: string | null): id is string {
  return id !== null && DRONE_ID.test(id);
}

/** The lowest free number, or null when all are out. */
export function freeDroneId(taken: readonly string[]): string | null {
  for (let n = 1; n <= MAX_DRONES; n++) if (!taken.includes(`drone:${n}`)) return `drone:${n}`;
  return null;
}

/** One drone at work, as the save keeps it (`world.drones`). */
export interface DroneRecord {
  id: string;
  system: { id: string; seed: number; name: string };
  /** The belt field, and the rock in it: the last one it worked when the field is empty. */
  field: number;
  rock: number;
  resource: Resource;
  storeKg: number;
}

/** `mining`: there is more to take; `full`: the store is; `empty`: no rock of the field has any left. */
export type DroneStatus = 'mining' | 'full' | 'empty';

/**
 * `drone:action`: what a drone did. `drone` is its state after it (a packed
 * drone's: as it was taken down). `mined` is what it took from the rocks since
 * its last action, `kg` what went from its store to the hold.
 */
export interface DroneAction {
  readonly act: 'place' | 'haul' | 'pack' | 'work';
  readonly drone: DroneRecord;
  readonly mined: ReadonlyArray<{ readonly id: string; readonly kg: number }>;
  readonly kg: number;
}

export interface RockBooks {
  /** What is gone from a rock, kg. */
  depleted(id: string, r: Resource): number;
  take(id: string, r: Resource, kg: number): void;
}

export function droneRate(r: Resource): number {
  return r === 'rare' ? DRONE_RARE_RATE_KG_S : DRONE_RATE_KG_S;
}

function left(a: AsteroidSpec | undefined, r: Resource, b: Pick<RockBooks, 'depleted'>): number {
  return a ? Math.max(0, a.composition[r] - b.depleted(a.id, r)) : 0;
}

/**
 * The rock it works next: its own to the last grain (so a yield does not depend
 * on how the time is cut up), else the nearest with more than dust; -1 for none.
 */
function rockFor(d: DroneRecord, rocks: readonly AsteroidSpec[], b: Pick<RockBooks, 'depleted'>): number {
  const own = rocks[d.rock];
  if (left(own, d.resource, b) > EPS_KG) return d.rock;
  const [x, y, z] = own?.offsetKm ?? [0, 0, 0];
  let best = -1;
  let bestKm = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rocks.length; i++) {
    const a = rocks[i]!;
    if (left(a, d.resource, b) < DRONE_MIN_KG) continue;
    const km = Math.hypot(a.offsetKm[0] - x, a.offsetKm[1] - y, a.offsetKm[2] - z);
    if (km < bestKm) {
      bestKm = km;
      best = i;
    }
  }
  return best;
}

export function droneStatus(d: DroneRecord, rocks: readonly AsteroidSpec[], b: Pick<RockBooks, 'depleted'>): DroneStatus {
  if (DRONE_STORE_KG - d.storeKg <= EPS_KG) return 'full';
  return rockFor(d, rocks, b) < 0 ? 'empty' : 'mining';
}

/**
 * `seconds` of play pass: moves the ore, and the drone when its rock runs out,
 * and says how it stands after. The same whether they come in one step or in
 * thousands (time compression, D2).
 */
export function advance(d: DroneRecord, rocks: readonly AsteroidSpec[], b: RockBooks, seconds: number): DroneStatus {
  const rate = droneRate(d.resource);
  let s = seconds;
  while (s > 0) {
    const room = DRONE_STORE_KG - d.storeKg;
    if (room <= EPS_KG) break;
    const at = rockFor(d, rocks, b);
    if (at < 0) break;
    d.rock = at;
    const rest = left(rocks[at], d.resource, b);
    const kg = Math.min(rate * s, rest, room);
    b.take(rocks[at]!.id, d.resource, kg);
    d.storeKg = kg === room ? DRONE_STORE_KG : d.storeKg + kg;
    s = kg === rate * s ? 0 : s - kg / rate;
  }
  return droneStatus(d, rocks, b);
}
