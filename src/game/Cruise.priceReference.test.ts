/**
 * v5 sub-plan 1, Task 2 (phase A) — Cruise's own spool check (Cruise.ts, the
 * "refuse to spool what cannot be paid for" guard) reads PRICE_REFERENCE_KG,
 * like the till it guards (Review Focus 1). A 25 000 kg tank that can pay the
 * 100 kg reference spool is not refused for the 125 kg it would cost at its
 * own size.
 *
 * Rig: the opening-orbit rig of Cruise.test.ts (a real FlightModel and
 * Cruise over a one-body world), FA-OFF at the coast detent so every kg that
 * leaves the tank is the cruise bill.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';

import { bus } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import type { ActionName } from '@/core/Input';
import { DEFAULT_SHIP_CONFIG, FlightModel, type ParentBody } from '@/ship/FlightModel';
import { EXHAUST_VELOCITY_KMS, Propellant } from '@/ship/propellant';
import { Cruise, type CruiseWorld } from './Cruise';

const R = 7_240;
const MU = 9.8e-3 * R * R;
const OPENING_ALT = 4_474;
const H = 1 / 60;
/** The reference spool: 0.5 % of 20 000 kg. */
const SPOOL_REF_KG = 100;

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const d of disposers.splice(0)) d();
  bus.emit('target:changed', { id: null, name: null });
});

function facing(dir: Vector3): Quaternion {
  return new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), dir.clone().normalize());
}

/** The opening orbit with a tank of `baseKg` holding `kg`. */
function fuelled(baseKg: number, kg: number) {
  const pos = new Vector3(R + OPENING_ALT, 0, 0);
  const frame: ParentBody = { position: new Vector3(), velocity: new Vector3(), mu: MU, radius: R };
  const flight = new FlightModel(DEFAULT_SHIP_CONFIG);
  flight.setParent(frame);
  flight.teleport(pos, new Vector3(), facing(new Vector3(0, 0, 1)));
  const tank = new Propellant(baseKg, 0);
  tank.add(kg);
  flight.attachPropellant(tank, EXHAUST_VELOCITY_KMS);
  flight.flightAssist = false;

  const body = { spec: { name: 'Remit 31', radius: R }, world: frame.position, frame, soiRadius: 1e6, parent: null };
  const world = {
    flight,
    paused: false,
    nearestGapKm: pos.length() - R,
    nearest: body,
    shipParent: body,
    allBodies: () => [body],
    system: { stars: [{ name: 'Sol', radius: 1 }] },
  } as unknown as CruiseWorld;

  const axes = { pitch: 0, yaw: 0, roll: 0, throttle: 0, strafeX: 0, strafeY: 0, strafeZ: 0 };
  const press = new Set<ActionName>();
  let elapsed = 0;
  const ctx = {
    input: { axes, pressed: (a: ActionName) => press.has(a), held: () => false },
    get elapsed() {
      return elapsed;
    },
  } as unknown as EngineContext;

  const logs: string[] = [];
  disposers.push(bus.on('log', (e) => logs.push(e.text)));
  const cruise = new Cruise({ universe: world });
  cruise.init();
  disposers.push(() => cruise.dispose());

  const step = (): void => {
    flight.update(H);
    (world as { nearestGapKm: number }).nearestGapKm = flight.position.length() - R;
    flight.applyInput(axes, false, false);
    cruise.update(H, ctx);
    press.clear();
    elapsed += H;
  };
  return { cruise, tank, press, logs, step };
}

describe('Cruise spool guard: priced at the reference', () => {
  it('Given a 20 000 kg tank holding 110 kg, When cruise is requested, Then it spools and pays 100 kg (lock: as today)', () => {
    const r = fuelled(20_000, 110);
    r.press.add('cruise');
    r.step();
    expect(r.cruise.drive.phase).toBe('spooling');
    expect(r.tank.massKg).toBeCloseTo(110 - SPOOL_REF_KG, 6);
    expect(r.logs).not.toContain('CRUISE · NO PROPELLANT');
  });

  it('Given a 25 000 kg tank holding 110 kg, When cruise is requested, Then it is not refused: it spools and pays 100 kg', () => {
    const r = fuelled(25_000, 110);
    r.press.add('cruise');
    r.step();
    expect(r.logs).not.toContain('CRUISE · NO PROPELLANT');
    expect(r.cruise.drive.phase).toBe('spooling');
    expect(r.tank.massKg).toBeCloseTo(110 - SPOOL_REF_KG, 6);
  });

  it('Given a full 25 000 kg tank, When cruise is requested, Then the spool paid up front is 100 kg, not 125', () => {
    const r = fuelled(25_000, 25_000);
    r.press.add('cruise');
    r.step();
    expect(r.cruise.drive.phase).toBe('spooling');
    expect(r.tank.massKg).toBeCloseTo(25_000 - SPOOL_REF_KG, 6);
  });

  it('Given a 25 000 kg tank holding 90 kg, When cruise is requested, Then it is refused and logs CRUISE · NO PROPELLANT (lock: as today)', () => {
    const r = fuelled(25_000, 90);
    r.press.add('cruise');
    r.step();
    expect(r.cruise.drive.phase).toBe('idle');
    expect(r.logs).toContain('CRUISE · NO PROPELLANT');
    expect(r.tank.massKg).toBeCloseTo(90, 6);
  });
});
