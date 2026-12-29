/**
 * v5 sub-plan 1, Task 4 (phase A) — the printer beside Mining.
 *
 *  - Mining's interruptions are not the printer's (DESIGN-1 §5.5: "Printeren
 *    genbruger ikke Mining's afbrydelser"): opening the resources screen,
 *    cruise and a jump end an extraction, and leave `slots()` alone.
 *  - Review Focus 10: a CARGO BAY finished mid-extraction resizes the hold on
 *    that same settle(), and Mining's MINE bar reads the new size on the next
 *    frame (the registry runs the printer after Mining).
 *
 * Fixture: as Mining.rate.test.ts — a REAL Belt over Fyss (beltRig), its
 * WorldState, the ship 0.2 km from a rich rock's surface, matched. One world
 * object serves both modules: Mining reads { paused, frozen,
 * simulatedSeconds, cargo, flight, shipParent, ship }, the printer
 * { playSeconds, cargo, ship }. The ShipState resizes the hold as
 * Universe.fitShip does. Printer is reached through a dynamic import.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import type { EngineContext } from '@/core/Engine';
import { MINING_KEYS, actionForKey, type ActionName } from '@/core/Input';
import type { AsteroidSpec } from '@/gen/belt';
import { Cargo } from '@/ship/cargo';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { ShipState } from '@/ship/ShipState';
import { Mining, type MiningWorld } from './Mining';
import { beltRig, fyssField } from './testing/beltFixture';

type PartId = 'frame' | 'circuit' | 'coil' | 'core';
type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type PrintId = PartId | ThingId;

interface PrinterView {
  readonly slot: number;
  readonly recipe: PrintId | null;
  readonly progress: number;
  readonly waiting: boolean;
}

interface PrinterLike {
  start(id: PrintId): unknown;
  settle(): void;
  slots(): readonly PrinterView[];
  update(dt: number, ctx: EngineContext): void;
  dispose?(): void;
}

type PrinterCtor = new (opts: {
  universe: { readonly playSeconds: number; readonly cargo: Cargo | null; readonly ship: ShipState };
  onPaid?: () => void;
}) => PrinterLike;

let PrinterClass: PrinterCtor | undefined;

beforeAll(async () => {
  const path = './Printer';
  const m = (await import(/* @vite-ignore */ path).catch(() => ({}))) as { Printer?: PrinterCtor };
  PrinterClass = m.Printer;
});

function needPrinter(): PrinterCtor {
  if (!PrinterClass) throw new Error('src/game/Printer.ts does not export Printer yet');
  return PrinterClass;
}

const H = 1 / 60;

class StubInput {
  private presses = new Set<ActionName>();
  pressKey(code: string): void {
    const a = actionForKey(code);
    if (a) this.presses.add(a);
  }
  pressed(a: ActionName): boolean {
    return this.presses.has(a);
  }
  held(): boolean {
    return false;
  }
  isDown(): boolean {
    return false;
  }
  setThrottle(): void {}
  endFrame(): void {
    this.presses.clear();
  }
}

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function richAsteroid(): AsteroidSpec {
  const a = fyssField(0).asteroids.find((x) => x.composition.ice >= 6_000);
  if (!a) throw new Error('fixture: no asteroid in Fyss field 0 with ≥ 6 t ice');
  return a;
}

function rig(parts: Partial<Record<PartId, number>>) {
  const b = beltRig();
  b.frame();
  const ast = richAsteroid();
  const astWorld = new Vector3();
  const astVel = new Vector3();
  if (!b.belt.asteroidWorld(ast.id, astWorld) || !b.belt.asteroidVelocity(ast.id, astVel)) {
    throw new Error('fixture: the belt does not know the asteroid');
  }
  b.world.flight.worldPosition.copy(astWorld).add(new Vector3(ast.radiusKm + 0.2, 0, 0));
  b.frame();
  const cargo = new Cargo(8_000);
  cargo.restore({}, parts);
  const ship = new ShipState((s) => cargo.setCapacity(s.cargoCapacityKg));
  const tank = new Propellant(PROBE_TANK_CAPACITY_KG, 0.5);
  const world = {
    paused: false,
    frozen: false,
    simulatedSeconds: 0,
    playSeconds: 0,
    cargo,
    flight: { propellant: tank, worldPosition: b.world.flight.worldPosition, velocity: astVel.clone() },
    shipParent: null,
    ship,
  };
  const universe: MiningWorld = world;
  const cruise = { busy: false };
  const warp = { phase: 'idle' };
  const mining = new Mining({ universe, belt: b.belt, worldState: b.worldState, targeting: { targetId: ast.id }, cruise, warp });
  const printer = new (needPrinter())({ universe: world });
  const input = new StubInput();
  const ctx = { input, elapsed: 0 } as unknown as EngineContext;
  mining.init?.(ctx);
  offs.push(() => mining.dispose?.());
  offs.push(() => printer.dispose?.());
  /** One frame: Mining, then the printer (the registry's order); the play clock advances with the sim. */
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      world.simulatedSeconds = H;
      world.playSeconds += H;
      b.frame();
      mining.update(H, ctx);
      printer.update(H, ctx);
      input.endFrame();
    }
  };
  const press = (code: string): void => {
    input.pressKey(code);
    tick();
  };
  const view = (): PrinterView[] => printer.slots().map((s) => ({ slot: s.slot, recipe: s.recipe, progress: s.progress, waiting: s.waiting }));
  return { cargo, ship, world, mining, printer, cruise, warp, tick, press, view };
}

describe('Mining\'s interruptions leave the printer alone', () => {
  it('Given a FRAME building and an extraction running (precondition: running), When Mining.onModeChange(flight → resources), Then the extraction ends and slots() is unchanged', () => {
    const r = rig({});
    r.cargo.restore({ metal: 400 });
    expect(r.printer.start('frame')).toBeNull();
    r.press(MINING_KEYS.mine);
    r.tick(30);
    expect(r.mining.status('mine').kind).toBe('running');
    const before = r.view();
    r.mining.onModeChange('flight', 'resources');
    expect(r.mining.status('mine').kind).not.toBe('running');
    expect(r.view()).toEqual(before);
  });

  it('Given a FRAME building and an extraction running, When cruise engages and a frame runs, Then the extraction ends; the FRAME has only moved on by that frame\'s play time', () => {
    const r = rig({});
    r.cargo.restore({ metal: 400 });
    r.printer.start('frame');
    r.press(MINING_KEYS.mine);
    r.tick(30);
    r.cruise.busy = true;
    r.tick();
    expect(r.mining.status('mine').kind).not.toBe('running');
    const s = r.printer.slots()[0]!;
    expect(s).toMatchObject({ recipe: 'frame', waiting: false });
    expect(s.progress).toBeCloseTo(r.world.playSeconds / 60, 9);
  });

  it('Given a FRAME building and an extraction running, When a jump begins (warp phase not idle) and a frame runs, Then the FRAME keeps building', () => {
    const r = rig({});
    r.cargo.restore({ metal: 400 });
    r.printer.start('frame');
    r.press(MINING_KEYS.mine);
    r.tick(30);
    r.warp.phase = 'charging';
    r.tick();
    expect(r.mining.status('mine').kind).not.toBe('running');
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', waiting: false });
  });

  it('Given a FRAME started at play second 0, When resources, cruise and a jump all pass and the play clock reaches 60, Then the FRAME is done on time, once', () => {
    const r = rig({});
    r.cargo.restore({ metal: 400 });
    r.printer.start('frame');
    r.press(MINING_KEYS.mine);
    r.tick(10);
    r.mining.onModeChange('flight', 'resources');
    r.mining.onModeChange('resources', 'flight');
    r.cruise.busy = true;
    r.tick(10);
    r.cruise.busy = false;
    r.warp.phase = 'charging';
    r.tick(10);
    r.warp.phase = 'idle';
    r.world.playSeconds = 59.9 - H; // the next frame adds H: 59.9
    r.tick();
    expect(r.cargo.parts('frame')).toBe(0);
    r.world.playSeconds = 60 - H + 1e-9; // the next frame reaches 60
    r.tick();
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, waiting: false });
  });
});

describe('Review Focus 10 — a CARGO BAY finished mid-extraction', () => {
  it('Given a CARGO BAY building and an ice extraction running, When the CARGO BAY finishes on a settle(), Then cargo.capacityKg is 12 000 on that same settle, and on the next frame MINE\'s progress is reckoned of 12 000 kg', () => {
    const r = rig({ frame: 3 });
    expect(r.printer.start('cargo-bay')).toBeNull();
    expect(r.cargo.totalKg).toBe(0);
    r.press(MINING_KEYS.mine);
    r.tick(120); // 2 s: one 250 kg bite in the hold, the next begun
    expect(r.mining.status('mine').kind).toBe('running');
    expect(r.cargo.capacityKg).toBe(8_000);

    r.world.playSeconds = 180;
    r.printer.settle();
    expect(r.ship.installed['cargo-bay']).toBe(1);
    expect(r.cargo.capacityKg).toBe(12_000);
    expect(r.cargo.freeKg).toBe(12_000 - r.cargo.totalKg);

    r.tick();
    const st = r.mining.status('mine');
    expect(st.kind).toBe('running');
    // The hold holds only this extraction's ice, so its fill (begun bite included) is shownKg.
    const shown = st.shownKg;
    expect(shown).toBeGreaterThan(0);
    expect(st.progress).toBeCloseTo(shown / 12_000, 9);
    expect(st.progress).not.toBeCloseTo(shown / 8_000, 3);
  });

  it('Given a hold filled to 8 000 kg and a CARGO BAY due, When it finishes, Then freeKg is 4 000 on that settle (the hold-full rule reads the new size)', () => {
    const r = rig({ frame: 3 });
    r.printer.start('cargo-bay');
    r.cargo.restore({ ice: 8_000 });
    expect(r.cargo.freeKg).toBe(0);
    r.world.playSeconds = 180;
    r.printer.settle();
    expect(r.cargo.freeKg).toBe(4_000);
  });
});
