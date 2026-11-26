/**
 * v5 sub-plan 1, Task 9 (phase A) — PROP's Δv hides behind the resources sheet
 * with CARGO (DESIGN-1 §5.9 item 2): the HUD sleeps while the sheet is open, so
 * a jettison left a stale Δv beside the sheet.
 *
 * Assumed surface, for the owner's approval (plan 1, Task 9 Interfaces):
 *
 *   interface HudBlocks { …; readonly deltaV: boolean }   // false behind the sheet
 *   Hud.setBlocks hides PROP's Δv row with the class the other blocks use (os-behind).
 *
 * The approved `toEqual`s in hudBlocks.test.ts:62 and :67 gain `deltaV` in
 * phase B (the plan's list); they are not edited here. The DOM write does not
 * run in node (the HUD needs a DOM): that `setBlocks` applies `deltaV` to the
 * Δv row is pinned by a scan, as hudBlocks.test.ts pins that the HUD applies
 * the rule at all.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { BaseMode } from '@/core/Modes';
import { hudBlocks } from './hudBlocks';

const deltaV = (base: BaseMode): unknown => (hudBlocks(base) as unknown as Record<string, unknown>)['deltaV'];

describe('HudBlocks.deltaV (plan 1, Task 9)', () => {
  it('Given the resources screen open, Then deltaV is false (PROP\'s Δv is hidden with CARGO)', () => {
    expect(deltaV('resources')).toBe(false);
  });

  for (const base of ['flight', 'map', 'review'] as const) {
    it(`Given ${base}, Then deltaV is true`, () => {
      expect(deltaV(base)).toBe(true);
    });
  }

  it('Given the resources screen open, Then the other blocks are as before: CARGO and the action rows hidden, the log shown', () => {
    const b = hudBlocks('resources');
    expect([b.cargo, b.actions, b.log]).toEqual([false, false, true]);
  });
});

describe('Hud.setBlocks applies deltaV to the Δv row (source, plan 1, Task 9)', () => {
  const src = readFileSync(fileURLToPath(new URL('./Hud.ts', import.meta.url)), 'utf8');
  const start = src.indexOf('setBlocks(b: HudBlocks)');
  const body = start < 0 ? '' : src.slice(start, src.indexOf('\n  /**', start));

  it('Given Hud.ts, Then setBlocks toggles os-behind on one element by !b.deltaV — the class CARGO, the action rows and the log use', () => {
    expect(start, 'Hud.setBlocks(b: HudBlocks)').toBeGreaterThanOrEqual(0);
    expect(body).toMatch(/this\.\w+\.classList\.toggle\('os-behind',\s*!b\.cargo\)/); // the scan works
    expect(body).toMatch(/this\.\w+\.classList\.toggle\('os-behind',\s*!b\.deltaV\)/);
  });

  it("Given Hud.ts, Then the element setBlocks hides for deltaV is the PROP block's Δv row (os-prop-dv)", () => {
    const m = /this\.(\w+)\.classList\.toggle\('os-behind',\s*!b\.deltaV\)/.exec(body);
    expect(m, 'setBlocks toggles os-behind by !b.deltaV').not.toBeNull();
    const field = m![1]!;
    // Assigned the Δv row: `this.X = dvRow` (dvRow = el('div', 'os-prop-dv', …)) or `this.X = el('div', 'os-prop-dv', …)`.
    const direct = new RegExp(`this\\.${field}\\s*=\\s*el\\(\\s*'div',\\s*'os-prop-dv'`).test(src);
    const viaRow = new RegExp(`this\\.${field}\\s*=\\s*dvRow\\b`).test(src) && /\bdvRow\s*=\s*el\(\s*'div',\s*'os-prop-dv'/.test(src);
    expect(direct || viaRow, `this.${field} must be the os-prop-dv element`).toBe(true);
  });
});
