/**
 * v5 sub-plan 1, Task 4 (phase A) — what a save keeps of the printer
 * (Task 5 writes it into the save; this task only provides the two calls).
 *
 * Assumed surface (src/game/Printer.ts, from the task brief):
 *
 *   interface SavedBuild { recipe: PrintId; remainingS: number }
 *   snapshot(): SavedBuild[]          // remainingS = max(0, done − playSeconds)
 *   restore(b: readonly SavedBuild[]): void
 *     // at most stats.printers builds; unknown ids dropped; remainingS clipped
 *     // to [0, recipe.seconds]
 *
 * Whitelist: whatever `restore` is handed may come from outside (a save, the
 * WAL). The tests hand it junk through `unknown`, and require only what the
 * brief requires plus the whitelist invariant: no build with an id that is not
 * a print id, and no `remainingS` that is not a finite number in [0, seconds]
 * comes out of `snapshot()`. What a NaN or a string becomes (dropped, or
 * clipped to 0 or to the recipe's time) is an open point in the report.
 *
 * Rig: as in Printer.test.ts — a plain universe { playSeconds, cargo, ship },
 * a real Cargo and a real ShipState that resizes it.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import { Cargo } from '@/ship/cargo';
import { ShipState } from '@/ship/ShipState';

type PartId = 'frame' | 'circuit' | 'coil' | 'core';
type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type PrintId = PartId | ThingId;

interface SavedBuild {
  recipe: PrintId;
  remainingS: number;
}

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
  snapshot(): SavedBuild[];
  restore(b: readonly SavedBuild[]): void;
  dispose?(): void;
}

interface World {
  playSeconds: number;
  cargo: Cargo | null;
  ship: ShipState;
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

const anyBus = bus as unknown as { on(event: string, fn: (p: unknown) => void): () => void };

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function rig(o: { at?: number; printers?: number; raw?: Partial<Record<'metal' | 'ice', number>>; parts?: Partial<Record<PartId, number>> } = {}) {
  const cargo = new Cargo(8_000);
  const ship = new ShipState((s) => cargo.setCapacity(s.cargoCapacityKg));
  if ((o.printers ?? 1) > 1) ship.restore({ installed: { printer: (o.printers ?? 1) - 1 }, inheritedDrive: false });
  cargo.restore(o.raw ?? {}, o.parts ?? {});
  const world: World = { playSeconds: o.at ?? 0, cargo, ship };
  let paid = 0;
  const printer = new (need())({ universe: world, onPaid: () => (paid += 1) });
  offs.push(() => printer.dispose?.());
  const logs: string[] = [];
  const builds: unknown[] = [];
  const finished: unknown[] = [];
  offs.push(bus.on('log', (e) => logs.push(e.text)));
  offs.push(anyBus.on('build:action', (p) => builds.push(p)));
  offs.push(anyBus.on('build:finished', (p) => finished.push(p)));
  const at = (t: number): void => {
    world.playSeconds = t;
    printer.settle();
  };
  return { cargo, ship, world, printer, logs, builds, finished, at, paid: () => paid };
}

/** Junk goes in through `unknown`: restore must take whatever a save holds. */
const restoreAny = (p: PrinterLike, v: unknown): void => p.restore(v as readonly SavedBuild[]);

const PRINT_IDS: readonly string[] = ['frame', 'circuit', 'coil', 'core', 'cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'];
const SECONDS: Readonly<Record<string, number>> = {
  frame: 60,
  circuit: 90,
  coil: 90,
  'cargo-bay': 180,
  'tank-section': 180,
  'beam-emitter': 240,
  printer: 300,
  'jump-drive': 600,
};

/** The whitelist invariant: every saved build is a print id with a finite remainingS in [0, its seconds]. */
function expectClean(builds: readonly SavedBuild[]): void {
  for (const b of builds) {
    expect(PRINT_IDS, JSON.stringify(b)).toContain(b.recipe);
    expect(typeof b.remainingS, JSON.stringify(b)).toBe('number');
    expect(Number.isFinite(b.remainingS), JSON.stringify(b)).toBe(true);
    expect(b.remainingS, JSON.stringify(b)).toBeGreaterThanOrEqual(0);
    expect(b.remainingS, JSON.stringify(b)).toBeLessThanOrEqual(SECONDS[b.recipe]!);
  }
}

describe('Printer.snapshot', () => {
  it('Given an idle printer, When snapshot(), Then []', () => {
    expect(rig().printer.snapshot()).toEqual([]);
  });

  it("Given a FRAME started at play second 100, When the clock is 140 (40 s in), Then snapshot() is [{ recipe: 'frame', remainingS: 20 }]", () => {
    const r = rig({ at: 100, raw: { metal: 400 } });
    r.printer.start('frame');
    r.at(140);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 20 }]);
  });

  it('Given a FRAME just started at 100, When snapshot() at once, Then remainingS is 60', () => {
    const r = rig({ at: 100, raw: { metal: 400 } });
    r.printer.start('frame');
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 60 }]);
  });

  it('Given a FRAME waiting in a full hold (its time past), When snapshot(), Then [{ frame, remainingS: 0 }] (never negative)', () => {
    const r = rig({ raw: { metal: 400, ice: 7_600 } });
    r.printer.start('frame');
    r.cargo.restore({ ice: 8_000 });
    r.at(500);
    expect(r.printer.slots()[0]).toMatchObject({ waiting: true });
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 0 }]);
  });

  it('Given snapshot() called, When the clock does not move, Then reading it changes nothing (slots and a second snapshot equal)', () => {
    const r = rig({ raw: { metal: 400 } });
    r.printer.start('frame');
    r.at(10);
    const a = r.printer.snapshot();
    const b = r.printer.snapshot();
    expect(b).toEqual(a);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame' });
  });
});

describe('Printer.restore: a build continues where it was', () => {
  it('Given [{ frame, 20 }] restored at play second 5 000 in a new printer, When the clock is 5 019.9, Then nothing; at 5 020, FRAME 1 and BUILT · FRAME', () => {
    const r = rig({ at: 5_000 });
    r.printer.restore([{ recipe: 'frame', remainingS: 20 }]);
    r.at(5_019.9);
    expect(r.cargo.parts('frame')).toBe(0);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: 'frame', waiting: false });
    r.at(5_020);
    expect(r.cargo.parts('frame')).toBe(1);
    expect(r.logs).toEqual(['BUILT · FRAME']);
    expect(r.finished).toEqual([{ recipe: 'frame' }]);
  });

  it('Given [{ frame, 20 }] restored, Then its progress is 2/3 (40 of 60 s done) and snapshot() gives it back', () => {
    const r = rig({ at: 5_000 });
    r.printer.restore([{ recipe: 'frame', remainingS: 20 }]);
    expect(r.printer.slots()[0]!.progress).toBeCloseTo(2 / 3, 9);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 20 }]);
  });

  it('Given a build restored, Then nothing is charged: the hold is unchanged, onPaid not called, no build:action, no log line', () => {
    const r = rig({ at: 10, raw: { metal: 400 } });
    r.printer.restore([{ recipe: 'frame', remainingS: 30 }]);
    expect(r.cargo.kg('metal')).toBe(400);
    expect(r.paid()).toBe(0);
    expect(r.builds).toEqual([]);
    expect(r.logs).toEqual([]);
  });

  it('Given a snapshot taken 40 s into a FRAME, When it is restored into another printer at another clock, Then that one finishes 20 s later, once', () => {
    const a = rig({ at: 100, raw: { metal: 400 } });
    a.printer.start('frame');
    a.at(140);
    const saved = a.printer.snapshot();
    const b = rig({ at: 9_000 });
    b.printer.restore(saved);
    b.at(9_019.9);
    expect(b.cargo.parts('frame')).toBe(0);
    b.at(9_020);
    b.at(9_500);
    expect(b.cargo.parts('frame')).toBe(1);
    expect(b.finished).toHaveLength(1);
  });

  it("Given [{ frame, 999 }], When restored at 0, Then it is clipped to 60: snapshot() says 60, and it finishes at 60, not 999", () => {
    const r = rig();
    r.printer.restore([{ recipe: 'frame', remainingS: 999 }]);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 60 }]);
    r.at(59.9);
    expect(r.cargo.parts('frame')).toBe(0);
    r.at(60);
    expect(r.cargo.parts('frame')).toBe(1);
  });

  it('Given [{ cargo-bay, 100 }] restored, When the clock passes 100 s, Then the CARGO BAY is installed and the hold is 12 000 kg', () => {
    const r = rig();
    r.printer.restore([{ recipe: 'cargo-bay', remainingS: 100 }]);
    r.at(100);
    expect(r.ship.installed['cargo-bay']).toBe(1);
    expect(r.cargo.capacityKg).toBe(12_000);
  });

  it('Given three builds and one printer, When restored, Then one build is kept (the first) and slots() has length 1', () => {
    const r = rig();
    r.printer.restore([
      { recipe: 'frame', remainingS: 10 },
      { recipe: 'coil', remainingS: 20 },
      { recipe: 'circuit', remainingS: 30 },
    ]);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 10 }]);
    expect(r.printer.slots()).toHaveLength(1);
  });

  it('Given three builds and two printers, When restored, Then the first two are kept, in order', () => {
    const r = rig({ printers: 2 });
    r.printer.restore([
      { recipe: 'frame', remainingS: 10 },
      { recipe: 'coil', remainingS: 20 },
      { recipe: 'circuit', remainingS: 30 },
    ]);
    expect(r.printer.snapshot()).toEqual([
      { recipe: 'frame', remainingS: 10 },
      { recipe: 'coil', remainingS: 20 },
    ]);
  });

  it('Given [], When restored, Then the printer is idle', () => {
    const r = rig();
    r.printer.restore([]);
    expect(r.printer.snapshot()).toEqual([]);
    expect(r.printer.slots()[0]).toMatchObject({ recipe: null, progress: 0, waiting: false });
  });

  it('Given remainingS 0, When restored and settle() runs once, Then it finishes at once', () => {
    const r = rig({ at: 50 });
    r.printer.restore([{ recipe: 'frame', remainingS: 0 }]);
    r.at(50);
    expect(r.cargo.parts('frame')).toBe(1);
  });

  it('Given a negative remainingS (−5), When restored, Then it is clipped to 0: snapshot() says 0 and it finishes on the next settle()', () => {
    const r = rig({ at: 50 });
    r.printer.restore([{ recipe: 'frame', remainingS: -5 }]);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 0 }]);
    r.at(50);
    expect(r.cargo.parts('frame')).toBe(1);
  });

  it('Given remainingS Infinity, When restored, Then it is clipped to the recipe\'s 60 s', () => {
    const r = rig();
    r.printer.restore([{ recipe: 'frame', remainingS: Number.POSITIVE_INFINITY }]);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 60 }]);
  });
});

describe('Printer.restore: a whitelist', () => {
  for (const bad of ['gold', 'refine', 'repair', '__proto__', 'constructor', 'FRAME', '', 42, null]) {
    it(`Given a build with recipe ${JSON.stringify(bad)}, When restored, Then it is dropped (snapshot [], slot idle)`, () => {
      const r = rig();
      restoreAny(r.printer, [{ recipe: bad, remainingS: 10 }]);
      expect(r.printer.snapshot()).toEqual([]);
      expect(r.printer.slots()[0]).toMatchObject({ recipe: null, waiting: false });
      r.at(1_000);
      expect(r.cargo.partsSnapshot()).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
      expect(r.finished).toEqual([]);
    });
  }

  it('Given a build parsed from JSON with recipe "__proto__", When restored, Then it is dropped and no prototype is touched', () => {
    const r = rig();
    restoreAny(r.printer, JSON.parse('[{"recipe":"__proto__","remainingS":5}]'));
    expect(r.printer.snapshot()).toEqual([]);
    expect(({} as Record<string, unknown>).remainingS).toBeUndefined();
  });

  it("Given [{ gold }, { frame, 10 }] and one printer, When restored, Then the FRAME is kept: an unknown id is dropped before the printers are counted (choice, see report)", () => {
    const r = rig();
    restoreAny(r.printer, [
      { recipe: 'gold', remainingS: 1 },
      { recipe: 'frame', remainingS: 10 },
    ]);
    expect(r.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 10 }]);
  });

  const label = (v: unknown): string =>
    typeof v === 'number' && !Number.isFinite(v) ? String(v) : v === undefined ? 'undefined' : JSON.stringify(v);
  for (const v of [Number.NaN, '20', null, undefined, Number.NEGATIVE_INFINITY, {}, [20]] as unknown[]) {
    it(`Given remainingS ${label(v)}, When restored, Then nothing throws and whatever is kept has a finite remainingS in [0, 60]`, () => {
      const r = rig();
      expect(() => restoreAny(r.printer, [{ recipe: 'frame', remainingS: v }])).not.toThrow();
      const s = r.printer.snapshot();
      expectClean(s);
      expect(s.length).toBeLessThanOrEqual(1);
      for (const x of r.printer.slots()) {
        expect(Number.isFinite(x.progress)).toBe(true);
        expect(x.progress).toBeGreaterThanOrEqual(0);
        expect(x.progress).toBeLessThanOrEqual(1);
      }
    });
  }

  for (const v of [null, undefined, 'frame', 42, {}, { 0: { recipe: 'frame', remainingS: 10 }, length: 1 }]) {
    it(`Given restore(${v === undefined ? 'undefined' : JSON.stringify(v)}) — not an array, When restored, Then nothing throws and the printer is idle`, () => {
      const r = rig();
      expect(() => restoreAny(r.printer, v)).not.toThrow();
      expect(r.printer.snapshot()).toEqual([]);
    });
  }

  for (const item of [null, 'frame', 7, [], {}]) {
    it(`Given an array holding ${JSON.stringify(item)} (not a build), When restored, Then nothing throws and nothing is kept`, () => {
      const r = rig();
      expect(() => restoreAny(r.printer, [item])).not.toThrow();
      expect(r.printer.snapshot()).toEqual([]);
    });
  }

  it('Given a frozen array of frozen builds, When restored and the printer then runs and finishes, Then nothing throws (the printer keeps its own copy)', () => {
    const r = rig();
    const saved = Object.freeze([Object.freeze({ recipe: 'frame' as const, remainingS: 10 })]);
    expect(() => r.printer.restore(saved)).not.toThrow();
    expect(() => r.at(10)).not.toThrow();
    expect(r.cargo.parts('frame')).toBe(1);
    expect(saved).toEqual([{ recipe: 'frame', remainingS: 10 }]);
  });
});
