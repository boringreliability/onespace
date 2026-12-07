/**
 * v5 sub-plan 1 (stranded) — the ship owns its numbers (DESIGN-1 §5.2).
 *
 * One truth: what is installed, counted per thing. Every number the ship
 * flies with is derived from that count — the standard ship plus the sum of
 * what is installed — and is never stored beside it.
 *
 * Pure: imports only propellant.ts. Never cargo.ts, never anything under
 * src/game/ (import direction: propellant ← shipStats ← recipes ← printRules
 * ← cargo).
 */

import { PROBE_TANK_CAPACITY_KG } from './propellant';

/** Every thing the printer can install, in table order. */
export const THING_IDS = ['cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'] as const;
export type ThingId = (typeof THING_IDS)[number];

/** How many of each thing is installed. */
export type Installed = Readonly<Record<ThingId, number>>;

export const NOTHING_INSTALLED: Installed = Object.freeze({
  'cargo-bay': 0,
  'tank-section': 0,
  'beam-emitter': 0,
  printer: 0,
  'jump-drive': 0,
});

/** The standard ship's hold, kg. */
export const BASE_CARGO_CAPACITY_KG = 8_000;
/** The standard ship's printers. */
export const BASE_PRINTERS = 1;
/** The standard ship's extraction rate, kg/s. */
export const BASE_MINE_RATE_KG_S = 150;
/** Hold added by one CARGO BAY, kg. */
export const CARGO_BAY_KG = 4_000;
/** Tank base capacity added by one TANK SECTION, kg. */
export const TANK_SECTION_KG = 5_000;
/** Extraction rate added by one BEAM EMITTER, kg/s. */
export const BEAM_EMITTER_KG_S = 75;
/** Range of the drive a v4 save inherits: the whole chart, ly. */
export const INHERITED_JUMP_RANGE_LY = 140;
/** Range of a built JUMP DRIVE, ly. Measured in Task 6 and decided in D56; provisional until sub-plan 5. */
export const JUMP_DRIVE_RANGE_LY = 15;

export interface ShipStats {
  readonly tankBaseCapacityKg: number;
  readonly cargoCapacityKg: number;
  readonly mineRateKgS: number;
  readonly printers: number;
  readonly hasJumpDrive: boolean;
  readonly jumpRangeLy: number;
}

/**
 * The ship's numbers: the standard ship plus the sum of what is installed.
 * An inherited drive and a built one: the range is the larger (the inherited
 * one reaches the whole chart). Frozen: no holder can write to it.
 */
export function shipStats(installed: Installed, inheritedDrive: boolean): ShipStats {
  const built = installed['jump-drive'] > 0;
  const range = Math.max(inheritedDrive ? INHERITED_JUMP_RANGE_LY : 0, built ? JUMP_DRIVE_RANGE_LY : 0);
  return Object.freeze({
    tankBaseCapacityKg: PROBE_TANK_CAPACITY_KG + TANK_SECTION_KG * installed['tank-section'],
    cargoCapacityKg: BASE_CARGO_CAPACITY_KG + CARGO_BAY_KG * installed['cargo-bay'],
    mineRateKgS: BASE_MINE_RATE_KG_S + BEAM_EMITTER_KG_S * installed['beam-emitter'],
    printers: BASE_PRINTERS + installed.printer,
    hasJumpDrive: inheritedDrive || built,
    jumpRangeLy: range,
  });
}

/**
 * An integer ≥ 0, else 0. Strings, NaN, ±Infinity, booleans, fractions and
 * negatives all collapse to 0; −0 to 0. The one reading of a saved count
 * (ShipState's installed things, cargo.ts's parts).
 */
export function wholeCount(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
}

/** Today's ship: nothing installed, no inherited drive. */
export const DEFAULT_SHIP_STATS: ShipStats = shipStats(NOTHING_INSTALLED, false);
