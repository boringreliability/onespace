/**
 * v5 sub-plan 1, Task 2 (phase A) — the tank's base capacity can change
 * (a TANK SECTION, DESIGN-1 §5.2). `capacityLossFrac` works as before, on top
 * of the CURRENT base capacity.
 *
 * Assumed surface (src/ship/propellant.ts):
 *
 *   PRICE_REFERENCE_KG = 20_000
 *   OPENING_TANK_KG = PROBE_TANK_CAPACITY_KG * START_FILL          // 12 000
 *   Propellant.baseCapacityKg   — a getter (no longer a readonly field)
 *   Propellant.setBaseCapacity(kg: number): void
 *     // the mass is clamped to the new capacity; the loss fraction is unchanged
 *
 * New members are reached through a local type and a runtime check, so the
 * failure says what is missing and `npm run typecheck` stays clean.
 */

import { describe, expect, it } from 'vitest';

import * as propellantModule from './propellant';
import { PROBE_TANK_CAPACITY_KG, Propellant, START_FILL } from './propellant';

interface Resizable {
  setBaseCapacity(kg: number): void;
}

function resizable(p: Propellant): Propellant & Resizable {
  const r = p as unknown as Partial<Resizable>;
  if (typeof r.setBaseCapacity !== 'function') throw new Error('Propellant has no setBaseCapacity yet');
  return p as Propellant & Resizable;
}

function constant(name: 'PRICE_REFERENCE_KG' | 'OPENING_TANK_KG'): number {
  const v = (propellantModule as unknown as Record<string, unknown>)[name];
  if (typeof v !== 'number') throw new Error(`src/ship/propellant.ts does not export ${name} yet`);
  return v;
}

describe('propellant: the new constants', () => {
  it('Given the module, When PRICE_REFERENCE_KG is read, Then it is 20 000 kg — today\'s probe tank', () => {
    expect(constant('PRICE_REFERENCE_KG')).toBe(20_000);
    expect(constant('PRICE_REFERENCE_KG')).toBe(PROBE_TANK_CAPACITY_KG);
  });

  it('Given the module, When OPENING_TANK_KG is read, Then it is the probe tank at START_FILL: 12 000 kg', () => {
    expect(constant('OPENING_TANK_KG')).toBe(12_000);
    expect(constant('OPENING_TANK_KG')).toBe(PROBE_TANK_CAPACITY_KG * START_FILL);
  });
});

describe('Propellant.setBaseCapacity', () => {
  it('Given a 20 000 kg tank holding 10 000 kg with loss 0.1, When setBaseCapacity(25 000), Then base is 25 000, capacity 22 500, mass and loss unchanged', () => {
    const p = new Propellant(20_000, 0.5);
    p.capacityLossFrac = 0.1;
    resizable(p).setBaseCapacity(25_000);
    expect(p.baseCapacityKg).toBe(25_000);
    expect(p.capacityKg).toBeCloseTo(22_500, 9);
    expect(p.massKg).toBe(10_000);
    expect(p.capacityLossFrac).toBe(0.1);
  });

  it('Given a 20 000 kg tank holding 12 000 kg, When setBaseCapacity(10 000), Then the mass is clamped to 10 000', () => {
    const p = new Propellant(20_000, 0.6);
    expect(p.massKg).toBe(12_000); // precondition
    resizable(p).setBaseCapacity(10_000);
    expect(p.baseCapacityKg).toBe(10_000);
    expect(p.capacityKg).toBe(10_000);
    expect(p.massKg).toBe(10_000);
  });

  it('Given a 20 000 kg tank holding 12 000 kg with loss 0.2, When setBaseCapacity(10 000), Then the mass is clamped to the CURRENT capacity, 8 000', () => {
    const p = new Propellant(20_000, 0.6);
    p.capacityLossFrac = 0.2;
    resizable(p).setBaseCapacity(10_000);
    expect(p.capacityKg).toBeCloseTo(8_000, 9);
    expect(p.massKg).toBeCloseTo(8_000, 9);
    expect(p.capacityLossFrac).toBe(0.2);
  });

  it('Given a tank grown to 25 000, When a save of 24 000 kg is restored, Then 24 000 kg is kept (clamped to the new capacity, not the old)', () => {
    const p = new Propellant(20_000, 0.6);
    resizable(p).setBaseCapacity(25_000);
    p.restore({ massKg: 24_000, capacityLossFrac: 0 });
    expect(p.massKg).toBe(24_000);
  });

  it('Given a tank shrunk to 10 000, When a save of 12 000 kg is restored, Then it is clamped to 10 000', () => {
    const p = new Propellant(20_000, 0.6);
    resizable(p).setBaseCapacity(10_000);
    p.restore({ massKg: 12_000, capacityLossFrac: 0 });
    expect(p.massKg).toBe(10_000);
  });

  it('Given a tank grown to 25 000, When propellant is added, Then it fills to 25 000, not 20 000', () => {
    const p = new Propellant(20_000, 1);
    resizable(p).setBaseCapacity(25_000);
    expect(p.add(10_000)).toBe(5_000);
    expect(p.massKg).toBe(25_000);
    expect(p.fraction).toBe(1);
  });

  it('Given a 20 000 kg tank, When setBaseCapacity(20 000), Then nothing changes (mass, capacity, loss)', () => {
    const p = new Propellant(20_000, 0.5);
    p.capacityLossFrac = 0.1;
    const before = { ...p.snapshot(), cap: p.capacityKg };
    resizable(p).setBaseCapacity(20_000);
    expect({ ...p.snapshot(), cap: p.capacityKg }).toEqual(before);
    expect(p.baseCapacityKg).toBe(20_000);
  });
});
