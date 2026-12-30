/**
 * [v5] The one jump gate (DESIGN-1 §3): the single answer to "may this ship
 * jump there?", asked by `J`, the chart's Enter and `MapMode.jump`.
 *
 * Without a drive nothing is in reach. With one, a system is in reach when it
 * is among the `ALWAYS_IN_RANGE` nearest (so a short drive never strands a
 * ship) or no farther than the drive's range (give or take
 * RANGE_EPSILON_LY of float dust). Pure: no DOM, no state.
 */

import { RESOURCES_KEY } from '@/core/Input';

type Vec3 = readonly [number, number, number];

/** [v5-1b] Says what is missing and where to get it; the key is the key map's. */
export const NO_JUMP_DRIVE_TEXT = `NO JUMP DRIVE — PRINT ONE: ${RESOURCES_KEY.replace(/^Key/, '')}`;
/** The chart's cost cell for a hull without a drive. */
export const NO_DRIVE_CELL_TEXT = 'NO DRIVE';
/** How many of the nearest systems a drive always reaches, whatever its range. */
export const ALWAYS_IN_RANGE = 3;

/**
 * Final review M3: float dust at the range's edge, ly. The distance is a
 * `Math.hypot`, the chart keeps a system by `d² ≤ r²`; for a system on the
 * edge the two can differ in the last bit (140.00000000000003 against 140).
 * A distance this little over the range still counts as in range — for every
 * drive, inherited or built. Far below anything a player could see (the chart
 * shows 0.01 ly at most), and far below a real overshoot (+0.001 ly is refused).
 */
export const RANGE_EPSILON_LY = 1e-6;

export function outOfRangeText(rangeLy: number): string {
  return `OUT OF RANGE — ${Math.round(rangeLy)} LY`;
}

/** [v5] Sub-plan 3 (K6): the tank gets the ship there and not back; the first Enter only asks. */
export const NO_RETURN_FUEL_TEXT = 'NO RETURN FUEL';
export const NO_RETURN_FUEL_AGAIN_TEXT = 'NO RETURN FUEL — PRESS AGAIN TO JUMP';

/** A jump that may be made, but not without being asked twice. `asked`: it has been, the next one jumps. */
export interface JumpWarning {
  readonly text: string;
  readonly asked: boolean;
}

/**
 * Would the ship arrive without the fuel for the same jump back? False when it
 * cannot pay for the jump at all: that is a refusal, not a warning.
 */
export function noReturnFuel(tankKg: number, jumpKg: number): boolean {
  return tankKg >= jumpKg && tankKg < 2 * jumpKg;
}

export type JumpGate = { ok: true; warning?: JumpWarning } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string };

export interface JumpGateInput {
  readonly hasJumpDrive: boolean;
  readonly rangeLy: number;
  readonly distanceLy: number;
  readonly systemId: string | null;
  readonly nearest: readonly string[];
}

/**
 * The distance of a jump from `from` to `to`, in ly: the one measure the
 * chart shows and the gate (MapMode.jump) judges, so the two never disagree
 * (Task 6 review M2). Allocation-free.
 */
export function jumpDistanceLy(from: Vec3, to: Vec3): number {
  return Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
}

const isFiniteVec = (p: Vec3): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);

/**
 * The ids of the `n` charted systems nearest to `origin`, nearest first; the
 * system with `originId` does not count (null excludes nothing). A tie is
 * settled by id. Systems with a position that is not finite are skipped; the
 * input is not changed.
 */
export function nearestSystemIds(
  charted: ReadonlyArray<{ readonly id: string; readonly position: Vec3 }>,
  origin: Vec3,
  originId: string | null,
  n: number = ALWAYS_IN_RANGE,
): string[] {
  if (!(n > 0) || !isFiniteVec(origin)) return [];
  const ranked: Array<{ id: string; d2: number }> = [];
  for (const s of charted) {
    if (originId !== null && s.id === originId) continue;
    if (!isFiniteVec(s.position)) continue;
    const dx = s.position[0] - origin[0];
    const dy = s.position[1] - origin[1];
    const dz = s.position[2] - origin[2];
    ranked.push({ id: s.id, d2: dx * dx + dy * dy + dz * dz });
  }
  ranked.sort((a, b) => a.d2 - b.d2 || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return ranked.slice(0, Math.floor(n)).map((r) => r.id);
}

export function jumpGate(i: JumpGateInput): JumpGate {
  if (!i.hasJumpDrive) return { ok: false, reason: 'no-drive', text: NO_JUMP_DRIVE_TEXT };
  if (i.systemId !== null && i.nearest.includes(i.systemId)) return { ok: true };
  // A distance or range that is not a finite number ≥ 0 reaches nothing beyond the nearest.
  const d = i.distanceLy;
  if (Number.isFinite(d) && d >= 0 && Number.isFinite(i.rangeLy) && d <= i.rangeLy + RANGE_EPSILON_LY) return { ok: true };
  return { ok: false, reason: 'out-of-range', text: outOfRangeText(i.rangeLy) };
}
