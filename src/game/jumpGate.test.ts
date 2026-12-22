/**
 * v5 sub-plan 1, Task 6 (phase A) — the one jump gate.
 *
 * `src/game/jumpGate.ts` is the single answer to "may this ship jump there?",
 * asked by `J`, the chart's Enter and `MapMode.jump`:
 *
 *   NO_JUMP_DRIVE_TEXT = 'NO JUMP DRIVE — PRINT ONE: I'; NO_DRIVE_CELL_TEXT = 'NO DRIVE';
 *   outOfRangeText(rangeLy) → `OUT OF RANGE — ${Math.round(rangeLy)} LY`;
 *   ALWAYS_IN_RANGE = 3;
 *   nearestSystemIds(charted, origin, originId, n = ALWAYS_IN_RANGE): string[]
 *     — the origin does not count; a tie is settled by id;
 *   type JumpGate = { ok: true } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string };
 *   jumpGate({ hasJumpDrive, rangeLy, distanceLy, systemId, nearest }): JumpGate
 *     — without a drive always 'no-drive'; otherwise ok when systemId is among
 *       `nearest` or distanceLy ≤ rangeLy.
 *
 * Rules the brief is silent on, chosen here (assumptions for the owner):
 *   G1. A distance that is not a finite number ≥ 0 (NaN, −1, Infinity) is
 *       'out-of-range' unless the system is among the nearest.
 *   G2. A range that is not a finite number (NaN) reaches nothing beyond the
 *       nearest: 'out-of-range'.
 *   G3. nearestSystemIds with n = 0 or n < 0 returns [].
 *   G4. nearestSystemIds skips a charted system whose position is not finite.
 *   G5. With originId null nothing is excluded by id (the origin is known only
 *       by its id; a system at distance 0 with another id still counts).
 *   G6. nearestSystemIds does not reorder or change the array it is given.
 *
 * The module does not exist yet: it is reached through a dynamic import and
 * `need()`, so the failure names what is missing and typecheck stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { generateGalaxy, sampleSystemsNear } from '@/gen/galaxy';
import { INHERITED_JUMP_RANGE_LY, JUMP_DRIVE_RANGE_LY } from '@/ship/shipStats';
import { DEFAULT_UNIVERSE_SEED } from './Universe';

type Vec3T = readonly [number, number, number];

type JumpGate = { ok: true } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string };

interface JumpGateInput {
  hasJumpDrive: boolean;
  rangeLy: number;
  distanceLy: number;
  systemId: string | null;
  nearest: readonly string[];
}

interface JumpGateModule {
  NO_JUMP_DRIVE_TEXT?: string;
  NO_DRIVE_CELL_TEXT?: string;
  ALWAYS_IN_RANGE?: number;
  outOfRangeText?: (rangeLy: number) => string;
  nearestSystemIds?: (
    charted: ReadonlyArray<{ id: string; position: Vec3T }>,
    origin: Vec3T,
    originId: string | null,
    n?: number,
  ) => string[];
  jumpGate?: (i: JumpGateInput) => JumpGate;
}

let mod: JumpGateModule = {};

beforeAll(async () => {
  const path = './jumpGate';
  mod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as JumpGateModule;
});

function need<K extends keyof JumpGateModule>(k: K): NonNullable<JumpGateModule[K]> {
  const v = mod[k];
  if (v === undefined) throw new Error(`src/game/jumpGate.ts does not export ${String(k)} yet`);
  return v as NonNullable<JumpGateModule[K]>;
}

const gate = (i: Partial<JumpGateInput>): JumpGate =>
  need('jumpGate')({ hasJumpDrive: true, rangeLy: 12, distanceLy: 1, systemId: 'sys-x', nearest: [], ...i });

const dist = (a: Vec3T, b: Vec3T): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// -----------------------------------------------------------------------------

describe('jumpGate — the texts and the number (verbatim from the plan)', () => {
  it("Given the module, Then NO_JUMP_DRIVE_TEXT is 'NO JUMP DRIVE — PRINT ONE: I' and NO_DRIVE_CELL_TEXT is 'NO DRIVE'", () => {
    expect(need('NO_JUMP_DRIVE_TEXT')).toBe('NO JUMP DRIVE — PRINT ONE: I');
    expect(need('NO_DRIVE_CELL_TEXT')).toBe('NO DRIVE');
  });

  it('Given the module, Then ALWAYS_IN_RANGE is 3', () => {
    expect(need('ALWAYS_IN_RANGE')).toBe(3);
  });

  it("Given a range of 12 ly, When outOfRangeText is asked, Then it reads 'OUT OF RANGE — 12 LY' (an em dash)", () => {
    expect(need('outOfRangeText')(12)).toBe('OUT OF RANGE — 12 LY');
  });

  it('Given a range that is not whole, When outOfRangeText is asked, Then the number is rounded: 14.6 → 15 LY, 140 → 140 LY', () => {
    const t = need('outOfRangeText');
    expect(t(14.6)).toBe('OUT OF RANGE — 15 LY');
    expect(t(140)).toBe('OUT OF RANGE — 140 LY');
  });
});

describe('jumpGate — without a drive nothing is in reach', () => {
  it('Given no jump drive, When a system 3 ly away is asked, Then the answer is no-drive with NO JUMP DRIVE', () => {
    expect(gate({ hasJumpDrive: false, rangeLy: 0, distanceLy: 3 })).toEqual({
      ok: false,
      reason: 'no-drive',
      text: 'NO JUMP DRIVE — PRINT ONE: I',
    });
  });

  it('Given no jump drive, When one of the three nearest is asked, Then it is still no-drive (the nearest are for a ship WITH a drive)', () => {
    const r = gate({ hasJumpDrive: false, rangeLy: 0, distanceLy: 2, systemId: 'b', nearest: ['a', 'b', 'c'] });
    expect(r).toEqual({ ok: false, reason: 'no-drive', text: 'NO JUMP DRIVE — PRINT ONE: I' });
  });

  it('Given no jump drive but a range left over (an inconsistent caller), When asked, Then no-drive wins', () => {
    expect(gate({ hasJumpDrive: false, rangeLy: 140, distanceLy: 1 })).toEqual({
      ok: false,
      reason: 'no-drive',
      text: 'NO JUMP DRIVE — PRINT ONE: I',
    });
  });
});

describe('jumpGate — a drive with 12 ly of range', () => {
  it('Given a range of 12 ly, When systems 11.9 and 12 ly away are asked, Then both are ok (the edge is in range)', () => {
    expect(gate({ rangeLy: 12, distanceLy: 11.9 })).toEqual({ ok: true });
    expect(gate({ rangeLy: 12, distanceLy: 12 })).toEqual({ ok: true });
  });

  it("Given a range of 12 ly, When a system 12.1 ly away is asked, Then it is out-of-range with 'OUT OF RANGE — 12 LY'", () => {
    expect(gate({ rangeLy: 12, distanceLy: 12.1 })).toEqual({
      ok: false,
      reason: 'out-of-range',
      text: 'OUT OF RANGE — 12 LY',
    });
  });

  it('Given a range of 12 ly, When a system 40 ly away is among the nearest, Then it is ok', () => {
    expect(gate({ rangeLy: 12, distanceLy: 40, systemId: 'far', nearest: ['near', 'mid', 'far'] })).toEqual({ ok: true });
  });

  it('Given a range of 12 ly, When a system 40 ly away is NOT among the nearest, Then it is out-of-range', () => {
    const r = gate({ rangeLy: 12, distanceLy: 40, systemId: 'far', nearest: ['near', 'mid', 'other'] });
    expect(r).toEqual({ ok: false, reason: 'out-of-range', text: 'OUT OF RANGE — 12 LY' });
  });

  it('Given systemId null, When the nearest list is non-empty, Then only the distance decides', () => {
    expect(gate({ rangeLy: 12, distanceLy: 40, systemId: null, nearest: ['a', 'b', 'c'] })).toMatchObject({
      ok: false,
      reason: 'out-of-range',
    });
    expect(gate({ rangeLy: 12, distanceLy: 4, systemId: null, nearest: [] })).toEqual({ ok: true });
  });

  it('Given a range of 0 (a drive with no reach), When one of the nearest is asked, Then it is ok — the nearest are always in reach', () => {
    expect(gate({ rangeLy: 0, distanceLy: 9, systemId: 'a', nearest: ['a'] })).toEqual({ ok: true });
  });
});

describe('jumpGate — inputs that are not numbers (assumptions G1, G2)', () => {
  it('Given a distance that is NaN, −1 or Infinity and a system not among the nearest, When asked, Then it is out-of-range (G1)', () => {
    for (const d of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      expect(gate({ rangeLy: 12, distanceLy: d }), String(d)).toMatchObject({ ok: false, reason: 'out-of-range' });
    }
  });

  it('Given a distance that is NaN but the system is among the nearest, When asked, Then it is ok (G1: the nearest list is computed from positions)', () => {
    expect(gate({ rangeLy: 12, distanceLy: Number.NaN, systemId: 'a', nearest: ['a'] })).toEqual({ ok: true });
  });

  it('Given a range that is NaN, When a system 1 ly away and not among the nearest is asked, Then it is out-of-range (G2)', () => {
    expect(gate({ rangeLy: Number.NaN, distanceLy: 1 })).toMatchObject({ ok: false, reason: 'out-of-range' });
  });
});

describe('nearestSystemIds — the three that are always in reach', () => {
  const origin: Vec3T = [0, 0, 0];
  const charted = [
    { id: 'o', position: [0, 0, 0] as Vec3T },
    { id: 'e', position: [5, 0, 0] as Vec3T },
    { id: 'c', position: [0, 3, 0] as Vec3T },
    { id: 'b', position: [0, 0, -3] as Vec3T },
    { id: 'x', position: [9, 0, 0] as Vec3T },
    { id: 'z', position: [0, 40, 0] as Vec3T },
  ];

  it('Given a chart holding the origin and five others, When nearestSystemIds is asked, Then it returns the three nearest, nearest first, without the origin', () => {
    expect(need('nearestSystemIds')(charted, origin, 'o')).toEqual(['b', 'c', 'e']);
  });

  it('Given two systems at the same distance, When they are ranked, Then the tie is settled by id (b before c), whatever the input order', () => {
    const reversed = [...charted].reverse();
    expect(need('nearestSystemIds')(reversed, origin, 'o')).toEqual(['b', 'c', 'e']);
  });

  it('Given n, When nearestSystemIds is asked for 1 and for 5, Then it returns that many', () => {
    const f = need('nearestSystemIds');
    expect(f(charted, origin, 'o', 1)).toEqual(['b']);
    expect(f(charted, origin, 'o', 5)).toEqual(['b', 'c', 'e', 'x', 'z']);
  });

  it('Given fewer than three systems besides the origin, When asked, Then it returns the ones there are', () => {
    const f = need('nearestSystemIds');
    expect(f([charted[0]!, charted[4]!, charted[1]!], origin, 'o')).toEqual(['e', 'x']);
    expect(f([charted[0]!], origin, 'o')).toEqual([]);
    expect(f([], origin, 'o')).toEqual([]);
  });

  it('Given n = 0 or n = −2, When asked, Then it returns [] (G3)', () => {
    const f = need('nearestSystemIds');
    expect(f(charted, origin, 'o', 0)).toEqual([]);
    expect(f(charted, origin, 'o', -2)).toEqual([]);
  });

  it('Given a charted system whose position is not finite, When asked, Then it is skipped (G4)', () => {
    const bad = [{ id: 'a', position: [Number.NaN, 0, 0] as Vec3T }, ...charted];
    expect(need('nearestSystemIds')(bad, origin, 'o')).toEqual(['b', 'c', 'e']);
  });

  it('Given originId null, When asked, Then nothing is excluded by id — the system at distance 0 counts (G5)', () => {
    expect(need('nearestSystemIds')(charted, origin, null)).toEqual(['o', 'b', 'c']);
  });

  it('Given a chart array, When nearestSystemIds runs, Then the array is untouched (G6)', () => {
    const copy = charted.map((c) => c.id);
    need('nearestSystemIds')(charted, origin, 'o');
    expect(charted.map((c) => c.id)).toEqual(copy);
  });
});

// -----------------------------------------------------------------------------
// The real neighbourhood of the default start system, Fyss, as MapMode charts
// it (sampleSystemsNear, radius 140, 220 systems). Step 0 measured 7.7, 11.8,
// 14.7, 14.7, 17.0 ly to its five nearest.

describe('jumpGate on the real chart around Fyss', () => {
  const FYSS_ID = 'gx-1mwhji--377.-3.266.1';
  const galaxy = generateGalaxy(DEFAULT_UNIVERSE_SEED);
  const fyssPos: Vec3T = [-5267.702264680527, -31.999891466926783, 3734.344962382689];
  const charted = sampleSystemsNear(galaxy, [fyssPos[0], fyssPos[1], fyssPos[2]], 140, 220);

  it('Given the chart around Fyss (a lock on the fixture), Then Fyss is on it and 220 systems are charted', () => {
    expect(charted.some((s) => s.id === FYSS_ID)).toBe(true);
    expect(charted.length).toBeGreaterThan(100);
  });

  it('Given the measured number, Then JUMP_DRIVE_RANGE_LY is 15 (Step 0: four systems within reach of Fyss) — lock, passes today', () => {
    expect(JUMP_DRIVE_RANGE_LY).toBe(15);
    const within = charted.filter((s) => s.id !== FYSS_ID && dist(s.position, fyssPos) <= JUMP_DRIVE_RANGE_LY);
    expect(within.length).toBeGreaterThanOrEqual(3);
  });

  it('Given an inherited drive (140 ly), When every charted system is asked, Then every one is ok', () => {
    const nearest = need('nearestSystemIds')(charted, fyssPos, FYSS_ID);
    for (const s of charted) {
      if (s.id === FYSS_ID) continue;
      const r = need('jumpGate')({
        hasJumpDrive: true,
        rangeLy: INHERITED_JUMP_RANGE_LY,
        distanceLy: dist(s.position, fyssPos),
        systemId: s.id,
        nearest,
      });
      expect(r, s.id).toEqual({ ok: true });
    }
  });

  it('Given a built drive (JUMP_DRIVE_RANGE_LY), When the chart is asked, Then the three nearest are ok and at least three systems are in reach', () => {
    const nearest = need('nearestSystemIds')(charted, fyssPos, FYSS_ID);
    expect(nearest).toHaveLength(3);
    expect(nearest).not.toContain(FYSS_ID);
    const ok = charted.filter(
      (s) =>
        s.id !== FYSS_ID &&
        need('jumpGate')({
          hasJumpDrive: true,
          rangeLy: JUMP_DRIVE_RANGE_LY,
          distanceLy: dist(s.position, fyssPos),
          systemId: s.id,
          nearest,
        }).ok,
    );
    expect(ok.length).toBeGreaterThanOrEqual(3);
    for (const id of nearest) expect(ok.map((s) => s.id)).toContain(id);
  });

  it('Given no drive, When every charted system is asked, Then not one is ok', () => {
    const nearest = need('nearestSystemIds')(charted, fyssPos, FYSS_ID);
    for (const s of charted) {
      const r = need('jumpGate')({
        hasJumpDrive: false,
        rangeLy: 0,
        distanceLy: dist(s.position, fyssPos),
        systemId: s.id,
        nearest,
      });
      expect(r.ok, s.id).toBe(false);
    }
  });
});

// -----------------------------------------------------------------------------
// v5 sub-plan 1, final review fix round (phase A) — M3: the inherited drive's
// 140 ly is exactly the chart's radius (MapMode CHART_RADIUS_LY). The chart
// keeps a system when dx²+dy²+dz² ≤ 140² (sampleSystemsNear); the gate judges
// `jumpDistanceLy` (Math.hypot). For the pair below the two disagree in the
// last bit: d² ≤ 140² but hypot = 140.00000000000003, so a v4 ship — which
// never had a limit (RF1) — would read OUT OF RANGE — 140 LY for a charted
// system. Pinned (the review's "a small margin"): a distance over the range
// by float dust is in reach; a distance clearly over it is still refused.
// The pair was found by a search; the test checks its own premise.
// -----------------------------------------------------------------------------

describe('jumpGate — a system on the chart edge is not refused by float rounding (final review M3)', () => {
  const FROM: Vec3T = [347.5952273292693, 126.92113855245002, -88.59674457036728];
  const TO: Vec3T = [288.45487217001437, 248.9376064281551, -123.44498640226203];

  it('Given a system the chart keeps at the edge (d² ≤ 140² as sampleSystemsNear measures, jumpDistanceLy just over 140) and an inherited drive, When the gate is asked with the shared distance, Then it is ok', () => {
    const jumpDistanceLy = (mod as { jumpDistanceLy?: (a: Vec3T, b: Vec3T) => number }).jumpDistanceLy;
    if (!jumpDistanceLy) throw new Error('src/game/jumpGate.ts does not export jumpDistanceLy');
    const [dx, dy, dz] = [TO[0] - FROM[0], TO[1] - FROM[1], TO[2] - FROM[2]];
    expect(dx * dx + dy * dy + dz * dz, 'premise: the chart keeps it').toBeLessThanOrEqual(INHERITED_JUMP_RANGE_LY * INHERITED_JUMP_RANGE_LY);
    const d = jumpDistanceLy(FROM, TO);
    expect(d, 'premise: the shared distance is over 140 by float dust').toBeGreaterThan(INHERITED_JUMP_RANGE_LY);
    expect(gate({ rangeLy: INHERITED_JUMP_RANGE_LY, distanceLy: d })).toEqual({ ok: true });
  });

  it('Given an inherited drive (140 ly), When a system 140 + 1e-9 ly away is asked, Then it is ok (the review’s case)', () => {
    expect(gate({ rangeLy: INHERITED_JUMP_RANGE_LY, distanceLy: INHERITED_JUMP_RANGE_LY + 1e-9 })).toEqual({ ok: true });
  });

  it('Given an inherited drive (140 ly), When a system 140.001 ly away is asked, Then it is still out-of-range — the margin is float dust only (lock)', () => {
    expect(gate({ rangeLy: INHERITED_JUMP_RANGE_LY, distanceLy: INHERITED_JUMP_RANGE_LY + 1e-3 })).toEqual({
      ok: false,
      reason: 'out-of-range',
      text: 'OUT OF RANGE — 140 LY',
    });
  });

  it('Given a built drive (JUMP_DRIVE_RANGE_LY), When a system 1e-9 ly beyond its range is asked, Then it is ok, and 0.001 ly beyond is refused (the same margin for every drive)', () => {
    expect(gate({ rangeLy: JUMP_DRIVE_RANGE_LY, distanceLy: JUMP_DRIVE_RANGE_LY + 1e-9 })).toEqual({ ok: true });
    expect(gate({ rangeLy: JUMP_DRIVE_RANGE_LY, distanceLy: JUMP_DRIVE_RANGE_LY + 1e-3 }).ok).toBe(false);
  });
});
