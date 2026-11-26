/**
 * v5 sub-plan 1, Task 7 — the printer's words, pure (DESIGN-1 §5.6, §5.7).
 *
 * One source for a printer's status text: the resources screen's printer
 * lines and the HUD's PRINT rows both read `printStatusText`, so they can
 * never say different things (DESIGN-6 §7.1).
 *
 *  - Running: `FRAME  62 %` — the recipe's name, two spaces, the whole percent
 *    floored. The progress is clamped to 0..1 first (NaN → 0), so the number
 *    is always 0..100.
 *  - Waiting with a finished part (`PrinterView.waiting`): `FRAME  HOLD FULL`,
 *    the very word `refusalText` gives for `hold-full`.
 *  - Idle (no recipe): `''`, whatever numbers are left in the view.
 *  - A recipe that is not a print id (a corrupt value) never throws and never
 *    puts the raw value on the screen: it reads as idle.
 */

import type { PrinterView } from '@/game/Printer';
import { isPrintId, refusalText } from '@/ship/printRules';
import { recipe } from '@/ship/recipes';

export interface PrintRow {
  readonly label: 'PRINT';
  readonly text: string;
  readonly fill: number | null;
}

const HOLD_FULL = refusalText({ reason: 'hold-full' });

/** 0..1; NaN → 0 (as actionRows' clampFill). */
function clamp01(p: number): number {
  return p > 0 ? (p < 1 ? p : 1) : 0;
}

/** Whether the slot has a (valid) recipe standing in it. */
function busy(v: PrinterView): boolean {
  return v.recipe !== null && isPrintId(v.recipe);
}

export function printStatusText(v: PrinterView): string {
  if (!busy(v)) return '';
  const name = recipe(v.recipe!).name;
  if (v.waiting) return `${name}  ${HOLD_FULL}`;
  return `${name}  ${Math.floor(clamp01(v.progress) * 100)} %`;
}

/** A row's fill: the progress while it runs, else null. */
function fillOf(v: PrinterView): number | null {
  return busy(v) && !v.waiting ? clamp01(v.progress) : null;
}

/** One row per slot, in order; `fill` is the progress while it runs, else null. Fresh rows every call. */
export function printRows(slots: readonly PrinterView[]): readonly PrintRow[] {
  return slots.map((v) => ({ label: 'PRINT' as const, text: printStatusText(v), fill: fillOf(v) }));
}

/** A row `PrintRowsBuffer` reuses, with what its text was last made from. */
interface ReusedRow {
  label: 'PRINT';
  text: string;
  fill: number | null;
  recipe: PrinterView['recipe'] | undefined;
  percent: number;
  waiting: boolean;
}

/**
 * The same rows as `printRows`, for a caller that asks every frame (the HUD's
 * feed): the row objects and the list are reused, and a row's text is only
 * made again when what it says changed (the recipe, the whole percent, or
 * waiting). The list returned is the buffer's own and is rewritten by the next
 * call: a reader copies what it keeps.
 */
export class PrintRowsBuffer {
  private readonly rows: ReusedRow[] = [];
  private readonly out: ReusedRow[] = [];

  rowsFor(slots: readonly PrinterView[]): readonly PrintRow[] {
    while (this.rows.length < slots.length) {
      this.rows.push({ label: 'PRINT', text: '', fill: null, recipe: undefined, percent: -1, waiting: false });
    }
    this.out.length = 0;
    for (let i = 0; i < slots.length; i++) {
      const v = slots[i]!;
      const row = this.rows[i]!;
      const recipe = busy(v) ? v.recipe : null;
      const percent = recipe !== null && !v.waiting ? Math.floor(clamp01(v.progress) * 100) : -1;
      const waiting = recipe !== null && v.waiting;
      if (recipe !== row.recipe || percent !== row.percent || waiting !== row.waiting) {
        row.recipe = recipe;
        row.percent = percent;
        row.waiting = waiting;
        row.text = printStatusText(v);
      }
      row.fill = fillOf(v);
      this.out.push(row);
    }
    return this.out;
  }
}
