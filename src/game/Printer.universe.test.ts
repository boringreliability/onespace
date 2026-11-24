/**
 * v5 sub-plan 1, Task 4 (phase A) — the printer on a REAL Universe.
 *
 *  - Review Focus 4: time compression ×100 across a build and a system
 *    change: 600 s in steps of 3.33 s (dt 1/30 at simRate 100 — the per-frame
 *    budget, MAX_SIM_SECONDS_PER_FRAME = 100/30) with an `enterSystem` halfway
 *    (which resets orbitSeconds): the JUMP DRIVE is done exactly once, in the
 *    step where the play time reaches 600.
 *  - The build counts on playSeconds only: in the title the universe ticks
 *    (simulatedSeconds > 0) while playSeconds stands still, and so does the build.
 *  - A CARGO BAY resizes Universe's own hold on the same settle() (Universe
 *    binds ship → cargo, Task 2).
 *
 * Rig: as Universe.playClock.test.ts — a REAL Universe after init, its
 * renderer-bound steps stubbed, the base mode set on the game's `modes`
 * singleton. Printer is reached through a dynamic import.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { EngineContext } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { modes, type BaseMode } from '@/core/Modes';
import type { Cargo } from '@/ship/cargo';
import type { ShipState } from '@/ship/ShipState';
import { Universe } from './Universe';
import { nodeCtx } from './testing/beltFixture';

type PartId = 'frame' | 'circuit' | 'coil';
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

const RENDER_STEPS = ['streamRenderers', 'updateBodies', 'updateStar', 'publishMotionReference', 'refreshAtmosphere'];

function setBase(base: BaseMode): void {
  (modes as unknown as { _base: BaseMode })._base = base;
}

const anyBus = bus as unknown as { on(event: string, fn: (p: unknown) => void): () => void };

const offs: Array<() => void> = [];
beforeEach(() => setBase('flight'));
afterEach(() => {
  for (const off of offs.splice(0)) off();
  setBase('boot');
});

function rig() {
  const ctx = nodeCtx();
  const u = new Universe();
  u.init(ctx);
  const raw = u as unknown as Record<string, unknown>;
  for (const k of RENDER_STEPS) raw[k] = () => undefined;
  const printer = new (needPrinter())({ universe: u });
  offs.push(() => printer.dispose?.());
  const logs: Array<{ text: string; tone?: string }> = [];
  const finished: Array<{ recipe: PrintId }> = [];
  offs.push(bus.on('log', (e) => logs.push({ text: e.text, tone: e.tone })));
  offs.push(anyBus.on('build:finished', (p) => finished.push(p as { recipe: PrintId })));
  /** One frame: the Universe, then the printer (registry order). */
  const frame = (dt: number): void => {
    u.update(dt, ctx);
    printer.update(dt, ctx);
  };
  return { u, ctx, printer, logs, finished, frame };
}

describe('Review Focus 4 — ×100 across a JUMP DRIVE build and a system change', () => {
  it('Given a JUMP DRIVE started in flight at simRate 100, When 200 frames of 1/30 s run (≈3.33 s of play each) with enterSystem after frame 90, Then it is done exactly once, in frame 180, where the play time reaches 600 s (OPEN POINT B: up to float dust)', () => {
    const r = rig();
    r.u.cargo.restore({}, { frame: 6, coil: 4, circuit: 4 });
    expect(r.printer.start('jump-drive')).toBeNull();
    r.u.simRate = 100 as typeof r.u.simRate;
    const t0 = r.u.playSeconds;

    let doneAt = -1;
    const elapsed: number[] = [];
    for (let i = 1; i <= 200; i++) {
      r.frame(1 / 30);
      elapsed.push(r.u.playSeconds - t0);
      if (i === 90) {
        r.u.enterSystem(r.u.system!, r.ctx);
        expect(r.u.orbitSeconds).toBe(0);
      }
      if (doneAt < 0 && r.finished.length > 0) doneAt = i;
    }
    // Precondition: each step really is ~3.33 s of play time.
    expect(elapsed[0]).toBeCloseTo(100 / 30, 6);

    // 180 × 100/30 is 600, but the float sum after frame 180 is 599.9999999999999
    // (measured). OPEN POINT B: "the step where the sum reaches 600" is read as
    // frame 180, so the printer needs a tolerance on "done" (as Mining's
    // DONE_EPS_S = 1e-6 for the same reason); the strict `>=` gives frame 181.
    expect(elapsed[178]).toBeLessThan(600 - 1); // frame 179: well short
    expect(elapsed[179]).toBeCloseTo(600, 9); // frame 180: 600 up to float dust
    expect(doneAt).toBe(180);
    expect(r.finished).toEqual([{ recipe: 'jump-drive' }]);
    expect(r.logs.filter((l) => l.text === 'BUILT · JUMP DRIVE')).toEqual([{ text: 'BUILT · JUMP DRIVE', tone: 'good' }]);
    expect(r.u.ship.installed['jump-drive']).toBe(1);
    expect(r.u.ship.stats.hasJumpDrive).toBe(true);
  });
});

describe('The build counts on playSeconds, not on simulatedSeconds', () => {
  it('Given a FRAME started in flight, When the universe ticks 150 frames of 1/2 s in the title (simulatedSeconds > 0, playSeconds still), Then the FRAME has not moved on', () => {
    const r = rig();
    r.u.cargo.restore({ metal: 400 });
    expect(r.printer.start('frame')).toBeNull();
    setBase('title');
    let sim = 0;
    for (let i = 0; i < 150; i++) {
      r.frame(1 / 2);
      sim += r.u.simulatedSeconds;
    }
    expect(sim).toBeGreaterThan(60); // precondition: the world really ran past the FRAME's time
    expect(r.printer.slots()[0]!.progress).toBe(0);
    expect(r.u.cargo.parts('frame')).toBe(0);
    expect(r.finished).toEqual([]);
  });

  it('Given a FRAME started in flight, When the universe is paused for 120 frames, Then the FRAME has not moved on', () => {
    const r = rig();
    r.u.cargo.restore({ metal: 400 });
    r.printer.start('frame');
    r.u.paused = true;
    for (let i = 0; i < 120; i++) r.frame(1);
    expect(r.printer.slots()[0]!.progress).toBe(0);
    expect(r.finished).toEqual([]);
  });

  it('Given a FRAME started in flight, When 60 play seconds pass in flight frames, Then it is done', () => {
    const r = rig();
    r.u.cargo.restore({ metal: 400 });
    r.printer.start('frame');
    const t0 = r.u.playSeconds;
    while (r.u.playSeconds - t0 < 60 && r.finished.length === 0) r.frame(1 / 2);
    r.frame(1 / 2);
    expect(r.u.cargo.parts('frame')).toBe(1);
    expect(r.finished).toEqual([{ recipe: 'frame' }]);
  });
});

describe("A CARGO BAY resizes Universe's hold on the same settle()", () => {
  it('Given a CARGO BAY building on a real Universe, When the play clock reaches its 180 s and settle() runs, Then u.cargo.capacityKg is 12 000 at once', () => {
    const r = rig();
    r.u.cargo.restore({}, { frame: 3 });
    expect(r.printer.start('cargo-bay')).toBeNull();
    r.u.setPlaySeconds(r.u.playSeconds + 180);
    r.printer.settle();
    expect(r.u.ship.installed['cargo-bay']).toBe(1);
    expect(r.u.cargo.capacityKg).toBe(12_000);
  });
});
