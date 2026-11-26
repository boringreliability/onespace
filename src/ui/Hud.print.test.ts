/**
 * v5 sub-plan 1, Task 8 (phase A) — the HUD's PRINT rows (DESIGN-1 §5.7).
 *
 *  - `Hud.setPrintRows(rows: readonly PrintRow[]): void` — two rows built once
 *    in the action block under REPAIR (label PRINT, no key); a row past
 *    `rows.length` is hidden; an idle printer has a label without text or bar.
 *    They live in the element MINE / REFINE / REPAIR live in, so the sheet's
 *    `hudBlocks().actions` hides them too. (The DOM side is judged on the
 *    review shots; there is no DOM here — plan Global Constraints.)
 *  - Review shot `hud-printing`: two PRINT rows, `FRAME  62 %` with its bar and
 *    `COIL  HOLD FULL`; registry's review guard counts it as a HUD shot (else
 *    the HUD is hidden in it).
 *
 * The shot is driven against a stand-in HUD that records every call (the HUD
 * itself needs a DOM). `setPrintRows` does not exist yet: reached through
 * casts and the recorded calls, so typecheck stays clean.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import type { EngineContext } from '@/core/Engine';
import { modes } from '@/core/Modes';
import { clearShot, setShot, shotList } from '@/game/Shots';
import { Hud, registerHudShots } from './Hud';
import { printStatusText, type PrintRow } from './printRows';

const calls: Array<{ name: string; args: unknown[] }> = [];
const stand = new Proxy({} as Record<string, unknown>, {
  get(_t, name) {
    if (typeof name !== 'string') return undefined;
    return (...args: unknown[]) => {
      calls.push({ name, args });
      return undefined;
    };
  },
});
registerHudShots(stand as unknown as Hud);

const ctx = { width: 1280, height: 700, elapsed: 0 } as unknown as EngineContext;

afterEach(() => {
  clearShot(ctx);
  if (modes.base !== 'flight' && modes.can('flight')) modes.go('flight');
});

/** The rows handed to setPrintRows by the last such call (copied). */
function lastPrintRows(): PrintRow[] | null {
  const c = calls.filter((x) => x.name === 'setPrintRows').at(-1);
  return c ? (c.args[0] as readonly PrintRow[]).map((r) => ({ ...r })) : null;
}

describe('Hud.setPrintRows (plan 1, Task 8)', () => {
  it('Given Hud, Then it has setPrintRows(rows), taking one argument', () => {
    const f = (Hud.prototype as unknown as Record<string, unknown>)['setPrintRows'];
    expect(typeof f, 'Hud must have setPrintRows').toBe('function');
    expect((f as (...a: unknown[]) => unknown).length).toBe(1);
  });
});

describe('the hud-printing review shot (plan 1, Task 8)', () => {
  it('Given the HUD shots registered, Then hud-printing is one of them, and its description names the PRINT rows', () => {
    const shot = shotList().find((s) => s.name === 'hud-printing');
    expect(shot, 'hud-printing must be registered by registerHudShots').toBeDefined();
    expect(shot!.description).toMatch(/PRINT/);
  });

  it('Given hud-printing applied, Then the HUD gets two PRINT rows: FRAME  62 % with its bar, and COIL  HOLD FULL without one', async () => {
    expect(shotList().some((s) => s.name === 'hud-printing'), 'hud-printing must be registered').toBe(true);
    calls.length = 0;
    await setShot('hud-printing', ctx);
    const rows = lastPrintRows();
    expect(rows, 'hud-printing must call setPrintRows').not.toBeNull();
    expect(rows!.map((r) => r.label)).toEqual(['PRINT', 'PRINT']);
    expect(rows!.map((r) => r.text)).toEqual(['FRAME  62 %', 'COIL  HOLD FULL']);
    expect(rows![0]!.fill).not.toBeNull();
    expect(rows![0]!.fill!).toBeGreaterThanOrEqual(0.62);
    expect(rows![0]!.fill!).toBeLessThan(0.63);
    expect(rows![1]!.fill).toBeNull();
    // The rows say what printStatusText says for such slots (one source).
    expect(rows![0]!.text).toBe(printStatusText({ slot: 0, recipe: 'frame', progress: rows![0]!.fill!, waiting: false }));
    expect(rows![1]!.text).toBe(printStatusText({ slot: 1, recipe: 'coil', progress: 1, waiting: true }));
  });

  it('Given hud-printing applied and torn down, Then the HUD is left with no busy PRINT row (the next shot does not inherit them)', async () => {
    expect(shotList().some((s) => s.name === 'hud-printing'), 'hud-printing must be registered').toBe(true);
    await setShot('hud-printing', ctx);
    clearShot(ctx);
    const rows = lastPrintRows();
    expect(rows).not.toBeNull();
    expect(rows!.every((r) => r.text === '' && r.fill === null), JSON.stringify(rows)).toBe(true);
  });

  it('Given registry.ts, Then the review guard counts hud-printing as a HUD shot (else the HUD is hidden in it)', () => {
    const src = readFileSync(fileURLToPath(new URL('../game/registry.ts', import.meta.url)), 'utf8');
    const line = src.split('\n').find((l) => /const hudShot\b/.test(l)) ?? '';
    expect(line).not.toBe('');
    expect(/hud-printing|startsWith\('hud-'\)/.test(line), line).toBe(true);
  });
});
