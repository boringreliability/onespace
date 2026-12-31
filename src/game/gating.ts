/**
 * The module → mode table (docs/v2/SHOWROOM.md §3, "Gating i Engine").
 *
 * Applied BY NAME after registration rather than written into each class, so
 * the modules themselves — several of them owned by other tracks — need no
 * edit, and the whole policy is readable in one place.
 *
 * Deviation from the SHOWROOM.md table, on purpose: the flight modules also
 * live in `map` and `review`, not in `flight` alone.
 *  - review: a `live` shot (`game-opening`, the HUD frames) wants the running
 *    game, and a non-live shot is already stood down by `shotOwnsScene()`
 *    inside each module. Gating them off in review would break the first and
 *    change nothing for the second.
 *  - map: v1's chart is a PAUSE (`Universe.paused`), and MapMode drives the
 *    StarMap from its own update. Nothing enters the `map` mode yet; when
 *    something does, it must find flight exactly as v1 left it.
 * So in v2-p2b the one mode that actually freezes flight is `yard` (plus
 * `title`/`boot`, which nothing boots into yet).
 *
 * Modules absent from the table are always on: log, audio, codex, sky (its
 * subject is hidden by the stage's isolation; its clock costs nothing), the
 * shot driver and the review guard (which owns HUD visibility per mode).
 */

import type { Mode } from '@/core/Modes';

// v2 merge: `boot` and `title` too. Engine.prewarm() steps one frame in
// `boot` so Universe acquires the home planet before programs are compiled —
// with Universe asleep there, the planet was never built. And the title screen
// sits over the LIVE opening frame (the world drifting behind the menu); with
// flight asleep it was a still image. Title owns the keyboard while shown, so
// the pilot behind it cannot be flown by accident.
const FLIGHT: readonly Mode[] = ['boot', 'title', 'flight', 'map', 'review'];
/** Player-facing flight aids: never over the title, the Yard or a shot. */
const PILOTING: readonly Mode[] = ['flight', 'map'];

export const MODULE_MODES: Readonly<Record<string, readonly Mode[]>> = {
  universe: FLIGHT,
  pilot: FLIGHT,
  traffic: FLIGHT,
  cruise: FLIGHT,
  scanner: FLIGHT,
  warp: FLIGHT,
  hud: FLIGHT,
  'map-mode': FLIGHT,
  'system-map': FLIGHT,
  showroom: ['yard', 'review'],
  yard: ['yard'],
  gallery: ['review'],
  // v2 phase 1 modules (merged after this table was written).
  targeting: FLIGHT,
  instruments: FLIGHT,
  hints: PILOTING,
  pause: ['flight'],
  recovery: PILOTING,
  // v2 phase 4.
  autopilot: PILOTING,
  'time-compression': PILOTING,
  // v4 sub-plan 1: the emergency exit (keys only in flight; never mid-chart).
  emergency: ['flight'],
  // v4 sub-plan 2: the belt's queries follow the flight (Targeting reads them).
  belt: FLIGHT,
  // v5 sub-plan 2: which wrecks and outposts are known, and how they look.
  sites: FLIGHT,
  'site-models': FLIGHT,
  // v5 sub-plan 4: the mine drones work whenever play time passes (it passes only in flight).
  drones: FLIGHT,
  // v4 sub-plan 2: B/U/N only in flight (never mid-chart); leaving flight aborts.
  mining: ['flight'],
  // v4 sub-plan 5: the HUD's action rows read Mining every frame, so the feed
  // sleeps exactly when Mining does (a sleeping Mining's status is stale).
  'action-feed': ['flight'],
  // v4 sub-plan 5: the beam is drawn from Mining's operations, so it sleeps
  // exactly when Mining does (leaving flight drops every beam at once).
  'mining-beams': ['flight'],
  // v4 sub-plan 3: SaveGame's TICK (the interval and the gapped landing / mine /
  // system triggers) runs only while piloting. The event-driven saves are not
  // gated by this table: hidden, pagehide and SAVE also write in the Yard (the
  // tank stays attached, R14), and leaving flight/map for the Yard or the title
  // flushes one ('leave'). SaveGame itself refuses the title and a hull without a tank.
  save: PILOTING,
  // v4 sub-plan 6: the resources screen. It ticks in flight to hear I (the
  // 'resources' action) and on its own screen; everything that moves the world
  // sleeps there, so the world stands still while the hold is open.
  resources: ['flight', 'resources'],
  // v5 sub-plan 1: the printer counts on playSeconds, which stands still
  // outside flight; ticking only in flight is the same clock, settled there.
  printer: ['flight'],
};

/**
 * Stamp `activeIn` onto registered modules. `GameModule.activeIn` is readonly
 * to everyone else; this is the one writer, run once at boot.
 */
export function applyGating(modules: Iterable<{ readonly name: string; readonly activeIn?: readonly Mode[] }>): void {
  for (const m of modules) {
    const on = MODULE_MODES[m.name];
    if (on) (m as { activeIn?: readonly Mode[] }).activeIn = on;
  }
}
