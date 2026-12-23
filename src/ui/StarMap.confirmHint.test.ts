/**
 * v5 sub-plan 1, Task 8 (phase A) — controller ledger item (Task 6 review
 * note): the chart's confirm column says `[ENTER] ENGAGE JUMP` beside
 * `NO DRIVE` / `OUT OF RANGE — n LY` (StarMap.ts, the `.acts` line). That
 * offers what the gate refuses — the chart and the log say different things
 * (DESIGN-6 §7.1).
 *
 * OUTSIDE THE BRIEF: Task 8's brief does not name StarMap.ts or a text for
 * this. Pinned here as behaviour only, for the owner to rule on:
 *   - assumed seam: `confirmHint(gate?: JumpGate): string`, exported from
 *     StarMap.ts — the words after `[ENTER]` in the confirm column;
 *   - no gate, or the gate says yes: `ENGAGE JUMP` (today's words);
 *   - the gate says no: the hint does not offer ENGAGE (its words are left
 *     open).
 * Reached through a cast, so typecheck stays clean.
 */

import { describe, expect, it } from 'vitest';

import * as StarMapModule from './StarMap';

type JumpGate = { ok: true } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string };

function confirmHint(gate?: JumpGate): string {
  const f = (StarMapModule as unknown as Record<string, unknown>)['confirmHint'];
  if (typeof f !== 'function') throw new Error('StarMap.ts does not export confirmHint yet');
  return (f as (g?: JumpGate) => string)(gate);
}

describe('the chart\'s confirm column does not offer a jump the gate refuses (ledger, outside the brief)', () => {
  it('Given no gate, Then the hint is ENGAGE JUMP, as today', () => {
    expect(confirmHint()).toBe('ENGAGE JUMP');
  });

  it('Given the gate says yes, Then the hint is ENGAGE JUMP', () => {
    expect(confirmHint({ ok: true })).toBe('ENGAGE JUMP');
  });

  it('Given no drive, Then the hint does not offer ENGAGE', () => {
    expect(confirmHint({ ok: false, reason: 'no-drive', text: 'NO JUMP DRIVE — PRINT ONE: I' })).not.toMatch(/ENGAGE/);
  });

  it('Given the system out of range, Then the hint does not offer ENGAGE', () => {
    expect(confirmHint({ ok: false, reason: 'out-of-range', text: 'OUT OF RANGE — 15 LY' })).not.toMatch(/ENGAGE/);
  });
});
