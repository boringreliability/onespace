/**
 * v5 sub-plan 1, Task 2 (phase A) — the hold's capacity can change (a CARGO
 * BAY, DESIGN-1 §5.2). Review Focus 7: a hold over 8 000 kg after a CARGO BAY
 * is not clipped by `restore`.
 *
 * Assumed surface (src/ship/cargo.ts):
 *
 *   CARGO_CAPACITY_KG = BASE_CARGO_CAPACITY_KG                      // still 8 000
 *   Cargo.capacityKg    — a getter (no longer a readonly field)
 *   Cargo.setCapacity(kg: number): void
 *     // the contents are never touched; freeKg is at least 0
 *
 * `setCapacity` is reached through a local type and a runtime check, so the
 * failure says what is missing and `npm run typecheck` stays clean.
 */

import { describe, expect, it } from 'vitest';

import { CARGO_CAPACITY_KG, Cargo, applyCargoAction } from './cargo';

interface Resizable {
  setCapacity(kg: number): void;
}

function resizable(c: Cargo): Cargo & Resizable {
  if (typeof (c as unknown as Partial<Resizable>).setCapacity !== 'function') {
    throw new Error('Cargo has no setCapacity yet');
  }
  return c as Cargo & Resizable;
}

describe('Cargo.setCapacity', () => {
  it('Given an 8 000 kg hold, When setCapacity(12 000), Then capacityKg is 12 000 and the free space follows', () => {
    const c = new Cargo(CARGO_CAPACITY_KG);
    c.restore({ metal: 3_000 });
    resizable(c).setCapacity(12_000);
    expect(c.capacityKg).toBe(12_000);
    expect(c.freeKg).toBe(9_000);
    expect(c.kg('metal')).toBe(3_000);
  });

  it('Given a hold set to 12 000, When 10 000 kg is restored, Then nothing is clipped (Review Focus 7)', () => {
    const c = new Cargo(CARGO_CAPACITY_KG);
    resizable(c).setCapacity(12_000);
    c.restore({ ice: 6_000, metal: 4_000 });
    expect(c.totalKg).toBe(10_000);
    expect(c.kg('ice')).toBe(6_000);
    expect(c.kg('metal')).toBe(4_000);
    expect(c.freeKg).toBe(2_000);
  });

  it('Given an 8 000 kg hold (no setCapacity), When 10 000 kg is restored, Then it is clipped to 8 000 as today (lock: passes today)', () => {
    const c = new Cargo(CARGO_CAPACITY_KG);
    c.restore({ ice: 6_000, metal: 4_000 });
    expect(c.totalKg).toBe(8_000);
    expect(c.kg('ice')).toBe(6_000);
    expect(c.kg('metal')).toBe(2_000);
  });

  it('Given a 12 000 kg hold holding 10 000 kg, When setCapacity(8 000), Then the contents are untouched and freeKg is 0', () => {
    const c = new Cargo(CARGO_CAPACITY_KG);
    resizable(c).setCapacity(12_000);
    c.restore({ ice: 6_000, metal: 4_000 });
    resizable(c).setCapacity(8_000);
    expect(c.capacityKg).toBe(8_000);
    expect(c.totalKg).toBe(10_000);
    expect(c.kg('ice')).toBe(6_000);
    expect(c.kg('metal')).toBe(4_000);
    expect(c.freeKg).toBe(0);
  });

  it('Given a hold over its capacity, When a mine action is applied, Then it is refused hold-full and nothing is added', () => {
    const c = new Cargo(CARGO_CAPACITY_KG);
    resizable(c).setCapacity(12_000);
    c.restore({ metal: 10_000 });
    resizable(c).setCapacity(8_000);
    const r = applyCargoAction(c, null, { kind: 'mine', asteroidId: 'a', resource: 'ice', kg: 250 });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('hold-full');
    expect(c.totalKg).toBe(10_000);
  });

  it('Given a hold set to 12 000 holding 7 900 kg, When 250 kg is mined, Then all 250 kg land (no clip at 8 000)', () => {
    const c = new Cargo(CARGO_CAPACITY_KG);
    resizable(c).setCapacity(12_000);
    c.restore({ metal: 7_900 });
    const r = applyCargoAction(c, null, { kind: 'mine', asteroidId: 'a', resource: 'ice', kg: 250 });
    expect(r.kgIn).toBe(250);
    expect(c.totalKg).toBe(8_150);
  });
});

describe('CARGO_CAPACITY_KG keeps its name and value', () => {
  it('Given the module, When CARGO_CAPACITY_KG is read, Then it is 8 000 (lock: passes today)', () => {
    expect(CARGO_CAPACITY_KG).toBe(8_000);
  });
});
