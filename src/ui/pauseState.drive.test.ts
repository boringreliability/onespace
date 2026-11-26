/**
 * v5 sub-plan 1, Task 9 (phase A) — controller addition: the pause sheet does
 * not promise a jump to a ship that cannot jump. A new v5 game starts without
 * a jump drive (the jump gate says NO JUMP DRIVE), yet the sheet's J line reads
 * JUMP TO THE CHARTED SYSTEM.
 *
 * Controller's ruling (the plan and the spec fix no wording): with a jump drive
 * — built, or inherited — the line stays exactly as it is; without one, no line
 * says JUMP TO THE CHARTED SYSTEM. The replacement text (or dropping the line)
 * is phase B's.
 *
 * Assumed surface, for the owner's approval:
 *
 *   pauseControls(keys?: PauseKeyMap, ship?: { readonly hasJumpDrive: boolean })
 *
 * — `ship` omitted: as today (the approved pauseState.test.ts calls stand).
 * `ShipStats` satisfies it, so Pause can hand it `universe.ship.stats`. The
 * second parameter does not exist yet: it is reached through a looser type.
 * Pause builds its sheet in init(), with no DOM in node; that it hands the
 * live ship's state over is pinned by a scan.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { NOTHING_INSTALLED, shipStats } from '@/ship/shipStats';
import { pauseControls } from './pauseState';

type Line = readonly [string, string];
type WithShip = (keys?: undefined, ship?: { readonly hasJumpDrive: boolean }) => ReadonlyArray<Line>;
const controls = (ship?: { readonly hasJumpDrive: boolean }): ReadonlyArray<Line> => (pauseControls as unknown as WithShip)(undefined, ship);

const PROMISE = 'JUMP TO THE CHARTED SYSTEM';
const NEW_SHIP = shipStats(NOTHING_INSTALLED, false);
const INHERITED = shipStats(NOTHING_INSTALLED, true);
const BUILT = shipStats({ ...NOTHING_INSTALLED, 'jump-drive': 1 }, false);
const notJ = (lines: ReadonlyArray<Line>): Line[] => lines.filter(([k]) => k !== 'J');

describe('the pause sheet and the jump drive (plan 1, Task 9, controller addition)', () => {
  it('Given the fixtures, Then a new ship has no jump drive, an inherited or a built one has', () => {
    expect(NEW_SHIP.hasJumpDrive).toBe(false);
    expect(INHERITED.hasJumpDrive).toBe(true);
    expect(BUILT.hasJumpDrive).toBe(true);
  });

  it('Given a ship with an inherited jump drive, Then the sheet is exactly as without the argument: J — JUMP TO THE CHARTED SYSTEM', () => {
    expect(controls(INHERITED)).toEqual(pauseControls());
    expect(controls(INHERITED)).toContainEqual(['J', PROMISE]);
  });

  it('Given a ship with a built jump drive, Then the sheet is exactly as without the argument', () => {
    expect(controls(BUILT)).toEqual(pauseControls());
  });

  it('Given a ship without a jump drive, Then no line says JUMP TO THE CHARTED SYSTEM', () => {
    const lines = controls(NEW_SHIP);
    for (const [k, t] of lines) expect(t, `${k} — ${t}`).not.toContain(PROMISE);
  });

  it('Given a ship without a jump drive, Then every other line is the same, in the same order', () => {
    expect(notJ(controls(NEW_SHIP))).toEqual(notJ(pauseControls()));
  });

  it('Given Pause.ts, Then the sheet is built from pauseControls with the ship\'s state (universe.ship / hasJumpDrive), not from pauseControls() alone', () => {
    const src = readFileSync(fileURLToPath(new URL('./Pause.ts', import.meta.url)), 'utf8');
    const calls = [...src.matchAll(/\bpauseControls\(([^)]*)\)/g)].map((m) => m[1]!);
    expect(calls.length).toBeGreaterThan(0);
    for (const args of calls) expect(args, `pauseControls(${args})`).toMatch(/\bship\b|\bhasJumpDrive\b|\bstats\b/);
  });
});
