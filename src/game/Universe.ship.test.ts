/**
 * v5 sub-plan 1, Task 2 (phase A) — Universe owns a ShipState, and its
 * numbers reach the hold and the tank on the same call (DESIGN-1 §5.2: "En
 * ting installeres i det øjeblik, den er færdig, og ændrer tallet med det
 * samme").
 *
 * Assumed surface on Universe (src/game/Universe.ts):
 *
 *   readonly ship: ShipState
 *     // its onChange calls cargo.setCapacity(stats.cargoCapacityKg) and the
 *     // tank's setBaseCapacity(stats.tankBaseCapacityKg) — also for a tank
 *     // attached later with flight.attachPropellant.
 *
 * Choice this file pins (phase A, for the owner's approval): a tank attached
 * AFTER an install has the ship's base capacity at once, before any frame —
 * so a save restored straight after attaching (SaveGame) clamps its mass to
 * the right tank.
 *
 * Rig: a REAL Universe, not initialised (the hold and the tank exist from the
 * constructor). The new member is reached through a local type, so typecheck
 * stays clean while it does not exist.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { EXHAUST_VELOCITY_KMS, PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { Universe } from './Universe';

type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';

interface ShipStats {
  readonly tankBaseCapacityKg: number;
  readonly cargoCapacityKg: number;
  readonly mineRateKgS: number;
  readonly printers: number;
  readonly hasJumpDrive: boolean;
  readonly jumpRangeLy: number;
}

interface ShipLike {
  readonly installed: Readonly<Record<ThingId, number>>;
  readonly stats: ShipStats;
  install(thing: ThingId): void;
  restore(s: { installed: Partial<Record<ThingId, number>>; inheritedDrive: boolean }): void;
}

function ship(u: Universe): ShipLike {
  const s = (u as unknown as { ship?: Partial<ShipLike> }).ship;
  if (!s || typeof s.install !== 'function' || typeof s.restore !== 'function') {
    throw new Error('Universe has no ship (ShipState) yet');
  }
  return s as ShipLike;
}

let DEFAULT: ShipStats | undefined;
beforeAll(async () => {
  const path = '../ship/shipStats';
  const m = (await import(/* @vite-ignore */ path).catch(() => ({}))) as { DEFAULT_SHIP_STATS?: ShipStats };
  DEFAULT = m.DEFAULT_SHIP_STATS;
});
function defaults(): ShipStats {
  if (!DEFAULT) throw new Error('src/ship/shipStats.ts does not export DEFAULT_SHIP_STATS yet');
  return DEFAULT;
}

function tank(u: Universe): Propellant {
  const p = u.flight.propellant;
  if (!p) throw new Error('fixture: the Universe has no tank');
  return p;
}

describe('Universe.ship: a new game', () => {
  it('Given a new Universe, Then its hold is 8 000 kg and its tank 20 000 kg holding 12 000 (lock: as today)', () => {
    const u = new Universe();
    expect(u.cargo.capacityKg).toBe(8_000);
    expect(tank(u).baseCapacityKg).toBe(PROBE_TANK_CAPACITY_KG);
    expect(tank(u).massKg).toBe(12_000);
  });

  it('Given a new Universe, Then ship.stats is DEFAULT_SHIP_STATS and nothing is installed', () => {
    const u = new Universe();
    expect(ship(u).stats).toEqual(defaults());
    expect(Object.values(ship(u).installed).every((n) => n === 0)).toBe(true);
  });

  it('Given a new Universe, Then the hold and the tank already match ship.stats', () => {
    const u = new Universe();
    expect(u.cargo.capacityKg).toBe(ship(u).stats.cargoCapacityKg);
    expect(tank(u).baseCapacityKg).toBe(ship(u).stats.tankBaseCapacityKg);
  });
});

describe('Universe.ship: install reaches the hold and the tank on the same call', () => {
  it("Given a new Universe, When ship.install('cargo-bay'), Then cargo.capacityKg is 12 000 at once", () => {
    const u = new Universe();
    ship(u).install('cargo-bay');
    expect(u.cargo.capacityKg).toBe(12_000);
    expect(u.cargo.freeKg).toBe(12_000);
  });

  it("Given a new Universe, When ship.install('cargo-bay') twice, Then cargo.capacityKg is 16 000", () => {
    const u = new Universe();
    ship(u).install('cargo-bay');
    ship(u).install('cargo-bay');
    expect(u.cargo.capacityKg).toBe(16_000);
  });

  it("Given a new Universe, When ship.install('tank-section'), Then the tank's base capacity is 25 000 at once and its 12 000 kg are kept", () => {
    const u = new Universe();
    ship(u).install('tank-section');
    expect(tank(u).baseCapacityKg).toBe(25_000);
    expect(tank(u).capacityKg).toBe(25_000);
    expect(tank(u).massKg).toBe(12_000);
  });

  it("Given a damaged tank (loss 0.1), When ship.install('tank-section'), Then capacity is 22 500 and the loss is kept", () => {
    const u = new Universe();
    tank(u).capacityLossFrac = 0.1;
    ship(u).install('tank-section');
    expect(tank(u).capacityKg).toBeCloseTo(22_500, 9);
    expect(tank(u).capacityLossFrac).toBe(0.1);
  });

  it("Given a new Universe, When ship.install('beam-emitter'), Then ship.stats.mineRateKgS is 225 (what Mining reads)", () => {
    const u = new Universe();
    ship(u).install('beam-emitter');
    expect(ship(u).stats.mineRateKgS).toBe(225);
    const world = u as unknown as { ship?: { stats: { mineRateKgS: number } } };
    expect(world.ship?.stats.mineRateKgS).toBe(225);
  });
});

describe('Universe.ship: a tank attached later', () => {
  it("Given a tank-section installed, When a new 20 000 kg tank is attached with flight.attachPropellant, Then it has base capacity 25 000 at once", () => {
    const u = new Universe();
    ship(u).install('tank-section');
    const fresh = new Propellant(PROBE_TANK_CAPACITY_KG, 0.4);
    u.flight.attachPropellant(fresh, EXHAUST_VELOCITY_KMS);
    expect(tank(u)).toBe(fresh);
    expect(fresh.baseCapacityKg).toBe(25_000);
    expect(fresh.massKg).toBe(8_000);
  });

  it('Given a tank-section installed and a new tank attached, When a save of 24 000 kg is restored into it, Then 24 000 kg is kept', () => {
    const u = new Universe();
    ship(u).install('tank-section');
    u.flight.attachPropellant(new Propellant(PROBE_TANK_CAPACITY_KG, 0), EXHAUST_VELOCITY_KMS);
    tank(u).restore({ massKg: 24_000, capacityLossFrac: 0 });
    expect(tank(u).massKg).toBe(24_000);
  });

  it('Given a new tank attached, When a tank-section is installed afterwards, Then the attached tank grows to 25 000', () => {
    const u = new Universe();
    const fresh = new Propellant(PROBE_TANK_CAPACITY_KG, 0.4);
    u.flight.attachPropellant(fresh, EXHAUST_VELOCITY_KMS);
    ship(u).install('tank-section');
    expect(fresh.baseCapacityKg).toBe(25_000);
  });

  it('Given the tank detached (null), When a tank-section is installed, Then nothing throws and the hold still follows', () => {
    const u = new Universe();
    u.flight.attachPropellant(null, EXHAUST_VELOCITY_KMS);
    expect(() => ship(u).install('tank-section')).not.toThrow();
    expect(() => ship(u).install('cargo-bay')).not.toThrow();
    expect(u.cargo.capacityKg).toBe(12_000);
  });
});

describe('Universe.ship: restore sets the capacity before the contents (Review Focus 7)', () => {
  it('Given a new Universe, When ship.restore gives two cargo-bays and then 15 000 kg is restored into the hold, Then nothing is clipped', () => {
    const u = new Universe();
    ship(u).restore({ installed: { 'cargo-bay': 2 }, inheritedDrive: false });
    expect(u.cargo.capacityKg).toBe(16_000);
    u.cargo.restore({ ice: 9_000, metal: 6_000 });
    expect(u.cargo.totalKg).toBe(15_000);
  });

  it('Given a ship with a cargo-bay and a tank-section, When ship.restore gives nothing installed, Then the hold is 8 000 and the tank 20 000 again', () => {
    const u = new Universe();
    ship(u).install('cargo-bay');
    ship(u).install('tank-section');
    ship(u).restore({ installed: {}, inheritedDrive: false });
    expect(u.cargo.capacityKg).toBe(8_000);
    expect(tank(u).baseCapacityKg).toBe(20_000);
  });
});
