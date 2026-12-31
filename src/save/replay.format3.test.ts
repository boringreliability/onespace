/**
 * v5 sub-plan 1, Task 5 (phase A) — the journal hears building, and replay
 * recomputes it.
 *
 *  - ActionJournal hears `build:action` (only `result.ok`) as a `build` entry
 *    carrying `{ action, result }`.
 *  - ReplayState gains `parts`, `installed`, `building` (open builds per print
 *    id) and `buildSpentKg` (raw resources a build-start paid); zeroState has
 *    them all at 0. `applyEntry` handles `build`: start → building + 1, the
 *    price leaves (raw from the hold and into buildSpentKg, parts from
 *    `parts`); finish → building − 1, a part into `parts` or a thing into
 *    `installed`; jettison-part → `parts` − partsOut.
 *  - A cargo `jettison-all` or `cannibalize-cargo` empties the parts too
 *    (`emptyHold`). Its kgOut is the whole hold's kg, parts included: it is
 *    not a raw-resource figure, and replay never subtracts it (a hold of
 *    parts only gives an ok entry with kgOut > 0 and no raw resource).
 *  - `compactEntries` writes the net effect into `checkpoint.build`, so
 *    replay of [checkpoint, …rest] equals replay of the full log.
 *
 * The live game here is a real Cargo, ShipState and Printer on a hand-run play
 * clock, with a real ActionJournal on the bus. New ReplayState fields are
 * reached at run time; a missing one fails with a message naming it.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import { Printer } from '@/game/Printer';
import { applyBuildAction, applyCargoAction, Cargo, CARGO_CAPACITY_KG } from '@/ship/cargo';
import { PRINT_IDS } from '@/ship/recipes';
import { ShipState } from '@/ship/ShipState';
import { ActionJournal, compactEntries } from './actionJournal';
import { replay, zeroState, type ReplayState } from './replay';
import type { ActionEntry } from './schema';

const WALL = 1_800_000_000_000;
const AST = 'ast:gx-a:0:0';

interface BuildFields {
  parts: Record<string, number>;
  installed: Record<string, number>;
  building: Record<string, number>;
  buildSpentKg: Record<string, number>;
}

/** The new ReplayState fields, or a failure naming the one that is missing. */
function fields(s: ReplayState): BuildFields {
  const x = s as unknown as Partial<BuildFields>;
  for (const k of ['parts', 'installed', 'building', 'buildSpentKg'] as const) {
    if (x[k] === undefined) throw new Error(`ReplayState has no ${k} yet`);
  }
  return x as BuildFields;
}

const ZERO_PARTS = { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 };
const ZERO_THINGS = { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 };
const ZERO_PRINTS = Object.fromEntries(PRINT_IDS.map((id) => [id, 0])) as Record<string, number>;
const ZERO_RES = { ice: 0, metal: 0, silicate: 0, rare: 0 };

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  bus.clear();
});

interface Live {
  cargo: Cargo;
  ship: ShipState;
  printer: Printer;
  journal: ActionJournal;
  advance(s: number): void;
  mine(resource: 'metal' | 'silicate' | 'rare', kg: number): void;
  /** The live game's building, per print id, from the printer's own snapshot. */
  building(): Record<string, number>;
}

function live(): Live {
  const cargo = new Cargo(CARGO_CAPACITY_KG);
  const ship = new ShipState((s) => cargo.setCapacity(s.cargoCapacityKg));
  let play = 1_000;
  const printer = new Printer({
    universe: {
      get playSeconds() {
        return play;
      },
      cargo,
      ship,
    },
  });
  const journal = new ActionJournal({ wallMs: () => WALL, orbitSeconds: () => 0 });
  offs.push(() => journal.dispose());
  return {
    cargo,
    ship,
    printer,
    journal,
    advance: (s) => {
      play += s;
      printer.settle();
    },
    mine: (resource, kg) => {
      expect(applyCargoAction(cargo, null, { kind: 'mine', asteroidId: AST, resource, kg }).ok).toBe(true);
    },
    building: () => {
      const out = { ...ZERO_PRINTS };
      for (const b of printer.snapshot()) out[b.recipe]! += 1;
      return out;
    },
  };
}

/** Mine 3 000 metal; five FRAMEs one after another; jettison one; a CARGO BAY; a FRAME left running. */
function playSession(g: Live): void {
  g.mine('metal', 3_000);
  for (let i = 0; i < 5; i++) {
    expect(g.printer.start('frame')).toBeNull();
    g.advance(60);
  }
  expect(applyBuildAction(g.cargo, { kind: 'jettison-part', part: 'frame', count: 1 }).ok).toBe(true);
  expect(g.printer.start('cargo-bay')).toBeNull();
  g.advance(180);
  expect(g.printer.start('frame')).toBeNull();
  g.advance(10);
}

function expectReplayIsLive(g: Live, r: ReplayState): void {
  const f = fields(r);
  expect(f.parts).toEqual({ ...g.cargo.partsSnapshot() });
  expect(f.installed).toEqual({ ...g.ship.installed });
  expect(f.building).toEqual(g.building());
  expect(r.cargo).toEqual({ ...g.cargo.snapshot() });
}

describe('zeroState and the build fields', () => {
  it('Given zeroState, Then parts, installed, building and buildSpentKg are there, every key at 0', () => {
    const f = fields(zeroState());
    expect(f.parts).toEqual(ZERO_PARTS);
    expect(f.installed).toEqual(ZERO_THINGS);
    expect(f.building).toEqual(ZERO_PRINTS);
    expect(f.buildSpentKg).toEqual(ZERO_RES);
  });

  it('Given an initial state with parts, When a log is replayed from it, Then the initial state is not written to', () => {
    const init = zeroState();
    const f = fields(init);
    f.parts.frame = 2;
    const before = structuredClone(f);
    const g = live();
    g.mine('metal', 400);
    g.printer.start('frame');
    replay(init, g.journal.drain());
    expect(fields(init)).toEqual(before);
  });
});

describe('ActionJournal hears build:action', () => {
  it('Given a build started, When the journal is drained, Then it holds one build entry whose payload is the announced { action, result }', () => {
    const g = live();
    g.mine('metal', 400);
    const heard: unknown[] = [];
    offs.push(bus.on('build:action', (e) => heard.push(structuredClone(e))));
    g.printer.start('frame');
    const builds = g.journal.drain().filter((e) => (e.source as string) === 'build');
    expect(builds).toHaveLength(1);
    expect(builds[0]!.payload).toEqual(heard[0]);
    expect(builds[0]!.payload).toEqual({ action: { kind: 'build-start', recipe: 'frame' }, result: { ok: true, partsOut: 0, kgOut: 0 } });
    expect(builds[0]!.wallMs).toBe(WALL);
  });

  it('Given a refused build action (a jettison-part of a part not held), When the journal is drained, Then nothing was logged for it', () => {
    const g = live();
    expect(applyBuildAction(g.cargo, { kind: 'jettison-part', part: 'coil', count: 1 }).ok).toBe(false);
    expect(g.journal.drain()).toEqual([]);
  });

  it('Given a whole session, When drained, Then seq rises strictly across cargo and build entries alike', () => {
    const g = live();
    playSession(g);
    const all = g.journal.drain();
    expect(all.filter((e) => (e.source as string) === 'build').length).toBeGreaterThanOrEqual(13);
    for (let i = 1; i < all.length; i++) expect(all[i]!.seq).toBeGreaterThan(all[i - 1]!.seq);
  });
});

describe('replay of a build log equals the live game', () => {
  it('Given starts, finishes (parts and a CARGO BAY) and a jettison-part, When the log is replayed from nothing, Then parts, installed, building and the hold are the live game’s', () => {
    const g = live();
    playSession(g);
    // The precondition: the session did what it says.
    expect(g.cargo.partsSnapshot()).toEqual({ frame: 1, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(g.ship.installed['cargo-bay']).toBe(1);
    expect(g.printer.snapshot().map((b) => b.recipe)).toEqual(['frame']);
    const r = replay(zeroState(), g.journal.drain());
    expectReplayIsLive(g, r);
    expect(r.cargo.metal).toBe(600);
  });

  it('Given the same session, When replayed, Then buildSpentKg is the raw price of every build started (6 FRAMEs: 2 400 metal) and nothing else', () => {
    const g = live();
    playSession(g);
    expect(fields(replay(zeroState(), g.journal.drain())).buildSpentKg).toEqual({ ...ZERO_RES, metal: 2_400 });
  });

  it('Given the same session, When the log is compacted at every possible cut, Then replay of [checkpoint, …rest] equals replay of the full log', () => {
    const g = live();
    playSession(g);
    const all = g.journal.drain();
    const full = replay(zeroState(), all);
    for (let keep = 1; keep <= all.length; keep++) {
      const compacted = compactEntries(all, keep);
      const r = replay(zeroState(), compacted);
      expect(fields(r), `keep ${keep}`).toEqual(fields(full));
      expect(r.cargo, `keep ${keep}`).toEqual(full.cargo);
    }
  });

  it('Given the whole session folded into one checkpoint, Then its build field holds the net effect: partsNet, installedNet, buildingNet and spentKg', () => {
    const g = live();
    playSession(g);
    const [cp] = compactEntries(g.journal.drain(), 1);
    expect(cp!.source).toBe('checkpoint');
    expect((cp!.payload as Record<string, unknown>).build).toEqual({
      partsNet: { frame: 1, circuit: 0, coil: 0, core: 0, drone: 0 },
      installedNet: { ...ZERO_THINGS, 'cargo-bay': 1 },
      buildingNet: { ...ZERO_PRINTS, frame: 1 },
      spentKg: { ...ZERO_RES, metal: 2_400 },
    });
  });
});

describe('a whole-hold action empties the parts too', () => {
  it('Given 2 FRAMEs and some metal in the hold, When jettison-all, Then replay gives 0 parts and an empty hold, as the live game', () => {
    const g = live();
    g.mine('metal', 1_000);
    g.printer.start('frame');
    g.advance(60);
    g.printer.start('frame');
    g.advance(60);
    expect(g.cargo.parts('frame')).toBe(2);
    expect(applyCargoAction(g.cargo, null, { kind: 'jettison-all' }).ok).toBe(true);
    const r = replay(zeroState(), g.journal.drain());
    expectReplayIsLive(g, r);
    expect(fields(r).parts).toEqual(ZERO_PARTS);
  });

  it('Given a hold of parts only (2 FRAMEs, no raw resource), When jettison-all, Then the entry is ok with kgOut 800, and replay tolerates it: 0 parts, every resource 0, nothing negative', () => {
    const g = live();
    g.mine('metal', 800);
    g.printer.start('frame');
    g.advance(60);
    g.printer.start('frame');
    g.advance(60);
    expect(g.cargo.snapshot()).toEqual(ZERO_RES);
    expect(applyCargoAction(g.cargo, null, { kind: 'jettison-all' }).ok).toBe(true);
    const all = g.journal.drain();
    const jet = all.find((e) => e.source === 'cargo' && e.payload.action.kind === 'jettison-all')!;
    expect(jet.source === 'cargo' && jet.payload.result.kgOut).toBe(800);
    const r = replay(zeroState(), all);
    expect(r.cargo).toEqual(ZERO_RES);
    expect(fields(r).parts).toEqual(ZERO_PARTS);
    for (const v of [...Object.values(r.cargo), ...Object.values(fields(r).parts)]) expect(v).toBeGreaterThanOrEqual(0);
  });

  it('Given parts, a jettison-all and parts again, When compacted at every cut, Then replay equals the full log (compactEntries resets the parts the prefix filled)', () => {
    const g = live();
    g.mine('metal', 1_600);
    for (let i = 0; i < 2; i++) {
      g.printer.start('frame');
      g.advance(60);
    }
    applyCargoAction(g.cargo, null, { kind: 'jettison-all' });
    g.mine('metal', 800);
    for (let i = 0; i < 2; i++) {
      g.printer.start('frame');
      g.advance(60);
    }
    const all = g.journal.drain();
    const full = replay(zeroState(), all);
    expectReplayIsLive(g, full);
    for (let keep = 1; keep <= all.length; keep++) {
      expect(fields(replay(zeroState(), compactEntries(all, keep))), `keep ${keep}`).toEqual(fields(full));
    }
  });

  it('Given 2 FRAMEs in the hold, When a cargo cannibalization entry is replayed, Then the parts are gone and the tank gets its fuelKg; buildSpentKg is untouched by its kgOut', () => {
    const start = (seq: number, kind: string, recipe: string): ActionEntry =>
      ({
        seq,
        source: 'build',
        payload: { action: { kind, recipe }, result: { ok: true, partsOut: 0, kgOut: 0 } },
        wallMs: WALL,
        orbitSeconds: 0,
      }) as unknown as ActionEntry;
    const log: ActionEntry[] = [
      { seq: 1, source: 'cargo', payload: { action: { kind: 'mine', asteroidId: AST, resource: 'metal', kg: 800 }, result: { ok: true, kgIn: 800, kgOut: 0, fuelKg: 0, restoredFrac: 0 } }, wallMs: WALL, orbitSeconds: 0 },
      start(2, 'build-start', 'frame'),
      start(3, 'build-finish', 'frame'),
      start(4, 'build-start', 'frame'),
      start(5, 'build-finish', 'frame'),
      { seq: 6, source: 'cargo', payload: { action: { kind: 'cannibalize-cargo' }, result: { ok: true, kgIn: 0, kgOut: 800, fuelKg: 600, restoredFrac: 0 } }, wallMs: WALL, orbitSeconds: 0 },
    ];
    const r = replay(zeroState(), log);
    expect(fields(r).parts).toEqual(ZERO_PARTS);
    expect(r.cargo).toEqual(ZERO_RES);
    expect(r.tank.massKg).toBe(600);
    expect(fields(r).buildSpentKg).toEqual({ ...ZERO_RES, metal: 800 });
  });
});
