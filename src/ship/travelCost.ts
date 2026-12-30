/**
 * v4 sub-plan 1 (propellant), Task 4 — what cruise and jumps cost.
 *
 * Pure: the price list and the till. Cruise pays for its spool and for each
 * frame's distance; MapMode pays for a jump before `warp.engage`; StarMap
 * shows the price (`jumpPropellantRow`) beside JUMP EST.
 */

import { bus } from '@/core/EventBus';
import { AU } from '@/gen/types';
import { PRICE_REFERENCE_KG, type Propellant } from './propellant';
import { applyBeacon, applyCannibalize } from './emergency';

export type PropellantAction =
  | { kind: 'cruise-spool' }
  | { kind: 'cruise-leg'; distanceKm: number }
  | { kind: 'jump'; distanceLy: number }
  /** `timesUsed`: cannibalizations so far (prices the loss); omitted = 0. */
  /** The tank only: the hold burns through `applyCargoAction('cannibalize-cargo')` (R19). */
  | { kind: 'cannibalize'; part: 'tank'; timesUsed?: number }
  | { kind: 'beacon' }
  /** A jump the warp rejected: its price goes back. */
  | { kind: 'jump-refund'; kg: number }
  /** A spool that never became cruise: its price goes back. */
  | { kind: 'spool-refund'; kg: number };

export interface ActionResult {
  ok: boolean;
  /** kg actually taken from the tank (for a refund: actually put back). */
  kg: number;
  /**
   * `capacity`: the tank cannot carry a cannibalization's loss; `not-empty`: only a
   * dry tank is cannibalized.
   */
  reason?: 'insufficient' | 'nothing-left' | 'capacity' | 'not-empty';
}

const JUMP_BASE = 0.04;
const JUMP_PER_LY = 0.004;
const JUMP_MAX = 0.3;
/** Spool price, fraction of capacity. */
const SPOOL_FRACTION = 0.005;
/** Cruise price, fraction of capacity per AU. */
const CRUISE_FRACTION_PER_AU = 0.01;

/** Fraction of capacity a jump costs: 0.04 + 0.004·ly, clamped to [0.04, 0.3] (D2). */
export function jumpPropellantFraction(distanceLy: number): number {
  const ly = Number.isFinite(distanceLy) ? distanceLy : 0;
  return Math.min(JUMP_MAX, Math.max(JUMP_BASE, JUMP_BASE + JUMP_PER_LY * ly));
}

/** kg to spool the cruise drive: 0.5 % of capacity. */
export function cruiseSpoolKg(capacityKg: number): number {
  return SPOOL_FRACTION * Math.max(0, capacityKg);
}

/** kg for `distanceKm` of cruise: 1 % of capacity per AU, linear. */
export function cruiseLegKg(distanceKm: number, capacityKg: number): number {
  if (!(distanceKm > 0)) return 0;
  return (CRUISE_FRACTION_PER_AU * Math.max(0, capacityKg) * distanceKm) / AU;
}

export function canAfford(p: Propellant, kg: number): boolean {
  return p.massKg >= kg;
}

/** All-or-nothing: pays `kg` in full, or takes nothing. */
function payAll(p: Propellant, kg: number): ActionResult {
  if (!canAfford(p, kg) || (kg > 0 && p.empty)) return { ok: false, kg: 0, reason: p.empty ? 'nothing-left' : 'insufficient' };
  return { ok: true, kg: p.consume(kg) };
}

/**
 * The one way the game changes the tank (P3): apply the named action and
 * announce it once on the bus (`propellant:action`), refused or not.
 *
 * `announce: false` is for cruise legs only: Cruise bills the tank every
 * frame but announces the leg once per segment (`announceAction`), so the
 * bus is not flooded at 60 Hz.
 */
export function applyAction(
  p: Propellant,
  a: PropellantAction,
  opts: { announce?: boolean } = {},
): ActionResult {
  const before = p.massKg;
  const r = apply(p, a);
  if (opts.announce !== false) announceAction(a, r, p.massKg - before);
  return r;
}

/**
 * [v4-save] R7: what a named action did to the tank, signed, from its kg. A
 * refund puts `kg` back; every other kind's `kg` is what it took. Cannibalize
 * and the beacon report kg 0 but change the tank: `applyAction` measures those.
 */
function namedDeltaKg(a: PropellantAction, r: ActionResult): number {
  if (!(r.kg > 0)) return 0;
  return a.kind === 'jump-refund' || a.kind === 'spool-refund' ? r.kg : -r.kg;
}

/**
 * The single `propellant:action` emit. `tankDeltaKg` is the tank's measured
 * change; a caller announcing a leg it billed silently (Cruise) omits it, and
 * the change is then the named kg (−kg spent).
 */
export function announceAction(a: PropellantAction, r: ActionResult, tankDeltaKg?: number): void {
  const d = tankDeltaKg !== undefined && Number.isFinite(tankDeltaKg) ? tankDeltaKg : namedDeltaKg(a, r);
  bus.emit('propellant:action', { action: a, ok: r.ok, kg: r.kg, tankDeltaKg: d });
}

/** A refund puts back up to `kg` (clamped to the free space); `kg` reports what fit. */
function refund(p: Propellant, kg: number): ActionResult {
  return { ok: true, kg: p.add(kg) };
}

function apply(p: Propellant, a: PropellantAction): ActionResult {
  switch (a.kind) {
    case 'jump-refund':
    case 'spool-refund':
      return refund(p, a.kg);
    case 'cruise-spool':
      // R17 / [v5] DESIGN-1 §5.2: prices are fractions of the fixed reference,
      // not of this tank — a bigger tank gives more jumps, not dearer ones.
      return payAll(p, cruiseSpoolKg(PRICE_REFERENCE_KG));
    case 'jump':
      return payAll(p, jumpPropellantFraction(a.distanceLy) * PRICE_REFERENCE_KG);
    case 'cruise-leg': {
      const bill = cruiseLegKg(a.distanceKm, PRICE_REFERENCE_KG);
      if (bill <= 0) return { ok: true, kg: 0 };
      const taken = p.consume(bill);
      return taken < bill ? { ok: false, kg: taken, reason: 'nothing-left' } : { ok: true, kg: taken };
    }
    case 'cannibalize':
      return applyCannibalize(p, a.timesUsed ?? 0);
    case 'beacon':
      return applyBeacon(p);
  }
}

export interface JumpPropellantRow {
  text: string;
  tone: 'normal' | 'warn';
  affordable: boolean;
}

/**
 * The chart's PROPELLANT row for a jump of `distanceLy`. The price is kg of
 * the fixed reference (R17, [v5] PRICE_REFERENCE_KG); it is SHOWN as a share of the CURRENT tank, the unit of
 * the HUD's tank %, so the two numbers compare directly after a cannibalization.
 */
/** kg a jump of `distanceLy` costs. */
export function jumpPropellantKg(distanceLy: number): number {
  return jumpPropellantFraction(distanceLy) * PRICE_REFERENCE_KG;
}

export function jumpPropellantRow(p: Propellant, distanceLy: number): JumpPropellantRow {
  const kg = jumpPropellantKg(distanceLy);
  const affordable = canAfford(p, kg);
  const cap = p.capacityKg;
  const shown = cap > 0 ? Math.round((kg / cap) * 100) : 0;
  return { text: `PROPELLANT ${shown} %`, tone: affordable ? 'normal' : 'warn', affordable };
}
