/**
 * v5 sub-plan 1, Task 5 (phase A) — the ship's fit, parts, known recipes,
 * builds and play clock through a save (Review Focus 7, and the notes from
 * the Task 1, 2 and 4 reviews).
 *
 *  - `SaveWorld` gains `printer?: { snapshot(): SavedBuild[]; restore(b): void }`.
 *  - `buildSave` writes `savedAt.playSeconds`, `ship.installed`,
 *    `ship.inheritedDrive`, `ship.parts`, `ship.knownRecipes` and
 *    `ship.builds` through whitelists: unknown ids dropped, counts clipped to
 *    the recipe caps, builds clipped to `stats.printers` and to the recipe's
 *    time; without the printer seam, the previous save's builds. Whatever the
 *    seams hand it, the save is valid.
 *  - `applySave`, in the order `setPlaySeconds` → `ship.restore` +
 *    `restoreKnown` → tank → `cargo.restore(cargo, parts)` →
 *    `printer.restore`. The fit FIRST: a hold or tank bigger than the
 *    standard ship's is put back unclipped, and a ship with more printers
 *    than the running one gets all its builds back.
 *  - The play clock is set on every load (the same Universe may already have
 *    run), and a load that fails (unknown system) changes nothing.
 *
 * Runs against a REAL Universe (as capture.test.ts) with a real Printer on
 * the Universe's own play clock, ShipState and hold. Fields of format 3 are
 * reached through local types; SaveV6Schema through the schema module.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import { Emergency } from '@/game/Emergency';
import { ShipLog } from '@/game/Log';
import { Printer, type SavedBuild } from '@/game/Printer';
import { Universe } from '@/game/Universe';
import { fyssField, nodeCtx } from '@/game/testing/beltFixture';
import { WorldState, type MinedEntry } from '@/game/worldState';
import { applyCargoAction } from '@/ship/cargo';
import { PRINT_IDS, recipe, type PrintId } from '@/ship/recipes';
import { shipStats } from '@/ship/shipStats';
import { ActionJournal } from './actionJournal';
import { applySave, buildSave, type SaveWorld } from './capture';
import { migrate } from './migrate';
import * as schemaModule from './schema';
import type { Save } from './schema';

const RENDER_STEPS = ['streamRenderers', 'updateBodies', 'updateStar', 'publishMotionReference', 'refreshAtmosphere'];
const WALL = 1_800_000_000_000;

class MemoryStorage {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

const offs: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(WALL);
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  bus.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface PrinterSeam {
  snapshot(): SavedBuild[];
  restore(b: readonly SavedBuild[]): void;
}

interface Live {
  u: Universe;
  ctx: EngineContext;
  printer: Printer;
  /** The world with the printer seam (the registry's wiring). */
  w: SaveWorld;
  /** The same world without it (a showroom, the older tests). */
  bare: SaveWorld;
  journal: ActionJournal;
  dispose(): void;
}

function stubRender(u: Universe): void {
  const raw = u as unknown as Record<string, unknown>;
  for (const k of RENDER_STEPS) raw[k] = () => undefined;
}

/** A world carrying a printer seam (SaveWorld has no `printer` yet: added past the type). */
function withPrinter(w: SaveWorld, printer: PrinterSeam): SaveWorld {
  return Object.assign({}, w, { printer }) as SaveWorld;
}

function live(): Live {
  const ctx = nodeCtx();
  const shipLog = new ShipLog();
  shipLog.init();
  const u = new Universe();
  const journal = new ActionJournal({ wallMs: () => Date.now(), orbitSeconds: () => u.orbitSeconds });
  const worldState = new WorldState({
    orbitSeconds: () => u.orbitSeconds,
    wallMs: () => Date.now(),
    onMined: (e: MinedEntry) => journal.noteMined(e),
  });
  u.init(ctx);
  stubRender(u);
  const emergency = new Emergency({ universe: u, recovery: { active: false }, warp: { phase: 'idle' }, log: shipLog });
  const printer = new Printer({ universe: u });
  const bare: SaveWorld = { universe: u, worldState, shipLog, emergency, journal };
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    shipLog.dispose();
    journal.dispose();
  };
  offs.push(dispose);
  return { u, ctx, printer, w: withPrinter(bare, printer), bare, journal, dispose };
}

/** A save as it comes back from storage: JSON, then migrate. */
function throughStorage(s: Save): Save {
  const m = migrate(JSON.parse(JSON.stringify(s)));
  if (!m.ok) throw new Error(`migrate refused the save: ${m.reason} ${m.issues.join('; ')}`);
  return m.save;
}

/** Game A is done: off the bus, and B gets a clean localStorage. */
function leave(a: Live): void {
  a.dispose();
  vi.stubGlobal('localStorage', new MemoryStorage());
}

interface Ship3 {
  installed: Record<string, number>;
  inheritedDrive: boolean;
  parts: Record<string, number>;
  knownRecipes: string[];
  builds: Array<{ recipe: string; remainingS: number }>;
}
const ship3 = (s: Save): Ship3 => {
  const sh = s.ship as unknown as Partial<Ship3>;
  for (const k of ['installed', 'inheritedDrive', 'parts', 'knownRecipes', 'builds'] as const) {
    if (sh[k] === undefined) throw new Error(`the save has no ship.${k} yet (format 3)`);
  }
  return sh as Ship3;
};
const playSecondsOf = (s: Save): number => {
  const p = (s.savedAt as { playSeconds?: number }).playSeconds;
  if (p === undefined) throw new Error('the save has no savedAt.playSeconds yet (format 3)');
  return p;
};

function expectValidV4(s: Save): void {
  const v4 = (schemaModule as unknown as { SaveV6Schema?: { safeParse(x: unknown): { success: boolean; error?: { issues: unknown[] } } } }).SaveV6Schema;
  if (!v4) throw new Error('src/save/schema.ts does not export SaveV6Schema yet');
  const p = v4.safeParse(JSON.parse(JSON.stringify(s)));
  expect(p.success, JSON.stringify(p.error?.issues ?? [])).toBe(true);
}

const NOTHING = { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 };

// -----------------------------------------------------------------------------

describe('round trip with a fitted ship (Review Focus 7)', () => {
  /**
   * 2 CARGO BAYs (16 000 kg hold) holding 10 000 kg of raw resources and 2
   * FRAMEs, a TANK SECTION (25 000 kg; loss 0.08 → 23 000) holding 22 000 kg,
   * an inherited drive, a FRAME 40 s in, play clock 1 234.5 s.
   */
  function fitted() {
    const a = live();
    a.u.ship.restore({ installed: { 'cargo-bay': 2, 'tank-section': 1 }, inheritedDrive: true });
    const tank = a.u.flight.propellant!;
    tank.restore({ massKg: 22_000, capacityLossFrac: 0.08 });
    a.u.cargo.restore({ ice: 4_000, metal: 4_400, silicate: 1_600, rare: 400 }, { frame: 2 });
    a.u.setPlaySeconds(1_194.5);
    expect(a.printer.start('frame')).toBeNull();
    a.u.setPlaySeconds(1_234.5);
    // The preconditions: the live ship is as described, nothing clipped yet.
    expect(a.u.cargo.capacityKg).toBe(16_000);
    expect(a.u.cargo.snapshot()).toEqual({ ice: 4_000, metal: 4_000, silicate: 1_600, rare: 400 });
    expect(a.u.cargo.partsSnapshot()).toEqual({ frame: 2, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(tank.snapshot()).toEqual({ massKg: 22_000, capacityLossFrac: 0.08 });
    expect(a.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 20 }]);
    const s = buildSave(a.w, null);
    leave(a);
    return s;
  }

  it('Given a fitted ship, When buildSave, Then the save holds the fit, the parts, the known recipes, the build and the play clock, and is a valid format 6 save', () => {
    const s = fitted();
    expect(s.format).toBe(6);
    expect(playSecondsOf(s)).toBe(1_234.5);
    const sh = ship3(s);
    expect(sh.installed).toEqual({ ...NOTHING, 'cargo-bay': 2, 'tank-section': 1 });
    expect(sh.inheritedDrive).toBe(true);
    expect(sh.parts).toEqual({ frame: 2, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(sh.knownRecipes).toEqual(PRINT_IDS.filter((id) => id !== 'core'));
    expect(sh.builds).toEqual([{ recipe: 'frame', remainingS: 20 }]);
    expect(s.ship.cargo).toEqual({ ice: 4_000, metal: 4_000, silicate: 1_600, rare: 400 });
    expectValidV4(s);
  });

  it('Given that save, When it goes through JSON and migrate and is applied in a new game, Then fit, hold, parts, tank, loss and play clock are all exactly as saved — nothing clipped', () => {
    const loaded = throughStorage(fitted());
    const b = live();
    expect(applySave(b.w, loaded)).toBe(true);
    expect(b.u.ship.installed).toEqual({ ...NOTHING, 'cargo-bay': 2, 'tank-section': 1 });
    expect(b.u.ship.inheritedDrive).toBe(true);
    expect(b.u.cargo.capacityKg).toBe(16_000);
    expect(b.u.cargo.snapshot()).toEqual({ ice: 4_000, metal: 4_000, silicate: 1_600, rare: 400 });
    expect(b.u.cargo.partsSnapshot()).toEqual({ frame: 2, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(b.u.flight.propellant!.snapshot()).toEqual({ massKg: 22_000, capacityLossFrac: 0.08 });
    expect(b.u.playSeconds).toBe(1_234.5);
    expect(b.printer.snapshot()).toEqual([{ recipe: 'frame', remainingS: 20 }]);
  });

  it('Given that save applied in a new game, When 20 play seconds pass, Then the FRAME is done (3 FRAMEs, no build) — and not a moment before', () => {
    const loaded = throughStorage(fitted());
    const b = live();
    expect(applySave(b.w, loaded)).toBe(true);
    b.u.setPlaySeconds(1_254.4);
    b.printer.settle();
    expect(b.u.cargo.parts('frame')).toBe(2);
    expect(b.printer.snapshot()).toHaveLength(1);
    b.u.setPlaySeconds(1_254.5);
    b.printer.settle();
    expect(b.u.cargo.parts('frame')).toBe(3);
    expect(b.printer.snapshot()).toEqual([]);
  });
});

describe('round trip of what the sites gave (v5 sub-plan 2, format 4)', () => {
  it('Given a ship that read and emptied a wreck, learned CORE and holds one, When saved, stored and applied in a new game, Then marks, recipe and part are all back', () => {
    const a = live();
    a.bare.worldState.markSite('wreck:sys-fyss:0', 'read');
    a.bare.worldState.markSite('wreck:sys-fyss:0', 'salvaged');
    a.bare.worldState.markSite('outpost:sys-fyss:0', 'learned');
    a.u.ship.learn('core');
    a.u.cargo.restore({}, { frame: 2, core: 1 });
    const s = buildSave(a.w, null);
    const sites = [
      { id: 'wreck:sys-fyss:0', marks: ['read', 'salvaged'] },
      { id: 'outpost:sys-fyss:0', marks: ['learned'] },
    ];
    expect(s.world.sites).toEqual(sites);
    expectValidV4(s);
    leave(a);

    const b = live();
    b.bare.worldState.markSite('wreck:sys-other:0', 'read');
    expect(b.u.ship.knows('core'), 'precondition: a new ship does not know CORE').toBe(false);
    expect(applySave(b.w, throughStorage(s))).toBe(true);
    expect(b.bare.worldState.siteRecords()).toEqual(sites);
    expect(b.u.ship.knows('core')).toBe(true);
    expect(b.u.cargo.partsSnapshot()).toEqual({ frame: 2, circuit: 0, coil: 0, core: 1, drone: 0 });
  });
});

describe('applySave — the fit before the contents (Task 2 review, O1)', () => {
  it('Given a running standard ship (8 000 kg hold, 20 000 kg tank), When it loads a save with 2 CARGO BAYs + 12 000 kg cargo and 1 TANK SECTION + 24 000 kg propellant, Then it ends with exactly 12 000 kg and 24 000 kg', () => {
    const a = live();
    a.u.ship.restore({ installed: { 'cargo-bay': 2, 'tank-section': 1 }, inheritedDrive: true });
    a.u.flight.propellant!.restore({ massKg: 24_000, capacityLossFrac: 0 });
    a.u.cargo.restore({ ice: 3_000, metal: 3_000, silicate: 3_000, rare: 3_000 });
    const loaded = throughStorage(buildSave(a.w, null));
    leave(a);

    const b = live();
    expect(b.u.cargo.capacityKg, 'precondition: a standard hold').toBe(8_000);
    expect(b.u.flight.propellant!.capacityKg, 'precondition: a standard tank').toBe(20_000);
    expect(applySave(b.w, loaded)).toBe(true);
    expect(b.u.cargo.totalKg).toBe(12_000);
    expect(b.u.cargo.snapshot()).toEqual({ ice: 3_000, metal: 3_000, silicate: 3_000, rare: 3_000 });
    expect(b.u.flight.propellant!.massKg).toBe(24_000);
  });

  it('Given a save of a 2-printer ship with two builds running, When a running 1-printer ship loads it, Then both builds are back (the fit before the printer)', () => {
    const a = live();
    a.u.ship.restore({ installed: { printer: 1 }, inheritedDrive: true });
    a.u.cargo.restore({ ice: 0, metal: 800, silicate: 0, rare: 0 });
    a.u.setPlaySeconds(100);
    expect(a.printer.start('frame')).toBeNull();
    a.u.setPlaySeconds(110);
    expect(a.printer.start('frame')).toBeNull();
    a.u.setPlaySeconds(120);
    const loaded = throughStorage(buildSave(a.w, null));
    leave(a);

    const b = live();
    expect(b.u.ship.stats.printers, 'precondition: one printer').toBe(1);
    expect(applySave(b.w, loaded)).toBe(true);
    expect(b.u.ship.stats.printers).toBe(2);
    expect(b.printer.snapshot()).toEqual([
      { recipe: 'frame', remainingS: 40 },
      { recipe: 'frame', remainingS: 50 },
    ]);
  });

  it('Given a save that knows only FRAME and COIL, When applied, Then the ship knows exactly those', () => {
    const a = live();
    a.u.ship.restoreKnown(['frame', 'coil']);
    const loaded = throughStorage(buildSave(a.w, null));
    expect(ship3(loaded).knownRecipes).toEqual(['frame', 'coil']);
    leave(a);
    const b = live();
    expect(applySave(b.w, loaded)).toBe(true);
    expect(b.u.ship.known).toEqual(['frame', 'coil']);
  });
});

describe('applySave — the play clock (Task 1 review)', () => {
  it('Given a Universe whose play clock already ran to 9 999 s, When it loads a save made at 1 234.5 s, Then the clock is 1 234.5 s (set, not kept)', () => {
    const a = live();
    a.u.setPlaySeconds(1_234.5);
    const loaded = throughStorage(buildSave(a.w, null));
    leave(a);
    const b = live();
    b.u.setPlaySeconds(9_999);
    expect(applySave(b.w, loaded)).toBe(true);
    expect(b.u.playSeconds).toBe(1_234.5);
  });

  it('Given a save naming a system that cannot be found, When applySave, Then it returns false and the play clock, the fit, the known recipes and the printer are as they were', () => {
    const a = live();
    a.u.setPlaySeconds(1_234.5);
    a.u.ship.restore({ installed: { 'cargo-bay': 2 }, inheritedDrive: true });
    const s = throughStorage(buildSave(a.w, null));
    leave(a);
    const lost = { ...s, player: { ...s.player, system: { ...s.player.system, id: 'gx-nowhere:s0' } } } as Save;

    const b = live();
    b.u.setPlaySeconds(77);
    b.u.cargo.restore({ ice: 0, metal: 400, silicate: 0, rare: 0 });
    expect(b.printer.start('frame')).toBeNull();
    const before = { play: b.u.playSeconds, installed: b.u.ship.installed, known: b.u.ship.known, builds: b.printer.snapshot() };
    expect(applySave(b.w, lost)).toBe(false);
    expect(b.u.playSeconds).toBe(before.play);
    expect(b.u.ship.installed).toEqual(before.installed);
    expect(b.u.ship.known).toEqual(before.known);
    expect(b.printer.snapshot()).toEqual(before.builds);
  });
});

describe('a v4 (format 2) save loads as the ship it was (Review Focus 1)', () => {
  it('Given a format 2 save, When lifted and applied to a game whose ship had a CARGO BAY, no inherited drive, a build, parts and one known recipe, Then the ship is the v4 one: nothing installed, an inherited drive, no parts, no build, every recipe known but CORE, play clock 0', () => {
    const a = live();
    const built = buildSave(a.bare, null);
    leave(a);
    // The same save as a format 2 build wrote it.
    const v2 = structuredClone(built) as unknown as { format: number; savedAt: Record<string, unknown>; ship: Record<string, unknown>; world: Record<string, unknown> };
    v2.format = 2;
    delete v2.savedAt.playSeconds;
    for (const k of ['installed', 'inheritedDrive', 'parts', 'knownRecipes', 'builds']) delete v2.ship[k];
    delete v2.world.sites;
    delete v2.world.drones;
    delete (v2 as unknown as { player: { known?: unknown } }).player.known;
    const m = migrate(JSON.parse(JSON.stringify(v2)));
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.migratedFrom, 'precondition: it was format 2').toBe(2);

    const b = live();
    b.u.ship.restore({ installed: { 'cargo-bay': 1 }, inheritedDrive: false });
    b.u.ship.restoreKnown(['frame']);
    b.u.cargo.restore({ ice: 0, metal: 400, silicate: 0, rare: 0 }, { coil: 1 });
    b.u.setPlaySeconds(500);
    expect(b.printer.start('frame')).toBeNull();
    expect(applySave(b.w, m.save)).toBe(true);
    expect(b.u.ship.installed).toEqual(NOTHING);
    expect(b.u.ship.inheritedDrive).toBe(true);
    expect(b.u.ship.stats.hasJumpDrive).toBe(true);
    expect(b.u.ship.known).toEqual(PRINT_IDS.filter((id) => id !== 'core'));
    expect(b.u.cargo.partsSnapshot()).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(b.u.cargo.capacityKg).toBe(8_000);
    expect(b.printer.snapshot()).toEqual([]);
    expect(b.u.playSeconds).toBe(0);
  });
});

describe('buildSave — whatever the seams hand it, the save is valid (whitelists)', () => {
  function junkPrinter(builds: unknown[]): PrinterSeam {
    return { snapshot: () => structuredClone(builds) as SavedBuild[], restore: () => undefined };
  }

  it('Given the printer seam hands an unknown recipe, a NaN remainingS and one far beyond its recipe, and the ship says 99 CARGO BAYs, When buildSave, Then the save is still valid: unknown ids gone, counts clipped to the caps, every build within its recipe time and the printer count', () => {
    const g = live();
    g.u.ship.restore({ installed: { 'cargo-bay': 99 }, inheritedDrive: true });
    expect(g.u.ship.installed['cargo-bay'], 'precondition: ShipState keeps 99').toBe(99);
    const junk = [
      { recipe: 'weld', remainingS: 5 },
      { recipe: 'frame', remainingS: Number.NaN },
      { recipe: 'coil', remainingS: 9_999 },
    ];
    const s = buildSave(withPrinter(g.bare, junkPrinter(junk)), null);
    expectValidV4(s);
    const sh = ship3(s);
    expect(sh.installed['cargo-bay']).toBe(2);
    expect(sh.builds.some((b) => b.recipe === 'weld')).toBe(false);
    expect(sh.builds.length).toBeLessThanOrEqual(shipStats(sh.installed as never, sh.inheritedDrive).printers);
    for (const b of sh.builds) {
      expect(Number.isFinite(b.remainingS)).toBe(true);
      expect(b.remainingS).toBeGreaterThanOrEqual(0);
      expect(b.remainingS).toBeLessThanOrEqual(recipe(b.recipe as PrintId).seconds);
    }
  });

  it('Given the ship says 1e305 TANK SECTIONs (ShipState has no upper bound), When buildSave, Then the save holds 2 (the cap) and is valid', () => {
    const g = live();
    g.u.ship.restore({ installed: { 'tank-section': 1e305 }, inheritedDrive: true });
    const s = buildSave(g.w, null);
    expect(ship3(s).installed['tank-section']).toBe(2);
    expectValidV4(s);
  });

  it('Given an inherited drive and a ship that also says one JUMP DRIVE is installed, When buildSave, Then the save is still valid', () => {
    const g = live();
    g.u.ship.restore({ installed: { 'jump-drive': 1 }, inheritedDrive: true });
    expectValidV4(buildSave(g.w, null));
  });

  it('Given three FRAME builds from the seam on a 1-printer ship (stats.printers below the builds), When buildSave, Then the save holds one build and is valid (Task 4 review)', () => {
    const g = live();
    const three = [
      { recipe: 'frame', remainingS: 10 },
      { recipe: 'frame', remainingS: 20 },
      { recipe: 'frame', remainingS: 30 },
    ];
    const s = buildSave(withPrinter(g.bare, junkPrinter(three)), null);
    expect(ship3(s).builds).toEqual([{ recipe: 'frame', remainingS: 10 }]);
    expectValidV4(s);
  });

  it('Given two CARGO BAYs installed and a CARGO BAY build from the seam, When buildSave, Then the save is still valid (installed + in progress ≤ the cap)', () => {
    const g = live();
    g.u.ship.restore({ installed: { 'cargo-bay': 2 }, inheritedDrive: true });
    expectValidV4(buildSave(withPrinter(g.bare, junkPrinter([{ recipe: 'cargo-bay', remainingS: 100 }])), null));
  });

  it('Given no printer seam and a previous save with a build, When buildSave, Then the new save keeps the previous save’s builds', () => {
    const g = live();
    g.u.cargo.restore({ ice: 0, metal: 300, silicate: 0, rare: 40 });
    g.u.setPlaySeconds(10);
    expect(g.printer.start('coil')).toBeNull();
    const prev = buildSave(g.w, null);
    expect(ship3(prev).builds, 'precondition: the previous save holds the build').toEqual([{ recipe: 'coil', remainingS: 90 }]);
    const next = buildSave(g.bare, prev);
    expect(ship3(next).builds).toEqual([{ recipe: 'coil', remainingS: 90 }]);
  });

  it('Given no printer seam and no previous save, When buildSave, Then the save has no builds', () => {
    const g = live();
    expect(ship3(buildSave(g.bare, null)).builds).toEqual([]);
  });
});

// =============================================================================
// v5 sub-plan 1, final review fix round (phase A) — I1: `buildSave` drained the
// journal (capture.ts) BEFORE the rest of the save was built. A throw after the
// drain (the log's exportState, the printer's snapshot) lost the drained
// entries for good: the next save's `actions` lacked them (R8, D58's
// buildSpentKg). Pinned: the journal is only emptied once the save exists.
// The throw is made through the world's seams (a wrapper object), never in the
// real ShipLog, whose own sink calls exportState.
// =============================================================================

describe('I1 (final review) — buildSave empties the journal only once the save exists', () => {
  type Where = 'shipLog.exportState' | 'printer.snapshot';

  /** A live game whose journal holds a mine of 400 kg metal and a FRAME build-start; its world throws once at `where`. */
  function throwingOnce(where: Where) {
    const g = live();
    const asteroidId = fyssField(0).asteroids[0]!.id;
    const m = applyCargoAction(g.u.cargo, g.u.flight.propellant, { kind: 'mine', asteroidId, resource: 'metal', kg: 400 });
    expect(m.ok).toBe(true);
    expect(g.printer.start('frame')).toBeNull();
    const pending = g.journal.peek();
    expect(pending.some((e) => e.source === 'cargo'), 'precondition: the mine is in the journal').toBe(true);
    expect(
      pending.some((e) => (e.source as string) === 'build' && (e.payload as { action?: { kind?: string } }).action?.kind === 'build-start'),
      'precondition: the build-start is in the journal',
    ).toBe(true);
    const armed = { on: true };
    const fail = (): never => {
      armed.on = false;
      throw new Error(`${where} failed (test)`);
    };
    const realLog = g.w.shipLog;
    const shipLog = where === 'shipLog.exportState'
      ? ({ exportState: () => (armed.on ? fail() : realLog.exportState()) } as unknown as SaveWorld['shipLog'])
      : realLog;
    const printer: PrinterSeam = {
      snapshot: () => (where === 'printer.snapshot' && armed.on ? fail() : g.printer.snapshot()),
      restore: (b) => g.printer.restore(b),
    };
    const w = withPrinter(Object.assign({}, g.bare, { shipLog }) as SaveWorld, printer);
    return { g, w, seqs: pending.map((e) => e.seq) };
  }

  const WHERE: Where[] = ['shipLog.exportState', 'printer.snapshot'];

  it.each(WHERE)('Given a journal with a mine and a FRAME build-start and a world whose %s throws once, When buildSave throws, Then journal.size is unchanged and peek() gives the same seqs', (where) => {
    const { g, w, seqs } = throwingOnce(where);
    const size = g.journal.size;
    expect(() => buildSave(w, null)).toThrow(/failed \(test\)/);
    expect(g.journal.size).toBe(size);
    expect(g.journal.peek().map((e) => e.seq)).toEqual(seqs);
  });

  it.each(WHERE)('Given buildSave threw once at %s after the books were settled, When buildSave then succeeds, Then each of those seqs is in its actions exactly once and the journal is empty', (where) => {
    const { g, w, seqs } = throwingOnce(where);
    expect(() => buildSave(w, null)).toThrow(/failed \(test\)/);
    const s = buildSave(w, null);
    const saved = s.actions.map((e) => e.seq);
    for (const seq of seqs) expect(saved.filter((x) => x === seq), `seq ${seq}`).toHaveLength(1);
    expect(new Set(saved).size).toBe(saved.length);
    expect(g.journal.size).toBe(0);
    expectValidV4(s);
  });
});
