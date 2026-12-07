/**
 * v4 sub-plan 6, Task 4 review fix (I-1) — which HUD blocks show over which
 * mode. Pure: the HUD applies it (ReviewGuard, registry.ts), tested in node.
 *
 * On the resources screen `hud`, `instruments` and `action-feed` sleep
 * (gating.ts), so the CARGO block and the MINE / REFINE / REPAIR rows would
 * stand still on what they said before the sheet opened — a CARGO 1 000 beside
 * the sheet's HOLD 0 after a jettison. DESIGN-6 §7.1: the sheet and the HUD
 * rows never say different things. So those two blocks are hidden while the
 * sheet is open; the log stays (the JETTISONED line is read there), and so does
 * the rest of the HUD (instruments, PROP's bar and %). PROP's Δv depends on
 * the hold's mass (`extraMassKg`, which only Universe's tick updates), so after
 * a jettison it would stand still behind the sheet on the old hold; v5 plan 1
 * task 9 hides it with CARGO (`deltaV`), and it shows again, current, when the
 * screen closes.
 * Whether the HUD shows at all is ReviewGuard's (`flightMode`), not this rule's.
 */

import type { BaseMode } from '@/core/Modes';

export interface HudBlocks {
  readonly cargo: boolean;
  readonly actions: boolean;
  /** PROP's Δv row (v5 plan 1 task 9). */
  readonly deltaV: boolean;
  readonly log: boolean;
}

const SHOWN: HudBlocks = Object.freeze({ cargo: true, actions: true, deltaV: true, log: true });
const UNDER_SHEET: HudBlocks = Object.freeze({ cargo: false, actions: false, deltaV: false, log: true });

/** The blocks shown over `base` (one of two frozen answers: nothing is allocated). */
export function hudBlocks(base: BaseMode): HudBlocks {
  return base === 'resources' ? UNDER_SHEET : SHOWN;
}
