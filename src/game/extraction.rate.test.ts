/**
 * v5 sub-plan 1, Task 2 (phase A) — the mining rate is the ship's (a BEAM
 * EMITTER adds 75 kg/s, DESIGN-1 §5.4).
 *
 * Assumed surface (src/game/extraction.ts):
 *
 *   MINE_RATE_KG_S = BASE_MINE_RATE_KG_S                 // still 150
 *   accrue(e: Extraction, simSeconds: number, rateKgS = MINE_RATE_KG_S): void
 *
 * The third parameter does not exist yet: it is passed through a widened
 * function type, so `npm run typecheck` stays clean and today's `accrue`
 * simply ignores it (the test then fails on the number).
 */

import { describe, expect, it } from 'vitest';

import { MINE_RATE_KG_S, accrue, startExtraction, type Extraction } from './extraction';

type AccrueWithRate = (e: Extraction, simSeconds: number, rateKgS?: number) => void;
const accrueAt = accrue as AccrueWithRate;

const fresh = (): Extraction => startExtraction('ast-1', 'ice');

describe('accrue at the ship\'s rate', () => {
  it('Given a fresh extraction, When accrue(e, 2) with no rate, Then 300 kg accrue at MINE_RATE_KG_S (lock: as today)', () => {
    const e = fresh();
    accrue(e, 2);
    expect(e.carryKg).toBe(300);
    expect(MINE_RATE_KG_S).toBe(150);
  });

  it('Given a fresh extraction, When accrue(e, 2, 225), Then 450 kg accrue', () => {
    const e = fresh();
    accrueAt(e, 2, 225);
    expect(e.carryKg).toBe(450);
  });

  it('Given a fresh extraction, When accrue(e, 2, 300), Then 600 kg accrue', () => {
    const e = fresh();
    accrueAt(e, 2, 300);
    expect(e.carryKg).toBe(600);
  });

  it('Given a fresh extraction, When accrue(e, 2, undefined), Then the default rate applies: 300 kg (lock: as today)', () => {
    const e = fresh();
    accrueAt(e, 2, undefined);
    expect(e.carryKg).toBe(300);
  });

  it('Given a rate of 225, When accrue is given NaN, negative or infinite time, Then nothing accrues (lock: the time rule as today)', () => {
    const e = fresh();
    accrueAt(e, Number.NaN, 225);
    accrueAt(e, -1, 225);
    accrueAt(e, Number.POSITIVE_INFINITY, 225);
    expect(e.carryKg).toBe(0);
  });
});
