/**
 * v5 sub-plan 1, Task 2 (phase A) — prices do not follow the tank's size
 * (DESIGN-1 §5.2; Review Focus 1). Spool, cruise, jump, beacon and both
 * cannibalizations are priced off a fixed reference, PRICE_REFERENCE_KG =
 * 20 000 kg, not off `baseCapacityKg`. A ship without a TANK SECTION pays
 * exactly what it pays today (R17 unchanged).
 *
 * The beacon's fill becomes BEACON_FILL_FRAC · PRICE_REFERENCE_KG ·
 * (1 − capacityLossFrac). `jumpPropellantRow` keeps showing the price as a
 * share of the CURRENT capacity.
 *
 * Each price has a pair: the "as today" lock with a 20 000 kg tank (passes
 * today, marked), and the 25 000 kg tank that must pay the same kg (fails
 * today: it pays 25/20 as much).
 *
 * The bigger tank is built with today's constructor (`new Propellant(25 000,
 * …)`), the same base capacity a TANK SECTION gives through setBaseCapacity.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import { AU } from '@/gen/types';
import { paidJump } from '@/game/jumpPayment';
import { Cargo, CARGO_CAPACITY_KG, applyCargoAction } from './cargo';
import { applyBeacon, applyCannibalize, cannibalizeYield, payBeacon } from './emergency';
import { PROBE_TANK_CAPACITY_KG, Propellant } from './propellant';
import { applyAction, jumpPropellantRow } from './travelCost';

const REF = 20_000;
const BIG = 25_000;

/** What each price is in kg at the reference (today's numbers). */
const SPOOL_KG = 0.005 * REF; //               100
const LEG_1AU_KG = 0.01 * REF; //              200
const JUMP_12LY_KG = (0.04 + 0.004 * 12) * REF; // 1 760
const CANNIBALIZE_GAIN_KG = 0.03 * REF; //     600
const BEACON_KG = 0.05 * REF; //             1 000

const offs: Array<() => void> = [];
beforeEach(() => {
  offs.push(bus.on('log', () => undefined));
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function full(base: number): Propellant {
  return new Propellant(base, 1);
}
function empty(base: number): Propellant {
  return new Propellant(base, 0);
}

describe('the reference is today\'s tank', () => {
  it('Given the probe, When PROBE_TANK_CAPACITY_KG is read, Then the reference used below (20 000) is today\'s tank (lock: passes today)', () => {
    expect(PROBE_TANK_CAPACITY_KG).toBe(REF);
  });
});

describe('cruise spool', () => {
  it('Given a full 20 000 kg tank, When the cruise spool is paid, Then it costs 100 kg (lock: as today)', () => {
    const p = full(REF);
    const r = applyAction(p, { kind: 'cruise-spool' });
    expect(r.ok).toBe(true);
    expect(r.kg).toBeCloseTo(SPOOL_KG, 9);
  });

  it('Given a full 25 000 kg tank, When the cruise spool is paid, Then it costs the same 100 kg', () => {
    const p = full(BIG);
    const r = applyAction(p, { kind: 'cruise-spool' });
    expect(r.ok).toBe(true);
    expect(r.kg).toBeCloseTo(SPOOL_KG, 9);
    expect(p.massKg).toBeCloseTo(BIG - SPOOL_KG, 9);
  });

  it('Given a 25 000 kg tank holding 110 kg, When the cruise spool is paid, Then it is affordable and 10 kg is left', () => {
    const p = empty(BIG);
    p.add(110);
    const r = applyAction(p, { kind: 'cruise-spool' });
    expect(r.ok).toBe(true);
    expect(p.massKg).toBeCloseTo(10, 9);
  });
});

describe('cruise leg', () => {
  it('Given a full 20 000 kg tank, When 1 AU of cruise is billed, Then it costs 200 kg (lock: as today)', () => {
    const r = applyAction(full(REF), { kind: 'cruise-leg', distanceKm: AU });
    expect(r.kg).toBeCloseTo(LEG_1AU_KG, 6);
  });

  it('Given a full 25 000 kg tank, When 1 AU of cruise is billed, Then it costs the same 200 kg', () => {
    const p = full(BIG);
    const r = applyAction(p, { kind: 'cruise-leg', distanceKm: AU });
    expect(r.ok).toBe(true);
    expect(r.kg).toBeCloseTo(LEG_1AU_KG, 6);
    expect(p.massKg).toBeCloseTo(BIG - LEG_1AU_KG, 6);
  });
});

describe('jump', () => {
  it('Given a full 20 000 kg tank, When a 12 ly jump is paid, Then it costs 1 760 kg (lock: as today)', () => {
    const r = applyAction(full(REF), { kind: 'jump', distanceLy: 12 });
    expect(r.ok).toBe(true);
    expect(r.kg).toBeCloseTo(JUMP_12LY_KG, 6);
  });

  it('Given a full 25 000 kg tank, When a 12 ly jump is paid, Then it costs the same 1 760 kg', () => {
    const p = full(BIG);
    const r = applyAction(p, { kind: 'jump', distanceLy: 12 });
    expect(r.ok).toBe(true);
    expect(r.kg).toBeCloseTo(JUMP_12LY_KG, 6);
    expect(p.massKg).toBeCloseTo(BIG - JUMP_12LY_KG, 6);
  });

  it('Given a 25 000 kg tank holding 1 800 kg, When a 12 ly jump is paid, Then it is affordable and 40 kg is left', () => {
    const p = empty(BIG);
    p.add(1_800);
    const r = applyAction(p, { kind: 'jump', distanceLy: 12 });
    expect(r.ok).toBe(true);
    expect(p.massKg).toBeCloseTo(40, 6);
  });

  it('Given a full 25 000 kg tank, When MapMode\'s paidJump pays a 12 ly jump, Then the tank pays the same 1 760 kg', async () => {
    const p = full(BIG);
    const out = await paidJump({ tank: p, distanceLy: 12, name: 'Vassa', warpIdle: true, engage: () => Promise.resolve() });
    expect(out).toBe('jumped');
    expect(p.massKg).toBeCloseTo(BIG - JUMP_12LY_KG, 6);
  });
});

describe('jumpPropellantRow: the reference price, shown as a share of the CURRENT capacity', () => {
  it('Given a full 20 000 kg tank, When the 12 ly row is shown, Then it reads PROPELLANT 9 % (lock: as today)', () => {
    const row = jumpPropellantRow(full(REF), 12);
    expect(row.text).toBe('PROPELLANT 9 %');
    expect(row.affordable).toBe(true);
  });

  it('Given a full 25 000 kg tank, When the 12 ly row is shown, Then 1 760 of 25 000 reads PROPELLANT 7 %', () => {
    const row = jumpPropellantRow(full(BIG), 12);
    expect(row.text).toBe('PROPELLANT 7 %');
    expect(row.tone).toBe('normal');
    expect(row.affordable).toBe(true);
  });

  it('Given a 25 000 kg tank with loss 0.2 (capacity 20 000), When the 12 ly row is shown, Then 1 760 of 20 000 reads PROPELLANT 9 %', () => {
    const p = full(BIG);
    p.capacityLossFrac = 0.2;
    expect(jumpPropellantRow(p, 12).text).toBe('PROPELLANT 9 %');
  });

  it('Given a 25 000 kg tank holding 1 800 kg, When the 12 ly row is shown, Then it is affordable and not a warning', () => {
    const p = empty(BIG);
    p.add(1_800);
    const row = jumpPropellantRow(p, 12);
    expect(row.affordable).toBe(true);
    expect(row.tone).toBe('normal');
  });
});

describe('tank cannibalization', () => {
  it('Given an empty 20 000 kg tank, When the tank is cannibalized, Then it gains 600 kg (lock: as today)', () => {
    const p = empty(REF);
    expect(applyCannibalize(p, 0).ok).toBe(true);
    expect(p.massKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
  });

  it('Given an empty 25 000 kg tank, When the tank is cannibalized, Then it gains the same 600 kg', () => {
    const p = empty(BIG);
    expect(applyCannibalize(p, 0).ok).toBe(true);
    expect(p.massKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
  });

  it('Given an empty 25 000 kg tank, When cannibalizeYield is asked, Then the gain it offers is 600 kg', () => {
    expect(cannibalizeYield(empty(BIG), 0)!.gainKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
  });

  it('Given an empty 25 000 kg tank, When cannibalized through applyAction, Then it gains the same 600 kg', () => {
    const p = empty(BIG);
    applyAction(p, { kind: 'cannibalize', part: 'tank', timesUsed: 0 });
    expect(p.massKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
  });
});

describe('cargo cannibalization', () => {
  function hold(): Cargo {
    const c = new Cargo(CARGO_CAPACITY_KG);
    c.restore({ metal: 3_000 });
    return c;
  }

  it('Given an empty 20 000 kg tank and 3 t cargo, When the hold is cannibalized, Then the tank gains 600 kg (lock: as today)', () => {
    const p = empty(REF);
    const r = applyCargoAction(hold(), p, { kind: 'cannibalize-cargo' });
    expect(r.ok).toBe(true);
    expect(r.fuelKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
  });

  it('Given an empty 25 000 kg tank and 3 t cargo, When the hold is cannibalized, Then the tank gains the same 600 kg', () => {
    const p = empty(BIG);
    const r = applyCargoAction(hold(), p, { kind: 'cannibalize-cargo' });
    expect(r.ok).toBe(true);
    expect(r.fuelKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
    expect(p.massKg).toBeCloseTo(CANNIBALIZE_GAIN_KG, 9);
  });
});

describe('beacon: BEACON_FILL_FRAC · PRICE_REFERENCE_KG · (1 − loss)', () => {
  it('Given a 20 000 kg tank, When the beacon fills it, Then it holds 1 000 kg (lock: as today)', () => {
    const p = full(REF);
    applyBeacon(p);
    expect(p.massKg).toBeCloseTo(BEACON_KG, 9);
  });

  it('Given a 20 000 kg tank with loss 0.1, When the beacon fills it, Then it holds 900 kg (lock: as today)', () => {
    const p = full(REF);
    p.capacityLossFrac = 0.1;
    applyBeacon(p);
    expect(p.massKg).toBeCloseTo(900, 9);
  });

  it('Given a 25 000 kg tank, When the beacon fills it, Then it holds the same 1 000 kg', () => {
    const p = full(BIG);
    applyBeacon(p);
    expect(p.massKg).toBeCloseTo(BEACON_KG, 9);
  });

  it('Given a 25 000 kg tank with loss 0.1, When the beacon fills it, Then it holds 900 kg — the loss scales the reference', () => {
    const p = full(BIG);
    p.capacityLossFrac = 0.1;
    applyBeacon(p);
    expect(p.massKg).toBeCloseTo(900, 9);
  });

  it('Given a 25 000 kg tank, When the beacon is paid through applyAction, Then it holds 1 000 kg', () => {
    const p = empty(BIG);
    applyAction(p, { kind: 'beacon' });
    expect(p.massKg).toBeCloseTo(BEACON_KG, 9);
  });

  it('Given a 25 000 kg tank and a hold, When payBeacon runs, Then the tank holds 1 000 kg', () => {
    const p = empty(BIG);
    const c = new Cargo(CARGO_CAPACITY_KG);
    c.restore({ ice: 500 });
    payBeacon(p, c, null, 'Fyss');
    expect(p.massKg).toBeCloseTo(BEACON_KG, 9);
    expect(c.totalKg).toBe(0);
  });
});
