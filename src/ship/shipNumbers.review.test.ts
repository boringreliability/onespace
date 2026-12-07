/**
 * v5 sub-plan 1, Task 2 — three things its review found (fix round 1).
 *
 *   M1  The beacon's fill for a 20 000 kg tank must be the very number it was
 *       before the price reference: 0.05 · (20 000 · (1 − loss)), grouped that
 *       way. Grouped as (0.05 · 20 000) · (1 − loss) it is one ulp off for some
 *       losses (0.34 → 659.9999999999999, not 660), and the journal is
 *       replayed and compared.
 *   M2  A count of −0 is stored as 0.
 *   M3  `ShipState.stats` cannot be written to from outside.
 */

import { describe, expect, it } from 'vitest';

import { applyBeacon } from './emergency';
import { Propellant } from './propellant';
import { ShipState } from './ShipState';

describe('the beacon fills a 20 000 kg tank to the very number it did before (M1)', () => {
  it('Given a dry 20 000 kg tank with loss 0.34, When the beacon fills it, Then it holds exactly 660 kg', () => {
    const p = new Propellant(20_000, 0);
    p.capacityLossFrac = 0.34;
    applyBeacon(p);
    expect(p.massKg).toBe(660);
  });

  it('Given every loss from 0 to 0.90 in steps of 0.01, When the beacon fills a 20 000 kg tank, Then the mass is bit for bit 0.05 · (20 000 · (1 − loss))', () => {
    for (let i = 0; i <= 90; i++) {
      const p = new Propellant(20_000, 0);
      p.capacityLossFrac = i / 100;
      const loss = p.capacityLossFrac;
      applyBeacon(p);
      expect(p.massKg, `loss ${loss}`).toBe(0.05 * (20_000 * (1 - loss)));
    }
  });

  it('Given the losses a ship reaches by cannibalizing and repairing (sums of 0.08 and 0.10), When the beacon fills a 20 000 kg tank, Then the mass is bit for bit as before', () => {
    for (let cuts = 0; cuts <= 5; cuts++) {
      for (let repairs = 0; repairs <= 5; repairs++) {
        const p = new Propellant(20_000, 0);
        for (let c = 0; c < cuts; c++) p.capacityLossFrac = p.capacityLossFrac + 0.08;
        for (let r = 0; r < repairs; r++) p.capacityLossFrac = p.capacityLossFrac + 0.1;
        const loss = p.capacityLossFrac;
        applyBeacon(p);
        expect(p.massKg, `${cuts} cuts, ${repairs} repairs`).toBe(0.05 * (20_000 * (1 - loss)));
      }
    }
  });
});

describe('ShipState: a count of −0 (M2)', () => {
  it('Given a fit whose cargo-bay count is −0, When it is restored, Then the stored count is 0, not −0', () => {
    const s = new ShipState();
    s.restore({ installed: { 'cargo-bay': -0 }, inheritedDrive: false });
    expect(Object.is(s.installed['cargo-bay'], 0)).toBe(true);
    expect(s.stats.cargoCapacityKg).toBe(8_000);
  });
});

describe('ShipState.stats cannot be written to (M3)', () => {
  it('Given a new ShipState, When stats is read, Then the object is frozen', () => {
    expect(Object.isFrozen(new ShipState().stats)).toBe(true);
  });

  it('Given a ShipState after install and after restore, When stats is read, Then the object is frozen each time', () => {
    const s = new ShipState();
    s.install('cargo-bay');
    expect(Object.isFrozen(s.stats)).toBe(true);
    s.restore({ installed: { 'tank-section': 1 }, inheritedDrive: true });
    expect(Object.isFrozen(s.stats)).toBe(true);
  });

  it('Given the stats handed to onChange, When they are inspected, Then that object is frozen too', () => {
    const seen: object[] = [];
    const s = new ShipState((stats) => seen.push(stats));
    s.install('beam-emitter');
    expect(seen).toHaveLength(1);
    expect(Object.isFrozen(seen[0])).toBe(true);
  });
});
