/**
 * v5 sub-plan 1, Task 10 (phase A) — the pause sheet names BUILD (DESIGN-1
 * §5.6; plan Task 10 Step 1). The resources screen has had a BUILD column
 * since Task 8, so the sheet's I line says so:
 *
 *   I — RESOURCES — HOLD, BEAM, BUILD, JETTISON
 *
 * The sheet still has 24 lines and gets no new key: BUILD is reached on the
 * same screen (← / →), not by a key of its own. With or without a jump drive
 * (Task 9 changed only the J line), the I line is the same.
 *
 * The approved assertions that pin the old text (pauseState.test.ts:603 and
 * the title at :675) are the plan's list; they move in their own commit.
 */

import { describe, expect, it } from 'vitest';

import { RESOURCES_KEY } from '@/core/Input';
import { NOTHING_INSTALLED, shipStats } from '@/ship/shipStats';
import { pauseControls } from './pauseState';

type Line = readonly [string, string];
type WithShip = (keys?: undefined, ship?: { readonly hasJumpDrive: boolean }) => ReadonlyArray<Line>;
const controls = (ship?: { readonly hasJumpDrive: boolean }): ReadonlyArray<Line> => (pauseControls as unknown as WithShip)(undefined, ship);

const BUILD_TEXT = 'RESOURCES — HOLD, BEAM, BUILD, JETTISON';
const OLD_TEXT = 'RESOURCES — HOLD, BEAM, JETTISON';
const NEW_SHIP = shipStats(NOTHING_INSTALLED, false);
const INHERITED = shipStats(NOTHING_INSTALLED, true);

/** The key column as the sheet has it today (Task 9), in order: 24 keys. */
const KEYS: readonly string[] = [
  'MOUSE · ARROWS',
  'Q / E',
  'W / S · WHEEL',
  'X',
  'A D · R F',
  'SHIFT · SPACE',
  'Z',
  'TAB',
  'K',
  'G',
  'T',
  'M',
  'J',
  'C',
  'V',
  'F2',
  'ESC',
  'L',
  ', / .',
  'B',
  'U',
  'N',
  'I',
  'H · 1 / 2 / 3',
];

describe('the pause sheet names BUILD on the resources line (plan 1, Task 10)', () => {
  it('Given the sheet, Then the I line reads RESOURCES — HOLD, BEAM, BUILD, JETTISON', () => {
    expect(RESOURCES_KEY).toBe('KeyI');
    expect(pauseControls().find(([k]) => k === 'I')).toEqual(['I', BUILD_TEXT]);
  });

  it('Given the sheet, Then the BUILD text stands on exactly one line and the old text on none', () => {
    const lines = pauseControls();
    expect(lines.filter(([, t]) => t === BUILD_TEXT)).toHaveLength(1);
    expect(lines.filter(([, t]) => t === OLD_TEXT)).toEqual([]);
  });

  it('Given a ship without a jump drive and one with an inherited drive, Then both sheets have the same I line', () => {
    expect(controls(NEW_SHIP).find(([k]) => k === 'I')).toEqual(['I', BUILD_TEXT]);
    expect(controls(INHERITED).find(([k]) => k === 'I')).toEqual(['I', BUILD_TEXT]);
  });

  it('Given the sheet, Then it still has 24 lines and no new key: the key column is the one it had, in the same order (lock)', () => {
    for (const lines of [pauseControls(), controls(NEW_SHIP), controls(INHERITED)]) {
      expect(lines).toHaveLength(24);
      expect(lines.map(([k]) => k)).toEqual(KEYS);
    }
  });

  it('Given the sheet, Then no line but I names RESOURCES (lock on the other 23)', () => {
    const lines = pauseControls();
    const others = lines.filter(([k]) => k !== 'I');
    expect(others).toHaveLength(23);
    for (const [k, t] of others) expect(t, `${k} — ${t}`).not.toMatch(/RESOURCES/);
  });
});
