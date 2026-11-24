/**
 * The play clock's rule, pure: play time is the simulated time of frames
 * spent in a playing mode. Unlike the orbit clock it never resets.
 */

import type { BaseMode } from '@/core/Modes';

/** The base modes in which the world is being played. */
export const PLAY_MODES: readonly BaseMode[] = ['flight'];

/** Seconds to add to the play clock for `simulatedSeconds` simulated in `base`. */
export function playAdvance(base: BaseMode, simulatedSeconds: number): number {
  if (!PLAY_MODES.includes(base)) return 0;
  return Number.isFinite(simulatedSeconds) && simulatedSeconds > 0 ? simulatedSeconds : 0;
}
