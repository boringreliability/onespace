/**
 * v5 sub-plan 1, Task 7 (phase A) — the printer's words, pure
 * (DESIGN-1 §5.6, §5.7). One source for a printer's status text: the screen's
 * printer lines and the HUD's PRINT rows both read `printStatusText`, so they
 * can never say different things (DESIGN-6 §7.1).
 *
 * Assumed surface (src/ui/printRows.ts):
 *
 *   interface PrintRow { readonly label: 'PRINT'; readonly text: string; readonly fill: number | null }
 *   printStatusText(v: PrinterView): string
 *      // `FRAME  62 %` (name, two spaces, Math.floor(progress * 100), ` %`),
 *      // `FRAME  HOLD FULL` while it waits, '' when idle
 *   printRows(slots: readonly PrinterView[]): readonly PrintRow[]
 *      // one row per slot, in order; fill = progress while running, else null
 *
 * Rules chosen here where the brief is silent (assumptions for the owner):
 *  - A progress that is NaN or below 0 shows as 0 %, above 1 as 100 %; the
 *    fill is clamped the same way (NaN → 0), as actionRow's clampFill does.
 *    Exactly 1 while not waiting shows `100 %` (the formula, clamped).
 *  - `HOLD FULL` comes from `PrinterView.waiting` alone (whatever the progress)
 *    and is the very word `refusalText({ reason: 'hold-full' })` gives.
 *  - A recipe that is not a print id (a corrupt value) never throws and never
 *    puts the raw value on the screen.
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs, so a failure
 * says what is missing and `npm run typecheck` stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import type { PrinterView } from '@/game/Printer';
import { refusalText } from '@/ship/printRules';
import { PRINT_IDS, recipe, type PrintId } from '@/ship/recipes';

interface PrintRow {
  readonly label: string;
  readonly text: string;
  readonly fill: number | null;
}

interface Mod {
  printStatusText?: (v: PrinterView) => string;
  printRows?: (slots: readonly PrinterView[]) => readonly PrintRow[];
}

const MODULE = './printRows';
let mod: Mod = {};

beforeAll(async () => {
  mod = (await import(/* @vite-ignore */ MODULE).catch(() => ({}))) as Mod;
});

function need<K extends keyof Mod>(name: K): NonNullable<Mod[K]> {
  const f = mod[name];
  if (f === undefined) throw new Error(`src/ui/printRows.ts does not export ${name} yet`);
  return f as NonNullable<Mod[K]>;
}

const view = (o: Partial<PrinterView> = {}): PrinterView => ({ slot: 0, recipe: null, progress: 0, waiting: false, ...o });
const running = (recipe: PrintId, progress: number, slot = 0): PrinterView => view({ slot, recipe, progress });
const waiting = (recipe: PrintId, slot = 0): PrinterView => view({ slot, recipe, progress: 1, waiting: true });

// =============================================================================
//  printStatusText — the one source of a printer's words
// =============================================================================

describe('printStatusText', () => {
  it('Given FRAME at 0.629, Then the text is FRAME  62 % (name, two spaces, the whole percent floored)', () => {
    expect(need('printStatusText')(running('frame', 0.629))).toBe('FRAME  62 %');
  });

  it.each([
    [0, 'FRAME  0 %'],
    [0.5, 'FRAME  50 %'],
    [0.999, 'FRAME  99 %'],
    [1, 'FRAME  100 %'],
  ])('Given FRAME running at %d (not waiting), Then the text is %s', (progress, text) => {
    expect(need('printStatusText')(running('frame', progress))).toBe(text);
  });

  it.each(PRINT_IDS)('Given %s running at 0.25, Then the text starts with the recipe\'s name from RECIPES', (id) => {
    expect(need('printStatusText')(running(id, 0.25))).toBe(`${recipe(id).name}  25 %`);
  });

  it('Given COIL waiting with a finished part, Then the text is COIL  HOLD FULL', () => {
    expect(need('printStatusText')(waiting('coil'))).toBe('COIL  HOLD FULL');
  });

  it('Given a waiting printer, Then its HOLD FULL is the word refusalText gives for hold-full (one source)', () => {
    const hf = refusalText({ reason: 'hold-full' });
    expect(hf).toBe('HOLD FULL'); // precondition
    expect(need('printStatusText')(waiting('frame'))).toBe(`FRAME  ${hf}`);
  });

  it('Given two views alike but for waiting, Then HOLD FULL follows PrinterView.waiting alone, whatever the progress', () => {
    const text = need('printStatusText');
    for (const progress of [0, 0.4, 1]) {
      expect(text(view({ recipe: 'circuit', progress, waiting: true })), String(progress)).toBe('CIRCUIT  HOLD FULL');
      expect(text(view({ recipe: 'circuit', progress, waiting: false })), String(progress)).not.toContain('HOLD FULL');
    }
  });

  it('Given an idle printer (no recipe), Then the text is empty', () => {
    expect(need('printStatusText')(view())).toBe('');
  });

  it('Given an idle printer with leftover numbers (progress 0.7, waiting true, no recipe), Then the text is still empty', () => {
    expect(need('printStatusText')(view({ progress: 0.7, waiting: true }))).toBe('');
  });

  it.each([
    ['NaN', Number.NaN, 'FRAME  0 %'],
    ['negative', -0.3, 'FRAME  0 %'],
    ['above 1', 1.7, 'FRAME  100 %'],
    ['Infinity', Number.POSITIVE_INFINITY, 'FRAME  100 %'],
    ['-Infinity', Number.NEGATIVE_INFINITY, 'FRAME  0 %'],
  ])('Given a progress that is %s, Then the percent stays a finite number within 0..100 (%s)', (_label, progress, text) => {
    expect(need('printStatusText')(running('frame', progress))).toBe(text);
  });

  it('Given a recipe that is not a print id (a corrupt value), Then it does not throw and the raw value is not shown', () => {
    const text = need('printStatusText');
    for (const bad of ['warp', 'refine', '__proto__', 'constructor']) {
      const v = view({ recipe: bad as unknown as PrintId, progress: 0.5 });
      let out = '';
      expect(() => (out = text(v)), bad).not.toThrow();
      expect(out, bad).not.toContain(bad);
      expect(out, bad).not.toContain('undefined');
    }
  });

  it('Given frozen input, When the text is read, Then nothing is changed', () => {
    const v = Object.freeze(running('coil', 0.3));
    const before = JSON.stringify(v);
    need('printStatusText')(v);
    expect(JSON.stringify(v)).toBe(before);
  });
});

// =============================================================================
//  printRows — the HUD's PRINT rows
// =============================================================================

describe('printRows', () => {
  it('Given one printer running FRAME at 0.629, Then one row: label PRINT, text FRAME  62 %, fill 0.629', () => {
    expect(need('printRows')([running('frame', 0.629)])).toEqual([{ label: 'PRINT', text: 'FRAME  62 %', fill: 0.629 }]);
  });

  it('Given a waiting printer, Then its row says HOLD FULL with no bar (fill null)', () => {
    expect(need('printRows')([waiting('coil')])).toEqual([{ label: 'PRINT', text: 'COIL  HOLD FULL', fill: null }]);
  });

  it('Given an idle printer, Then its row is empty with no bar (fill null)', () => {
    expect(need('printRows')([view()])).toEqual([{ label: 'PRINT', text: '', fill: null }]);
  });

  it('Given two printers (running, idle), Then two rows in slot order, each text what printStatusText says for that slot', () => {
    const slots = [running('circuit', 0.25, 0), view({ slot: 1 })];
    const rows = need('printRows')(slots);
    const text = need('printStatusText');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.text)).toEqual(slots.map((s) => text(s)));
    expect(rows.map((r) => r.fill)).toEqual([0.25, null]);
  });

  it('Given no printers, Then no rows', () => {
    expect(need('printRows')([])).toEqual([]);
  });

  it.each([
    ['NaN', 0, Number.NaN],
    ['negative', 0, -0.5],
    ['above 1', 1, 1.5],
  ])('Given a running printer whose progress is %s, Then the fill is clamped to %d (a bar never leaves 0..1)', (_label, fill, progress) => {
    const rows = need('printRows')([running('frame', progress)]);
    expect(rows[0]!.fill).toBe(fill);
  });

  it('Given every row, Then the label is PRINT and the text is printStatusText of its slot (one source)', () => {
    const slots = [running('frame', 0.1, 0), waiting('coil', 1), view({ slot: 2 })];
    const rows = need('printRows')(slots);
    const text = need('printStatusText');
    for (let i = 0; i < slots.length; i++) {
      expect(rows[i]!.label, String(i)).toBe('PRINT');
      expect(rows[i]!.text, String(i)).toBe(text(slots[i]!));
    }
  });

  it('Given frozen input, When the rows are built twice, Then nothing is changed and the rows are equal', () => {
    const slots = Object.freeze([Object.freeze(running('frame', 0.4)), Object.freeze(waiting('coil', 1))]);
    const before = JSON.stringify(slots);
    const rows = need('printRows');
    const a = rows(slots);
    const b = rows(slots);
    expect(JSON.stringify(slots)).toBe(before);
    expect(a).toEqual(b);
  });
});
