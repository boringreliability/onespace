/**
 * Test support (v5 sub-plan 1, Task 5): a save in the CURRENT format, made from
 * any save `migrate` can read.
 *
 * Tests that need "a current save" used to build one by hand (`{ ...golden,
 * format: 2, ship: { ...ship, beamResource } }`), which has to be rewritten at
 * every format bump. `asCurrent` lets `migrate` do the lift instead, so such a
 * fixture follows CURRENT_FORMAT by itself. It throws when `migrate` refuses
 * the input: a fixture that is not a readable save is a broken test, not a
 * case to test.
 */

import { migrate } from '../migrate';
import type { Save } from '../schema';

export function asCurrent(raw: unknown): Save {
  const m = migrate(structuredClone(raw));
  if (!m.ok) throw new Error(`asCurrent: migrate refused the save (${m.reason}): ${m.issues.join('; ')}`);
  return m.save;
}
