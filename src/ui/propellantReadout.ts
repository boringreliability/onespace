/**
 * v4 sub-plan 1 (propellant), Task 5 — what the HUD says about the tank, and
 * the numbers the autopilot checks before a landing. Pure: no DOM, no bus.
 */

import type { FlightModel } from '@/ship/FlightModel';
import { EXHAUST_VELOCITY_KMS } from '@/ship/propellant';

export type PropellantTone = 'normal' | 'caution' | 'warning';
export type AutoLandVerdict = 'go' | 'marginal' | 'refuse';

/** Below this fraction the tank reads caution. */
export const PROPELLANT_CAUTION = 0.25;
/** Below this fraction the tank reads warning. */
export const PROPELLANT_WARNING = 0.1;

/**
 * Loss factor on the ideal landing Δv (ruling R14). The real auto-land burns
 * far more than the orbit speed: gravity, drag and hover losses are drawn per
 * substep. Calibrated against the measured full-tank auto-land from the
 * opening orbit at Remit (≈ 1395 kg): 14 gives ≈ 1830 kg, ~25 % margin.
 * Pinned by `propellantReadout.test.ts` (the estimate is conservative).
 */
export const AUTOLAND_DV_FACTOR = 14;
/** The FINAL-segment hover allowance, km/s. */
export const AUTOLAND_HOVER_DV_KMS = 0.2;

export function propellantTone(fraction: number): PropellantTone {
  if (!(fraction >= PROPELLANT_WARNING)) return 'warning'; // NaN reads warning
  if (fraction <= PROPELLANT_CAUTION) return 'caution';
  return 'normal';
}

/**
 * Conservative propellant for an auto-land from the current state, kg:
 * Δv = AUTOLAND_DV_FACTOR · (|v rel. parent| + hover), then the rocket
 * equation on the current total mass (dry = the hull's config.mass): m0 · (1 − exp(−Δv/ve)).
 */
export function landingEstimateKg(flight: FlightModel): number {
  const dv = AUTOLAND_DV_FACTOR * (flight.velocity.length() + AUTOLAND_HOVER_DV_KMS);
  const m0 = flight.config.mass + (flight.propellant?.massKg ?? 0) + Math.max(0, flight.extraMassKg);
  return m0 * (1 - Math.exp(-dv / EXHAUST_VELOCITY_KMS));
}

/** The braking a site landing plans its speed on, km/s² (half the probe's; ship/autopilot.ts). */
const SITE_PLAN_KMS2 = 0.125;
/** Loss factor on a site landing's two legs, down and round. Fitted to 24 measured legs (1.1–7.5 radii, 690–3 482 km). */
const SITE_DV_FACTOR = 3.5;

/**
 * [v5] As `landingEstimateKg`, for a landing at a place `angleRad` round the
 * world: the speed each leg reaches grows with the root of its length.
 * Pinned by ship/siteLanding.test.ts: never under what a leg used, never over twice.
 */
export function siteLandingEstimateKg(flight: FlightModel, radiusKm: number, angleRad: number): number {
  const down = Math.max(0, flight.position.length() - radiusKm);
  const round = radiusKm * Math.max(0, angleRad);
  const dv = SITE_DV_FACTOR * (Math.sqrt(SITE_PLAN_KMS2 * down) + Math.sqrt(SITE_PLAN_KMS2 * round));
  const m0 = flight.config.mass + (flight.propellant?.massKg ?? 0) + Math.max(0, flight.extraMassKg);
  return Math.max(landingEstimateKg(flight), m0 * (1 - Math.exp(-dv / EXHAUST_VELOCITY_KMS)));
}

export function autoLandVerdict(have: number, need: number): AutoLandVerdict {
  if (have >= need) return 'go';
  if (have >= 0.5 * need) return 'marginal';
  return 'refuse';
}

/** A starved engine delivers nothing: the throttle readout shows 0. */
export function effectiveThrottle(throttle: number, starved: boolean): number {
  return starved ? 0 : throttle;
}
