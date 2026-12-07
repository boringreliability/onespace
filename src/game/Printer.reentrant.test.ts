/**
 * v5 sub-plan 1, Task 4 — one thing its review found (fix round 1).
 *
 *   M1  A build is delivered once, also when someone who hears `build:action`
 *       asks the printer to settle again in that very moment. The printer
 *       announced the finish before it had emptied the slot, so the second
 *       settle found the same build still due and delivered it again: two
 *       FRAMEs for 400 kg of metal.
 *
 * Nothing in the game listens that way today; Task 5 puts the journal on
 * `build:action`, so the rule is pinned before the listener arrives.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import { CARGO_CAPACITY_KG, Cargo } from '@/ship/cargo';
import { recipe } from '@/ship/recipes';
import { ShipState } from '@/ship/ShipState';
import { Printer } from './Printer';

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function rig(raw: { metal?: number }, parts: { frame?: number } = {}) {
  const cargo = new Cargo(CARGO_CAPACITY_KG);
  const ship = new ShipState((stats) => cargo.setCapacity(stats.cargoCapacityKg));
  cargo.restore(raw, parts);
  const world = { playSeconds: 0, cargo, ship };
  const printer = new Printer({ universe: world as unknown as ConstructorParameters<typeof Printer>[0]['universe'] });

  const finishes: string[] = [];
  const finished: string[] = [];
  const built: string[] = [];
  let depth = 0;
  offs.push(
    bus.on('build:action', (e) => {
      if (e.action.kind !== 'build-finish') return;
      finishes.push(e.action.recipe);
      // The listener settles again, as a save taken on the action would.
      if (depth > 3) return;
      depth += 1;
      printer.settle();
      depth -= 1;
    }),
  );
  offs.push(bus.on('build:finished', (e) => finished.push(e.recipe)));
  offs.push(
    bus.on('log', (e) => {
      if (e.text.startsWith('BUILT')) built.push(e.text);
    }),
  );
  const at = (t: number): void => {
    world.playSeconds = t;
    printer.settle();
  };
  return { cargo, ship, printer, finishes, finished, built, at };
}

describe('Printer: a listener that settles again inside build:action (M1)', () => {
  it('Given a FRAME that is due and a build:action listener that calls settle(), When the printer settles, Then the hold has one FRAME, not two', () => {
    const r = rig({ metal: 400 });
    expect(r.printer.start('frame')).toBeNull();
    r.at(recipe('frame').seconds);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.cargo.totalKg).toBe(400);
  });

  it('Given the same, Then build-finish, build:finished and the BUILT line are each seen exactly once, and the slot is free', () => {
    const r = rig({ metal: 400 });
    expect(r.printer.start('frame')).toBeNull();
    r.at(recipe('frame').seconds);
    expect(r.finishes).toEqual(['frame']);
    expect(r.finished).toEqual(['frame']);
    expect(r.built).toEqual(['BUILT · FRAME']);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, waiting: false });
    expect(r.printer.snapshot()).toEqual([]);
  });

  it('Given a CARGO BAY that is due and the same listener, When the printer settles, Then one CARGO BAY is installed (a 12 000 kg hold), not two', () => {
    const r = rig({}, { frame: 3 });
    expect(r.printer.start('cargo-bay')).toBeNull();
    r.at(recipe('cargo-bay').seconds);
    expect(r.ship.installed['cargo-bay']).toBe(1);
    expect(r.cargo.capacityKg).toBe(12_000);
    expect(r.finishes).toEqual(['cargo-bay']);
    expect(r.finished).toEqual(['cargo-bay']);
  });

  it('Given the same listener and later settles on later frames, When time goes on, Then nothing more is delivered', () => {
    const r = rig({ metal: 400 });
    expect(r.printer.start('frame')).toBeNull();
    const done = recipe('frame').seconds;
    r.at(done);
    r.at(done + 1);
    r.at(done + 600);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.finishes).toEqual(['frame']);
  });
});
