/**
 * v4 sub-plan 2, Task 5 — the pure half of mining: when B may mine, which
 * resource a mine takes, and what the log says.
 *
 * `mayMine` is the one gate (as `emergencyMayAct`, R16): the key asks it on
 * the press, and Mining asks it again every frame of an extraction (plan 5:
 * once per frame, before that frame's bites). Precedence, first failure wins:
 *   busy → no-target → range → speed → hold-full → depleted
 * Every limit is inclusive, and NaN never passes.
 */

import { describe, expect, it } from 'vitest';

import type { Resource } from '@/gen/belt';
import * as miningRules from './miningRules';
import {
  ACTION_HINT,
  MINE_MAX_REL_KMS,
  MINE_MIN_KG,
  MINE_RANGE_KM,
  MINING_ABORTED_TEXT,
  REFINE_ACTION_S,
  REFUSAL_LOG,
  REPAIR_ACTION_S,
  formatKg,
  hasResource,
  mayMine,
  minedLog,
  refinedLog,
  repairedLog,
} from './miningRules';

type Gate = Parameters<typeof mayMine>[0];

/** A gate that passes: a targeted asteroid in reach, matched, room and rock left. */
const OK: Gate = {
  paused: false,
  frozen: false,
  cruise: false,
  warpPhase: 'idle',
  targetIsAsteroid: true,
  surfaceRangeKm: 0.2,
  relSpeedKmS: 0.001,
  holdFreeKg: 8_000,
  remainingKg: 10_000,
};

const all = (ice: number, metal: number, silicate: number, rare: number): Record<Resource, number> => ({
  ice,
  metal,
  silicate,
  rare,
});

describe('the constants (pinned, from the plan)', () => {
  // Plan 5, Task 3: the 4 s / 2 000 kg mine is gone (MINE_ACTION_S, MINE_YIELD_KG);
  // the extraction's pace is MINE_RATE_KG_S / MINE_BITE_KG (extraction.test.ts).
  it('Given the plan, Then range 0.5 km from the surface, 0.005 km/s, refine 8 s, repair 10 s', () => {
    expect(MINE_RANGE_KM).toBe(0.5);
    expect(MINE_MAX_REL_KMS).toBe(0.005);
    expect(REFINE_ACTION_S).toBe(8);
    expect(REPAIR_ACTION_S).toBe(10);
  });

  it('Given plan 5 (continuous extraction), Then miningRules no longer exports MINE_ACTION_S or MINE_YIELD_KG', () => {
    expect('MINE_ACTION_S' in miningRules).toBe(false);
    expect('MINE_YIELD_KG' in miningRules).toBe(false);
  });
});

describe('mayMine — each reason at its exact boundary', () => {
  it('Given a targeted asteroid in range, matched, with room and rock left, Then ok with no reason', () => {
    expect(mayMine(OK)).toEqual({ ok: true });
  });

  it('Given a surface range of exactly 0.5 km, Then ok; 0.5001 km, Then range', () => {
    expect(mayMine({ ...OK, surfaceRangeKm: 0.5 })).toEqual({ ok: true });
    expect(mayMine({ ...OK, surfaceRangeKm: 0.5001 })).toEqual({ ok: false, reason: 'range' });
  });

  it('Given a relative speed of exactly 0.005 km/s, Then ok; 0.0051 km/s, Then speed', () => {
    expect(mayMine({ ...OK, relSpeedKmS: 0.005 })).toEqual({ ok: true });
    expect(mayMine({ ...OK, relSpeedKmS: 0.0051 })).toEqual({ ok: false, reason: 'speed' });
  });

  it('Given a hold with 0 kg free, Then hold-full; 1 kg free, Then ok', () => {
    expect(mayMine({ ...OK, holdFreeKg: 0 })).toEqual({ ok: false, reason: 'hold-full' });
    expect(mayMine({ ...OK, holdFreeKg: 1 })).toEqual({ ok: true });
  });

  it('Given 0 kg left in the asteroid, Then depleted; 1 kg left, Then ok', () => {
    expect(mayMine({ ...OK, remainingKg: 0 })).toEqual({ ok: false, reason: 'depleted' });
    expect(mayMine({ ...OK, remainingKg: 1 })).toEqual({ ok: true });
  });

  it('Given no asteroid targeted (nothing, a body or a field), Then no-target', () => {
    expect(mayMine({ ...OK, targetIsAsteroid: false })).toEqual({ ok: false, reason: 'no-target' });
  });

  it('Given paused, frozen, cruise or a warp in any phase but idle, Then busy', () => {
    expect(mayMine({ ...OK, paused: true })).toEqual({ ok: false, reason: 'busy' });
    expect(mayMine({ ...OK, frozen: true })).toEqual({ ok: false, reason: 'busy' });
    expect(mayMine({ ...OK, cruise: true })).toEqual({ ok: false, reason: 'busy' });
    for (const phase of ['charging', 'tunnel', 'arriving']) {
      expect(mayMine({ ...OK, warpPhase: phase }), phase).toEqual({ ok: false, reason: 'busy' });
    }
  });

  it('Given a NaN or infinite range or speed, Then it never passes (range / speed)', () => {
    expect(mayMine({ ...OK, surfaceRangeKm: Number.NaN }).reason).toBe('range');
    expect(mayMine({ ...OK, surfaceRangeKm: Number.POSITIVE_INFINITY }).reason).toBe('range');
    expect(mayMine({ ...OK, relSpeedKmS: Number.NaN }).reason).toBe('speed');
    expect(mayMine({ ...OK, holdFreeKg: Number.NaN }).reason).toBe('hold-full');
    expect(mayMine({ ...OK, remainingKg: Number.NaN }).reason).toBe('depleted');
  });

  it('Given everything wrong at once, Then the reasons come in order busy → no-target → range → speed → hold-full → depleted', () => {
    let g: Gate = {
      paused: true,
      frozen: false,
      cruise: false,
      warpPhase: 'idle',
      targetIsAsteroid: false,
      surfaceRangeKm: 9,
      relSpeedKmS: 9,
      holdFreeKg: 0,
      remainingKg: 0,
    };
    expect(mayMine(g).reason).toBe('busy');
    g = { ...g, paused: false };
    expect(mayMine(g).reason).toBe('no-target');
    g = { ...g, targetIsAsteroid: true };
    expect(mayMine(g).reason).toBe('range');
    g = { ...g, surfaceRangeKm: 0.1 };
    expect(mayMine(g).reason).toBe('speed');
    g = { ...g, relSpeedKmS: 0 };
    expect(mayMine(g).reason).toBe('hold-full');
    g = { ...g, holdFreeKg: 100 };
    expect(mayMine(g).reason).toBe('depleted');
    g = { ...g, remainingKg: 100 };
    expect(mayMine(g)).toEqual({ ok: true });
  });
});

// Plan 6 Task 2 (DESIGN-6 §7.2): chooseResource and its order are gone — no
// function picks a resource for the player. hasResource only answers whether
// the rock has the chosen one (owner-approved rewrite of the chooseResource tests).
describe('hasResource — the rock has the chosen resource (plan 6 task 2)', () => {
  it('Given every resource present, Then each one is there', () => {
    for (const r of ['ice', 'metal', 'silicate', 'rare'] as const) expect(hasResource(all(1, 1, 1, 1), r), r).toBe(true);
  });

  it('Given no ice, Then ice is not there, and the others still are (nothing falls through to them)', () => {
    expect(hasResource(all(0, 5, 5, 5), 'ice')).toBe(false);
    expect(hasResource(all(0, 5, 5, 5), 'rare')).toBe(true);
    expect(hasResource(all(0, 5, 5, 5), 'metal')).toBe(true);
    expect(hasResource(all(0, 5, 5, 5), 'silicate')).toBe(true);
  });

  it('Given nothing left, Then no resource is there', () => {
    for (const r of ['ice', 'metal', 'silicate', 'rare'] as const) expect(hasResource(all(0, 0, 0, 0), r), r).toBe(false);
  });

  it('Given NaN or negative amounts, Then they count as nothing', () => {
    expect(hasResource(all(Number.NaN, -5, 3, -1), 'ice')).toBe(false);
    expect(hasResource(all(Number.NaN, -5, 3, -1), 'metal')).toBe(false);
    expect(hasResource(all(Number.NaN, -5, 3, -1), 'rare')).toBe(false);
    expect(hasResource(all(Number.NaN, -5, 3, -1), 'silicate')).toBe(true);
  });
});

describe('the log texts', () => {
  it('Given kilograms, Then they are whole and grouped by thousands with a space', () => {
    expect(formatKg(0)).toBe('0');
    expect(formatKg(500)).toBe('500');
    expect(formatKg(2_000)).toBe('2 000');
    expect(formatKg(1_250.4)).toBe('1 250');
    expect(formatKg(999.6)).toBe('1 000');
    expect(formatKg(1_234_567)).toBe('1 234 567');
  });

  it('Given a completed mine, Then "MINED · 2 000 KG ICE" (the resource in capitals)', () => {
    expect(minedLog(2_000, 'ice')).toBe('MINED · 2 000 KG ICE');
    expect(minedLog(500, 'rare')).toBe('MINED · 500 KG RARE');
    expect(minedLog(2_000, 'silicate')).toBe('MINED · 2 000 KG SILICATE');
  });

  it('Given a completed refine of 4 000 kg propellant, Then "REFINED · 4 000 KG PROPELLANT"', () => {
    expect(refinedLog(4_000)).toBe('REFINED · 4 000 KG PROPELLANT');
  });

  it('Given a completed repair restoring 0.04, Then "REPAIRED · TANK +4 %" (whole percent)', () => {
    expect(repairedLog(0.04)).toBe('REPAIRED · TANK +4 %');
    expect(repairedLog(0.012)).toBe('REPAIRED · TANK +1 %');
  });

  it('Given an aborted action, Then "MINING ABORTED"', () => {
    expect(MINING_ABORTED_TEXT).toBe('MINING ABORTED');
  });

  it('Given every refusal reason (mayMine and CargoResult), Then each has its own log line', () => {
    expect(REFUSAL_LOG).toEqual({
      // mayMine
      busy: 'BUSY',
      'no-target': 'NO ASTEROID TARGETED',
      range: 'OUT OF RANGE',
      speed: 'MATCH SPEED',
      'hold-full': 'HOLD FULL',
      depleted: 'DEPLETED',
      salvaged: 'ALREADY SALVAGED',
      'store-empty': 'DRONE STORE EMPTY',
      // CargoResult
      'nothing-to-refine': 'NO ICE',
      'tank-full': 'TANK FULL',
      insufficient: 'NEED 600 KG METAL · 400 KG SILICATE',
      'nothing-to-repair': 'TANK UNDAMAGED',
      empty: 'HOLD EMPTY',
      'not-empty': 'TANK NOT EMPTY',
      'no-tank': 'NO TANK',
      invalid: 'INVALID AMOUNT',
    });
  });
});

// ---------------------------------------------------------------------------
// Task 5 fix round 1, ruling R18 — one hold-full rule, and no "MINED · 0 KG".
// The gate counts the hold full by the hold's own EPS_KG (1e-6 kg), so a press
// it accepts can never end in HOLD FULL; and a rock with less than 0.5 kg of
// every resource is depleted (0.5 kg is what rounds to "0 KG" in the log).
// ---------------------------------------------------------------------------

describe('one hold-full rule; dust is depleted (R18)', () => {
  it('Given 5e-7 kg free (below the hold\'s EPS_KG), Then mayMine says hold-full', () => {
    expect(mayMine({ ...OK, holdFreeKg: 5e-7 })).toEqual({ ok: false, reason: 'hold-full' });
  });

  it('Given less than 0.5 kg left in the rock, Then depleted; exactly 0.5 kg, Then ok', () => {
    expect(mayMine({ ...OK, remainingKg: 0.4 })).toEqual({ ok: false, reason: 'depleted' });
    expect(mayMine({ ...OK, remainingKg: 0.5 })).toEqual({ ok: true });
  });

  it('Given 0.3 kg of every resource, Then hasResource finds none of them (dust)', () => {
    for (const r of ['ice', 'metal', 'silicate', 'rare'] as const) expect(hasResource(all(0.3, 0.3, 0.3, 0.3), r), r).toBe(false);
  });

  it('Given 0.4 kg ice and 0.5 kg silicate, Then the ice is dust (not there) and the silicate, at exactly MINE_MIN_KG, is', () => {
    expect(hasResource(all(0.4, 0, 0.5, 0), 'ice')).toBe(false);
    expect(hasResource(all(0.4, 0, 0.5, 0), 'silicate')).toBe(true);
    expect(hasResource(all(MINE_MIN_KG, 0, 0, 0), 'ice')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Mutation hardening (Task 8, phase A).
// ---------------------------------------------------------------------------

// Final whole-branch review, minor (c): the hold-full threshold is MINE_MIN_KG
// (0.5 kg), the same line that makes a rock "depleted" — a hold with less room
// than that could only ever log "MINED · 0 KG" and leave a dust record. (This
// replaces the Task 8 pin at the hold's 1e-6 kg epsilon.)
describe('mayMine — hold-full below MINE_MIN_KG (final review, minor c)', () => {
  it('Given MINE_MIN_KG, Then it is 0.5 kg', () => {
    expect(MINE_MIN_KG).toBe(0.5);
  });

  it('Given 0.3 kg free, Then hold-full', () => {
    expect(mayMine({ ...OK, holdFreeKg: 0.3 })).toEqual({ ok: false, reason: 'hold-full' });
  });

  it('Given exactly 0.5 kg free, Then ok (inclusive); 0.49 kg, 1e-6 kg and 0, Then hold-full', () => {
    expect(mayMine({ ...OK, holdFreeKg: 0.5 })).toEqual({ ok: true });
    expect(mayMine({ ...OK, holdFreeKg: 0.49 })).toEqual({ ok: false, reason: 'hold-full' });
    expect(mayMine({ ...OK, holdFreeKg: 1e-6 })).toEqual({ ok: false, reason: 'hold-full' });
    expect(mayMine({ ...OK, holdFreeKg: 0 })).toEqual({ ok: false, reason: 'hold-full' });
  });
});

describe('formatKg — negatives (hardening)', () => {
  it('Given negative amounts, Then the sign leads and digits group as for positives', () => {
    expect(formatKg(-5)).toBe('-5');
    expect(formatKg(-1_234)).toBe('-1 234');
    expect(formatKg(-1_234_567)).toBe('-1 234 567');
    expect(formatKg(-999.6)).toBe('-1 000');
  });

  it('Given a negative that rounds to zero, Then there is no sign ("0", not "-0")', () => {
    expect(formatKg(-0.4)).toBe('0');
    expect(formatKg(-0)).toBe('0');
  });

  it('Given NaN or infinity, Then "0"', () => {
    expect(formatKg(Number.NaN)).toBe('0');
    expect(formatKg(Number.POSITIVE_INFINITY)).toBe('0');
    expect(formatKg(Number.NEGATIVE_INFINITY)).toBe('0');
  });
});

describe('repairedLog — rounds to the nearest percent (hardening)', () => {
  it('Given a restored fraction of 0.29 (28.999999999999996 %), Then the text says +29 %, not +28 %', () => {
    expect(repairedLog(0.29)).toBe('REPAIRED · TANK +29 %');
  });

  it('Given 0.285 and 0.2849, Then 29 % and 28 % (nearest)', () => {
    expect(repairedLog(0.2851)).toBe('REPAIRED · TANK +29 %');
    expect(repairedLog(0.2849)).toBe('REPAIRED · TANK +28 %');
  });
});

// ---------------------------------------------------------------------------
// v4 sub-plan 5, Task 1 (phase A) — what the HUD tells you to do about a refusal.
// ---------------------------------------------------------------------------

describe('ACTION_HINT — the next key for a refusal you can act on', () => {
  it('Given a range refusal, Then "L TO APPROACH"', () => {
    expect(ACTION_HINT.range).toBe('L TO APPROACH');
  });

  it('Given a speed refusal, Then "SPACE TO STOP"', () => {
    expect(ACTION_HINT.speed).toBe('SPACE TO STOP');
  });

  it('Given the table, Then range and speed are its only keys', () => {
    expect(Object.keys(ACTION_HINT).sort()).toEqual(['range', 'speed']);
  });
});

// ---------------------------------------------------------------------------
// v4 sub-plan 6, Task 2 (phase A) — the beam takes what the player chose.
//
// DESIGN-6 §7.2: no function may choose for the player any more; a rock
// without the chosen resource is refused with a new reason, 'not-here', whose
// text is built from the resource: notHereText('rare') → 'NO RARE HERE'.
// Assumed API (not there yet, read through the module namespace):
//   notHereText(r: Resource): string; chooseResource removed (or replaced by
//   hasResource(remaining, r): boolean, which chooses nothing).
// ---------------------------------------------------------------------------

describe('notHereText — the refusal when the rock lacks the chosen resource (plan 6 task 2)', () => {
  const notHereText = (r: Resource): string => {
    const fn = (miningRules as unknown as { notHereText?: (r: Resource) => string }).notHereText;
    expect(typeof fn, 'miningRules.notHereText exists').toBe('function');
    return fn!(r);
  };

  it('Given rare, Then "NO RARE HERE" (the resource\'s name in capitals)', () => {
    expect(notHereText('rare')).toBe('NO RARE HERE');
  });

  it('Given each resource, Then "NO <RESOURCE> HERE"', () => {
    expect(notHereText('ice')).toBe('NO ICE HERE');
    expect(notHereText('metal')).toBe('NO METAL HERE');
    expect(notHereText('silicate')).toBe('NO SILICATE HERE');
  });

  it('Given each resource, Then its text differs from every other refusal line (it is unambiguous)', () => {
    // Whatever REFUSAL_LOG holds under 'not-here' itself is not an "other" line.
    const others = new Set(Object.entries(REFUSAL_LOG).filter(([k]) => k !== 'not-here').map(([, v]) => v));
    for (const r of ['ice', 'rare', 'metal', 'silicate'] as const) expect(others.has(notHereText(r)), r).toBe(false);
  });
});

describe('the old order can no longer choose for the player (plan 6 task 2, DESIGN-6 §7.2)', () => {
  it('Given miningRules, Then it no longer exports chooseResource', () => {
    expect('chooseResource' in miningRules).toBe(false);
  });
});
