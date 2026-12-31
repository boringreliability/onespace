/**
 * What triggers a save now (v4 sub-plan 3, Task 5; DESIGN §5.2). Pure.
 *
 *  - `emergency`, `hidden`, `manual` and `leave` always save: the exit is paid
 *    for, a hidden tab may never come back, the pilot asked, nothing ticks
 *    where the pilot is going.
 *  - `landed`, `mined`, `jettison`, `build`, `site`, `scan` and `system` save only when at least
 *    AUTOSAVE_MIN_GAP_S have passed since the last save.
 *  - `interval` saves every AUTOSAVE_INTERVAL_S.
 *
 * `sinceLastS` is +Infinity before the first save. A broken clock (NaN or
 * negative) never adds an autosave; the always-reasons still save.
 */

export const AUTOSAVE_INTERVAL_S = 120;
export const AUTOSAVE_MIN_GAP_S = 5;

/**
 * `leave`: flight/map left for the Yard or the title (R14/R15) — always saves.
 * `jettison`: cargo thrown out on the resources screen — gapped, as `mined`.
 * `site` [v5]: something happened at a wreck or an outpost — gapped, as `mined`.
 * `drone` [v5]: a mine drone set out, collected from or packed down — gapped, as `mined`.
 * `scan` [v5]: a world scanned or landed on for the first time — gapped, as `mined`.
 * `build` [v5]: a build started or finished, or a part thrown out — gapped, as `mined`.
 */
export type SaveReason =
  | 'landed'
  | 'mined'
  | 'jettison'
  | 'build'
  | 'site'
  | 'drone'
  | 'scan'
  | 'emergency'
  | 'system'
  | 'interval'
  | 'hidden'
  | 'manual'
  | 'leave';

export function shouldAutosave(s: { sinceLastS: number; reason: SaveReason }): boolean {
  switch (s.reason) {
    case 'emergency':
    case 'hidden':
    case 'manual':
    case 'leave':
      return true;
    case 'interval':
      return s.sinceLastS >= AUTOSAVE_INTERVAL_S;
    case 'landed':
    case 'mined':
    case 'jettison':
    case 'build':
    case 'site':
    case 'drone':
    case 'scan':
    case 'system':
      return s.sinceLastS >= AUTOSAVE_MIN_GAP_S;
  }
}
