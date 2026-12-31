/**
 * v5 sub-plan 1, Task 4 (phase A) — the printer on board (DESIGN-1 §5.5).
 *
 * Assumed surface (src/game/Printer.ts, from the task brief):
 *
 *   interface PrinterView { readonly slot: number; readonly recipe: PrintId | null;
 *                           readonly progress: number; readonly waiting: boolean }
 *   class Printer implements GameModule {
 *     readonly name = 'printer';
 *     constructor(opts: { universe: { readonly playSeconds: number;
 *       readonly cargo: Cargo | null; readonly ship: ShipState }; onPaid?: () => void });
 *     refusal(id: PrintId): BuildRefusal | null   // no side effect
 *     start(id: PrintId): BuildRefusal | null     // null = started: build-start through
 *       // applyBuildAction, done at playSeconds + recipe.seconds, onPaid() called;
 *       // a refusal is ONE 'warn' log line with refusalText and changes nothing
 *     settle(): void   // slots in order; time up: a thing, or a part with room →
 *       // build-finish, ship.install for a thing, log `BUILT · <NAME>` (tone
 *       // 'good'), build:finished { recipe }, slot free; a part without room
 *       // stays (waiting) and is tried again next settle(). update() calls settle().
 *     slots(): readonly PrinterView[]   // length stats.printers; progress 0..1, 1 while waiting
 *     // no cancel, no queue, no onModeChange
 *   }
 *   GameEvents['build:finished'] = { recipe: PrintId }
 *
 * The log is the bus's 'log' event ({ text, tone }), the channel Mining logs
 * on today (Mining.ts `log()`).
 *
 * Rig: a plain universe object { playSeconds, cargo, ship } whose clock the
 * test sets by hand; a REAL Cargo and a REAL ShipState whose onChange resizes
 * the hold, as Universe.fitShip does. It also carries simulatedSeconds and
 * orbitSeconds set huge, so a printer that read them would finish at once.
 * The module, the event and `build:finished` are reached through local types
 * and a dynamic import, so `npm run typecheck` stays clean.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { EngineContext } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { Cargo, applyCargoAction } from '@/ship/cargo';
import { payBeacon } from '@/ship/emergency';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { ShipState } from '@/ship/ShipState';

type Resource = 'ice' | 'metal' | 'silicate' | 'rare';
type PartId = 'frame' | 'circuit' | 'coil' | 'core';
type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type PrintId = PartId | ThingId;

type BuildRefusal =
  | { reason: 'unknown' }
  | { reason: 'cap' }
  | { reason: 'need'; item: Resource | PartId }
  | { reason: 'hold-full' }
  | { reason: 'printer-busy' };

interface PrinterView {
  readonly slot: number;
  readonly recipe: PrintId | null;
  readonly progress: number;
  readonly waiting: boolean;
}

interface PrinterLike {
  readonly name: string;
  refusal(id: PrintId): BuildRefusal | null;
  start(id: PrintId): BuildRefusal | null;
  settle(): void;
  slots(): readonly PrinterView[];
  update(dt: number, ctx: EngineContext): void;
  init?(ctx: EngineContext): void | Promise<void>;
  dispose?(): void;
}

interface World {
  playSeconds: number;
  cargo: Cargo | null;
  ship: ShipState;
  simulatedSeconds: number;
  orbitSeconds: number;
}

type PrinterCtor = new (opts: { universe: World; onPaid?: () => void }) => PrinterLike;

let PrinterClass: PrinterCtor | undefined;

beforeAll(async () => {
  const path = './Printer';
  const m = (await import(/* @vite-ignore */ path).catch(() => ({}))) as { Printer?: PrinterCtor };
  PrinterClass = m.Printer;
});

function need(): PrinterCtor {
  if (!PrinterClass) throw new Error('src/game/Printer.ts does not export Printer yet');
  return PrinterClass;
}

/** The bus, widened: `build:finished` is not in GameEvents yet. */
const anyBus = bus as unknown as { on(event: string, fn: (p: unknown) => void): () => void };

type BuildSeen = { action: { kind: string; recipe?: string }; result: { ok: boolean; reason?: string } };
type LogSeen = { text: string; tone?: string };

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.useRealTimers();
});

interface RigOpts {
  raw?: Partial<Record<Resource, number>>;
  parts?: Partial<Record<PartId, number>>;
  installed?: Partial<Record<ThingId, number>>;
  inheritedDrive?: boolean;
  /** The play clock when the rig is made. */
  at?: number;
  noCargo?: boolean;
}

function rig(o: RigOpts = {}) {
  const cargo = new Cargo(8_000);
  const ship = new ShipState((s) => cargo.setCapacity(s.cargoCapacityKg));
  if (o.installed || o.inheritedDrive) ship.restore({ installed: o.installed ?? {}, inheritedDrive: o.inheritedDrive === true });
  cargo.restore(o.raw ?? {}, o.parts ?? {});
  const world: World = { playSeconds: o.at ?? 0, cargo: o.noCargo ? null : cargo, ship, simulatedSeconds: 1e6, orbitSeconds: 1e6 };
  let paid = 0;
  const printer = new (need())({ universe: world, onPaid: () => (paid += 1) });
  const ctx = { input: { pressed: () => false }, elapsed: 0 } as unknown as EngineContext;
  void printer.init?.(ctx);
  offs.push(() => printer.dispose?.());

  const logs: LogSeen[] = [];
  const builds: BuildSeen[] = [];
  const finished: Array<{ recipe: PrintId }> = [];
  offs.push(bus.on('log', (e) => logs.push({ text: e.text, tone: e.tone })));
  offs.push(anyBus.on('build:action', (p) => builds.push(p as BuildSeen)));
  offs.push(anyBus.on('build:finished', (p) => finished.push(p as { recipe: PrintId })));

  /** Move the play clock to `t` and settle once. */
  const at = (t: number): void => {
    world.playSeconds = t;
    printer.settle();
  };
  /** A plain copy of the slots, for "unchanged". */
  const view = (): PrinterView[] => printer.slots().map((s) => ({ slot: s.slot, recipe: s.recipe, progress: s.progress, waiting: s.waiting }));
  const starts = () => builds.filter((b) => b.action.kind === 'build-start');
  const finishes = () => builds.filter((b) => b.action.kind === 'build-finish');
  return { cargo, ship, world, printer, ctx, logs, builds, finished, at, view, starts, finishes, paid: () => paid };
}

/** Put `kg` of ice in through the hold's own action (as a mining bite would). */
function mineIce(c: Cargo, kg: number): void {
  applyCargoAction(c, null, { kind: 'mine', asteroidId: 'test-rock', resource: 'ice', kg });
}

describe('Printer: the module', () => {
  it("Given a Printer, Then its name is 'printer'", () => {
    expect(rig().printer.name).toBe('printer');
  });

  it('Given a Printer, Then it has no onModeChange: nothing interrupts it', () => {
    const p = rig().printer as unknown as Record<string, unknown>;
    expect(p.onModeChange).toBeUndefined();
  });

  it('Given a Printer, Then it has no cancel and no queue method (no annullering, ingen kø)', () => {
    const p = rig().printer as unknown as Record<string, unknown>;
    for (const k of ['cancel', 'abort', 'queue', 'enqueue']) expect(p[k], k).toBeUndefined();
  });

  it('Given the standard ship (one printer), Then slots() has one idle slot: recipe null, progress 0, not waiting', () => {
    const s = rig().printer.slots();
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ recipe: null, progress: 0, waiting: false });
  });

  it('Given a ship with a PRINTER installed, Then slots() has two idle slots, numbered 0 and 1 (OPEN POINT: slot is the 0-based index)', () => {
    const s = rig({ installed: { printer: 1 } }).printer.slots();
    expect(s).toHaveLength(2);
    expect(s.map((x) => x.slot)).toEqual([0, 1]);
  });
});

describe('Printer.start: FRAME with 400 kg metal', () => {
  it('Given 400 kg metal, When start(frame), Then null, metal 0, one build:action build-start frame (ok), onPaid once, and slots()[0] is { recipe: frame, progress: 0, waiting: false }', () => {
    const r = rig({ raw: { metal: 400 } });
    expect(r.printer.start('frame')).toBeNull();
    expect(r.cargo.kg('metal')).toBe(0);
    expect(r.builds).toHaveLength(1);
    expect(r.builds[0]!.action).toEqual({ kind: 'build-start', recipe: 'frame' });
    expect(r.builds[0]!.result.ok).toBe(true);
    expect(r.paid()).toBe(1);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', progress: 0, waiting: false });
  });

  it('Given a started FRAME, Then the start logs nothing and finishes nothing (no part yet, no build:finished)', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    expect(r.logs).toEqual([]);
    expect(r.finished).toEqual([]);
    expect(r.cargo.parts('frame')).toBe(0);
  });

  it("Given 399 kg metal, When start(frame), Then it answers { need, metal }, the log has exactly one line 'NEED METAL' with tone 'warn', nothing is taken, onPaid is not called, no build:action, and the slot stays idle", () => {
    const r = rig({ raw: { metal: 399 } });
    expect(r.printer.start('frame')).toEqual({ reason: 'need', item: 'metal' });
    expect(r.logs).toEqual([{ text: 'NEED METAL', tone: 'warn' }]);
    expect(r.cargo.kg('metal')).toBe(399);
    expect(r.paid()).toBe(0);
    expect(r.builds).toEqual([]);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, progress: 0, waiting: false });
  });

  it("Given a FRAME running and 400 kg metal left, When start(frame) again, Then { printer-busy }, one 'PRINTER BUSY' warn line, the 400 kg are still there, onPaid stays at 1 and there is still one build-start", () => {
    const r = rig({ raw: { metal: 800 } });
    expect(r.printer.start('frame')).toBeNull();
    r.logs.length = 0;
    expect(r.printer.start('frame')).toEqual({ reason: 'printer-busy' });
    expect(r.logs).toEqual([{ text: 'PRINTER BUSY', tone: 'warn' }]);
    expect(r.cargo.kg('metal')).toBe(400);
    expect(r.paid()).toBe(1);
    expect(r.starts()).toHaveLength(1);
  });

  it("Given 2 CARGO BAY installed and 3 FRAME, When start(cargo-bay), Then { cap }, one 'BUILT' warn line, the 3 FRAME are still there", () => {
    const r = rig({ installed: { 'cargo-bay': 2 }, parts: { frame: 3 } });
    expect(r.printer.start('cargo-bay')).toEqual({ reason: 'cap' });
    expect(r.logs).toEqual([{ text: 'BUILT', tone: 'warn' }]);
    expect(r.cargo.parts('frame')).toBe(3);
    expect(r.paid()).toBe(0);
    expect(r.builds).toEqual([]);
  });

  it("Given an inherited drive and the JUMP DRIVE's price, When start(jump-drive), Then { cap } and one 'BUILT' warn line; nothing is taken", () => {
    const r = rig({ inheritedDrive: true, parts: { frame: 6, coil: 4, circuit: 4 } });
    expect(r.printer.start('jump-drive')).toEqual({ reason: 'cap' });
    expect(r.logs).toEqual([{ text: 'BUILT', tone: 'warn' }]);
    expect(r.cargo.partsSnapshot()).toEqual({ frame: 6, circuit: 4, coil: 4, core: 0, drone: 0 });
  });

  it("Given 2 FRAME, When start(cargo-bay), Then { need, frame } and one 'NEED FRAME' warn line", () => {
    const r = rig({ parts: { frame: 2 } });
    expect(r.printer.start('cargo-bay')).toEqual({ reason: 'need', item: 'frame' });
    expect(r.logs).toEqual([{ text: 'NEED FRAME', tone: 'warn' }]);
    expect(r.cargo.parts('frame')).toBe(2);
  });

  it("Given 20 kg rare and no silicate, When start(circuit), Then one 'NEED SILICATE' warn line", () => {
    const r = rig({ raw: { rare: 20 } });
    expect(r.printer.start('circuit')).toEqual({ reason: 'need', item: 'silicate' });
    expect(r.logs).toEqual([{ text: 'NEED SILICATE', tone: 'warn' }]);
  });
});

describe('Printer.refusal: the same answer as start, without a side effect', () => {
  it('Given 399 kg metal, When refusal(frame), Then { need, metal } and nothing is logged, taken, paid or announced', () => {
    const r = rig({ raw: { metal: 399 } });
    expect(r.printer.refusal('frame')).toEqual({ reason: 'need', item: 'metal' });
    expect(r.logs).toEqual([]);
    expect(r.builds).toEqual([]);
    expect(r.paid()).toBe(0);
    expect(r.cargo.kg('metal')).toBe(399);
  });

  it('Given 400 kg metal, When refusal(frame) is asked ten times, Then null each time and the FRAME is not started (metal 400, slot idle)', () => {
    const r = rig({ raw: { metal: 400 } });
    for (let i = 0; i < 10; i++) expect(r.printer.refusal('frame')).toBeNull();
    expect(r.cargo.kg('metal')).toBe(400);
    expect(r.printer.slots()[0]!.recipe).toBeNull();
    expect(r.builds).toEqual([]);
    expect(r.paid()).toBe(0);
  });

  it('Given a FRAME running, When refusal(frame), Then { printer-busy }, and no log line', () => {
    const r = rig({ raw: { metal: 800 } });
    r.printer.start('frame');
    r.logs.length = 0;
    expect(r.printer.refusal('frame')).toEqual({ reason: 'printer-busy' });
    expect(r.logs).toEqual([]);
  });
});

describe('Printer.settle: the build counts down on playSeconds', () => {
  it('Given a FRAME started at play second 100, When the clock is 159.9 and settle(), Then nothing: no FRAME, no log, no build:finished, the slot still holds frame', () => {
    const r = rig({ raw: { metal: 400 }, at: 100 });
    r.printer.start('frame');
    r.at(159.9);
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.logs).toEqual([]);
    expect(r.finished).toEqual([]);
    expect(r.finishes()).toEqual([]);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', waiting: false });
  });

  it('Given a FRAME started at play second 100, When the clock is 130, Then its progress is 0.5', () => {
    const r = rig({ raw: { metal: 400 }, at: 100 });
    r.printer.start('frame');
    r.at(130);
    expect(r.printer.slots()[0]!.progress).toBeCloseTo(0.5, 9);
  });

  it("Given a FRAME started at play second 100, When the clock is 160 and settle(), Then FRAME 1 in the hold, the log is exactly one line 'BUILT · FRAME' with tone 'good', one build:finished { recipe: frame }, one build-finish (ok), and the slot is free", () => {
    const r = rig({ raw: { metal: 400 }, at: 100 });
    r.printer.start('frame');
    r.at(160);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.logs).toEqual([{ text: 'BUILT · FRAME', tone: 'good' }]);
    expect(r.finished).toEqual([{ recipe: 'frame' }]);
    expect(r.finishes()).toHaveLength(1);
    expect(r.finishes()[0]!.action).toEqual({ kind: 'build-finish', recipe: 'frame' });
    expect(r.finishes()[0]!.result.ok).toBe(true);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, progress: 0, waiting: false });
  });

  it('Given a FRAME started at 0, When update() is called at play second 60 (not settle), Then it finishes too: update calls settle', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    r.world.playSeconds = 60;
    r.printer.update(1 / 60, r.ctx);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.finished).toEqual([{ recipe: 'frame' }]);
  });

  it('Given a FRAME started at 0 and the clock standing at 30, When settle() is called 10 000 times, Then nothing finishes and the progress stays 0.5', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    r.world.playSeconds = 30;
    for (let i = 0; i < 10_000; i++) r.printer.settle();
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.finished).toEqual([]);
    expect(r.printer.slots()[0]!.progress).toBeCloseTo(0.5, 9);
  });

  it('Given a FRAME started at 0 and the clock standing at 0, When update() runs 1 000 frames with dt 1 s (simulatedSeconds and orbitSeconds huge), Then nothing finishes: only playSeconds counts', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    for (let i = 0; i < 1_000; i++) {
      r.world.simulatedSeconds = 1_000;
      r.world.orbitSeconds += 1_000;
      r.printer.update(1, r.ctx);
    }
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.finished).toEqual([]);
    expect(r.printer.slots()[0]!.progress).toBe(0);
  });

  it('Given a FRAME started at 0 and the clock standing at 0, When the wall clock moves one hour on, Then settle() finishes nothing', () => {
    vi.useFakeTimers();
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    vi.advanceTimersByTime(3_600_000);
    vi.setSystemTime(Date.now() + 3_600_000);
    r.printer.settle();
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.finished).toEqual([]);
  });
});

describe('Printer: exactly once', () => {
  it('Given a FRAME finished at 60, When settle() runs on at 60, 61, 200 and 10 000, Then still: one build-start, onPaid once, one build-finish, one build:finished, one BUILT · FRAME, FRAME 1', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    for (const t of [60, 60, 61, 200, 10_000]) r.at(t);
    expect(r.starts()).toHaveLength(1);
    expect(r.paid()).toBe(1);
    expect(r.finishes()).toHaveLength(1);
    expect(r.finished).toHaveLength(1);
    expect(r.logs.filter((l) => l.text === 'BUILT · FRAME')).toHaveLength(1);
    expect(r.cargo.parts('frame')).toBe(1);
  });

  it('Given a FRAME whose time is long past (clock jumps from 0 to 10 000), When settle(), Then exactly one FRAME, not one per 60 s', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    r.at(10_000);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.finished).toHaveLength(1);
  });

  it('Given a CARGO BAY finished, When settle() runs on, Then ship.install was called exactly once', () => {
    const r = rig({ parts: { frame: 3 } });
    const install = vi.spyOn(r.ship, 'install');
    r.printer.start('cargo-bay');
    for (const t of [180, 180, 500, 5_000]) r.at(t);
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith('cargo-bay');
    expect(r.ship.installed['cargo-bay']).toBe(1);
  });
});

describe('Printer: things are installed the moment they are done', () => {
  it("Given a CARGO BAY started at 0, When the clock is 179.9, Then nothing is installed and the hold is still 8 000 kg", () => {
    const r = rig({ parts: { frame: 3 } });
    expect(r.printer.start('cargo-bay')).toBeNull();
    expect(r.cargo.parts('frame')).toBe(0);
    r.at(179.9);
    expect(r.ship.installed['cargo-bay']).toBe(0);
    expect(r.cargo.capacityKg).toBe(8_000);
  });

  it("Given a CARGO BAY started at 0, When the clock is 180 and settle(), Then installed['cargo-bay'] is 1 and cargo.capacityKg is 12 000 on that same settle, one 'BUILT · CARGO BAY' (good), one build:finished { cargo-bay }, the slot free, no part in the hold", () => {
    const r = rig({ parts: { frame: 3 } });
    r.printer.start('cargo-bay');
    r.at(180);
    expect(r.ship.installed['cargo-bay']).toBe(1);
    expect(r.cargo.capacityKg).toBe(12_000);
    expect(r.logs).toEqual([{ text: 'BUILT · CARGO BAY', tone: 'good' }]);
    expect(r.finished).toEqual([{ recipe: 'cargo-bay' }]);
    expect(r.finishes()).toHaveLength(1);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, waiting: false });
    expect(r.cargo.partsSnapshot()).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
  });

  it('Given a CARGO BAY due with a full hold (8 000 kg ice), When settle(), Then it is installed all the same: a thing never waits for room', () => {
    const r = rig({ parts: { frame: 3 } });
    r.printer.start('cargo-bay');
    mineIce(r.cargo, 8_000);
    expect(r.cargo.freeKg).toBe(0);
    r.at(180);
    expect(r.ship.installed['cargo-bay']).toBe(1);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, waiting: false });
    expect(r.cargo.freeKg).toBe(4_000);
  });

  it("Given a PRINTER started at 0 (4 FRAME, 2 CIRCUIT, 1 COIL), When the clock is 300 and settle(), Then slots() has length 2, both free, and the log says 'BUILT · PRINTER'", () => {
    const r = rig({ parts: { frame: 4, circuit: 2, coil: 1 } });
    expect(r.printer.start('printer')).toBeNull();
    r.at(300);
    expect(r.ship.stats.printers).toBe(2);
    expect(r.printer.slots()).toHaveLength(2);
    for (const s of r.printer.slots()) expect(s).toMatchObject({ recipe: null, waiting: false });
    expect(r.logs).toEqual([{ text: 'BUILT · PRINTER', tone: 'good' }]);
  });

  it("Given a JUMP DRIVE started at 0, When the clock is 600, Then the ship has a jump drive, 'BUILT · JUMP DRIVE' is logged once (good), and build:finished { jump-drive } once", () => {
    const r = rig({ parts: { frame: 6, coil: 4, core: 1 } });
    expect(r.printer.start('jump-drive')).toBeNull();
    r.at(599.9);
    expect(r.ship.stats.hasJumpDrive).toBe(false);
    r.at(600);
    expect(r.ship.installed['jump-drive']).toBe(1);
    expect(r.ship.stats.hasJumpDrive).toBe(true);
    expect(r.logs).toEqual([{ text: 'BUILT · JUMP DRIVE', tone: 'good' }]);
    expect(r.finished).toEqual([{ recipe: 'jump-drive' }]);
  });

  it('Given TANK SECTION and BEAM EMITTER (two printers), When both finish, Then the log has BUILT · TANK SECTION and BUILT · BEAM EMITTER, both good', () => {
    const r = rig({ installed: { printer: 1 }, parts: { frame: 3, circuit: 2, coil: 2 } });
    expect(r.printer.start('tank-section')).toBeNull();
    expect(r.printer.start('beam-emitter')).toBeNull();
    r.at(240);
    expect(r.logs).toContainEqual({ text: 'BUILT · TANK SECTION', tone: 'good' });
    expect(r.logs).toContainEqual({ text: 'BUILT · BEAM EMITTER', tone: 'good' });
    expect(r.ship.installed['tank-section']).toBe(1);
    expect(r.ship.installed['beam-emitter']).toBe(1);
  });
});

describe('Printer: a part without room waits in the printer (HOLD FULL), nothing is lost', () => {
  /** A FRAME started at 0, then the hold filled to the brim. */
  function fullAtFinish() {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    mineIce(r.cargo, 8_000);
    expect(r.cargo.freeKg).toBe(0);
    return r;
  }

  it('Given a FRAME due with 0 kg free, When settle() at 60, Then slots()[0] is { recipe: frame, progress: 1, waiting: true }, no FRAME in the hold, no BUILT line, no build:finished', () => {
    const r = fullAtFinish();
    r.at(60);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', progress: 1, waiting: true });
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.logs.filter((l) => l.text.startsWith('BUILT'))).toEqual([]);
    expect(r.finished).toEqual([]);
  });

  it('Given a FRAME waiting, When 100 more frames settle(), Then no build:action and no log line comes from any of them (nothing per frame)', () => {
    const r = fullAtFinish();
    r.at(60);
    const builds = r.builds.length;
    const logs = r.logs.length;
    for (let i = 1; i <= 100; i++) r.at(60 + i / 60);
    expect(r.builds.length).toBe(builds);
    expect(r.logs.length).toBe(logs);
    expect(r.printer.slots()[0]).toMatchObject({ waiting: true, progress: 1 });
  });

  it('Given a FRAME waiting and 3 FRAME in the hold, When start(cargo-bay), Then { printer-busy }: the waiting part holds the slot', () => {
    const r = rig({ raw: { metal: 400 }, parts: { frame: 3 } });
    r.printer.start('frame');
    mineIce(r.cargo, 8_000);
    r.at(60);
    expect(r.printer.slots()[0]).toMatchObject({ waiting: true });
    expect(r.printer.start('cargo-bay')).toEqual({ reason: 'printer-busy' });
    expect(r.cargo.parts('frame')).toBe(3);
  });

  it("Given a FRAME waiting, When 400 kg ice is jettisoned and settle() runs once, Then FRAME 1 in the hold, one 'BUILT · FRAME' (good), one build:finished, the slot free", () => {
    const r = fullAtFinish();
    r.at(60);
    applyCargoAction(r.cargo, null, { kind: 'jettison', resource: 'ice', kg: 400 });
    r.at(61);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.logs.filter((l) => l.text === 'BUILT · FRAME')).toEqual([{ text: 'BUILT · FRAME', tone: 'good' }]);
    expect(r.finished).toEqual([{ recipe: 'frame' }]);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, progress: 0, waiting: false });
  });

  it('Given a FRAME waiting, When 400 kg is freed and settle() runs without the clock moving, Then the FRAME goes in all the same (it is tried again on every settle)', () => {
    const r = fullAtFinish();
    r.at(60);
    applyCargoAction(r.cargo, null, { kind: 'jettison', resource: 'ice', kg: 400 });
    r.at(60);
    expect(r.cargo.parts('frame')).toBe(1);
  });

  it('Given a FRAME waiting, When only 399 kg is freed, Then it keeps waiting', () => {
    const r = fullAtFinish();
    r.at(60);
    applyCargoAction(r.cargo, null, { kind: 'jettison', resource: 'ice', kg: 399 });
    r.at(61);
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', waiting: true });
  });
});

describe('Printer: Review Focus 9 — two printers done in the same settle() with room for one part', () => {
  function twoDue() {
    const r = rig({ installed: { printer: 1 }, raw: { metal: 800 } });
    expect(r.printer.start('frame')).toBeNull();
    expect(r.printer.start('frame')).toBeNull();
    expect(r.cargo.kg('metal')).toBe(0);
    mineIce(r.cargo, 7_600);
    expect(r.cargo.freeKg).toBe(400);
    r.at(60);
    return r;
  }

  it('Given two FRAMEs due and 400 kg free, When one settle(), Then one FRAME in the hold, slot 0 free, slot 1 { frame, progress 1, waiting }', () => {
    const r = twoDue();
    expect(r.cargo.parts('frame')).toBe(1);
    const [a, b] = r.printer.slots();
    expect(a).toMatchObject({ recipe: null, waiting: false });
    expect(b).toMatchObject({ recipe: 'frame', progress: 1, waiting: true });
  });

  it('Given that settle(), Then exactly one BUILT · FRAME, one build:finished and one build-finish so far; two build-starts, onPaid twice', () => {
    const r = twoDue();
    expect(r.logs.filter((l) => l.text === 'BUILT · FRAME')).toHaveLength(1);
    expect(r.finished).toHaveLength(1);
    expect(r.finishes().filter((f) => f.result.ok)).toHaveLength(1);
    expect(r.starts()).toHaveLength(2);
    expect(r.paid()).toBe(2);
  });

  it('Given one FRAME in the hold and one waiting, When 400 kg ice is jettisoned and settle() runs, Then FRAME 2 and both slots free: no part lost, none doubled', () => {
    const r = twoDue();
    applyCargoAction(r.cargo, null, { kind: 'jettison', resource: 'ice', kg: 400 });
    r.at(61);
    expect(r.cargo.parts('frame')).toBe(2);
    for (const s of r.printer.slots()) expect(s).toMatchObject({ recipe: null, waiting: false });
    expect(r.finished).toHaveLength(2);
    r.at(10_000);
    expect(r.cargo.parts('frame')).toBe(2);
    expect(r.finished).toHaveLength(2);
  });
});

describe('Printer: Review Focus 3 — jettison, cannibalization and the beacon leave the printer alone', () => {
  const ways: Array<[string, (c: Cargo) => void]> = [
    ['jettison-all', (c) => applyCargoAction(c, null, { kind: 'jettison-all' })],
    ['cannibalize-cargo', (c) => applyCargoAction(c, new Propellant(PROBE_TANK_CAPACITY_KG, 0), { kind: 'cannibalize-cargo' })],
    [
      'the beacon',
      (c) => {
        payBeacon(new Propellant(PROBE_TANK_CAPACITY_KG, 0), c, null, 'Fyss');
        bus.emit('ship:recovered', { cause: 'beacon' });
      },
    ],
  ];

  for (const [name, empty] of ways) {
    it(`Given a FRAME building (2 000 kg ice in the hold), When ${name} empties the hold, Then slots() is unchanged, and at 60 the FRAME lands in the empty hold`, () => {
      const r = rig({ raw: { metal: 400, ice: 2_000 } });
      r.printer.start('frame');
      r.at(20);
      const before = r.view();
      empty(r.cargo);
      expect(r.cargo.totalKg).toBe(0);
      expect(r.view()).toEqual(before);
      r.at(60);
      expect(r.cargo.parts('frame')).toBe(1);
      expect(r.cargo.totalKg).toBe(400);
    });

    it(`Given a FRAME waiting in a full hold, When ${name} empties the hold, Then slots() is unchanged until the next settle(), which lays the FRAME in the empty hold`, () => {
      const r = rig({ raw: { metal: 400 } });
      r.printer.start('frame');
      mineIce(r.cargo, 8_000);
      r.at(60);
      const before = r.view();
      expect(before[0]).toMatchObject({ waiting: true });
      empty(r.cargo);
      expect(r.cargo.totalKg).toBe(0);
      expect(r.view()).toEqual(before);
      r.at(61);
      expect(r.cargo.parts('frame')).toBe(1);
      expect(r.cargo.totalKg).toBe(400);
      expect(r.view()[0]).toMatchObject({ recipe: null, waiting: false });
    });
  }

  it('Given a FRAME building and 3 FRAME in the hold, When jettison-all, Then the parts left with the hold (FRAME 0) and the one in the printer is still building', () => {
    const r = rig({ raw: { metal: 400 }, parts: { frame: 3 } });
    r.printer.start('frame');
    applyCargoAction(r.cargo, null, { kind: 'jettison-all' });
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', waiting: false });
    r.at(60);
    expect(r.cargo.parts('frame')).toBe(1);
  });
});

describe('Printer: an id that cannot be printed', () => {
  for (const id of ['refine', 'repair', 'gold', '__proto__']) {
    it(`Given a hold with everything aboard, When start(${JSON.stringify(id)}), Then it answers { reason: 'unknown' }, throws nothing, logs one warn line UNKNOWN RECIPE and takes nothing`, () => {
      const r = rig({ raw: { ice: 500, metal: 2_000, silicate: 2_000, rare: 200 } });
      const before = { raw: r.cargo.snapshot(), total: r.cargo.totalKg };
      expect(r.printer.start(id as PrintId)).toEqual({ reason: 'unknown' });
      expect(r.logs).toEqual([{ text: 'UNKNOWN RECIPE', tone: 'warn' }]);
      expect({ raw: r.cargo.snapshot(), total: r.cargo.totalKg }).toEqual(before);
      expect(r.builds).toHaveLength(0);
      expect(r.paid()).toBe(0);
      expect(r.view()).toEqual([{ slot: 0, recipe: null, progress: 0, waiting: false }]);
    });

    it(`Given the same hold, When refusal(${JSON.stringify(id)}) is asked, Then { reason: 'unknown' } and nothing is logged`, () => {
      const r = rig({ raw: { metal: 2_000 } });
      expect(r.printer.refusal(id as PrintId)).toEqual({ reason: 'unknown' });
      expect(r.logs).toHaveLength(0);
    });
  }
});

describe('Printer: a ship with no hold attached', () => {
  it("Given no hold, When start('frame'), Then { reason: 'need', item: 'metal' } — a missing hold is an empty one — and nothing is thrown", () => {
    const r = rig({ noCargo: true });
    expect(r.printer.start('frame')).toEqual({ reason: 'need', item: 'metal' });
    expect(r.logs).toEqual([{ text: 'NEED METAL', tone: 'warn' }]);
    expect(r.paid()).toBe(0);
  });

  it('Given no hold, When settle() and slots() are called, Then nothing is thrown and the slot is idle', () => {
    const r = rig({ noCargo: true });
    expect(() => r.at(1_000)).not.toThrow();
    expect(r.view()).toEqual([{ slot: 0, recipe: null, progress: 0, waiting: false }]);
  });
});

describe('Printer: what a listener sees when a thing is finished', () => {
  it('Given a CARGO BAY building, When it finishes, Then whoever hears build:finished already sees it installed and the hold at 12 000 kg', () => {
    const r = rig({ parts: { frame: 3 } });
    expect(r.printer.start('cargo-bay')).toBeNull();
    const seen: Array<{ installed: number; capacityKg: number }> = [];
    offs.push(
      anyBus.on('build:finished', () =>
        seen.push({ installed: r.ship.installed['cargo-bay'], capacityKg: r.cargo.capacityKg }),
      ),
    );
    r.at(180);
    expect(seen).toEqual([{ installed: 1, capacityKg: 12_000 }]);
  });
});

describe('Printer: a play clock that goes backwards', () => {
  it('Given a FRAME 40 s in, When the clock is set back 1 000 s, Then progress stays within 0..1, nothing finishes, and the build still ends when the clock reaches its end', () => {
    const r = rig({ raw: { metal: 400 }, at: 5_000 });
    expect(r.printer.start('frame')).toBeNull();
    r.at(5_040);
    r.at(4_040);
    const v = r.view()[0]!;
    expect(v.recipe).toBe('frame');
    expect(v.progress).toBeGreaterThanOrEqual(0);
    expect(v.progress).toBeLessThanOrEqual(1);
    expect(r.finished).toHaveLength(0);
    expect(r.cargo.totalKg).toBe(0);
    r.at(5_060);
    expect(r.finished).toEqual([{ recipe: 'frame' }]);
  });
});
