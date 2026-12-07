/**
 * v5 sub-plan 1, Task 3 (review, Minor 1) — a lock on the table.
 *
 * `build-start` checks each line of a price on its own. A recipe that named
 * the same item twice would be half paid (two lines of 300 metal pass with
 * 400 aboard). No row does that today; this keeps it so.
 */

import { describe, expect, it } from 'vitest';

import { RECIPES } from './recipes';

describe('the recipe table: a price names each item once', () => {
  for (const r of RECIPES) {
    it(`Given the ${r.id} row, When its cost is read, Then no item is listed twice and every amount is a whole number ≥ 1 (lock: as today)`, () => {
      const items = r.cost.map((c) => c.item);
      expect(new Set(items).size).toBe(items.length);
      for (const c of r.cost) {
        expect(Number.isInteger(c.n)).toBe(true);
        expect(c.n).toBeGreaterThanOrEqual(1);
      }
    });
  }
});
