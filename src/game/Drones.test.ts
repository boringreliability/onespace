/**
 * v5 sub-plan 4 — the mine drones in the game: set out, at work, collected
 * from, packed down; and the books (D7), live, from the log, and after a
 * reload that only has the WAL.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import { bus, type GameEvents } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import { fieldRocks, type Resource } from '@/gen/belt';
import { ActionJournal } from '@/save/actionJournal';
import { mergeCritical } from '@/save/bootLoad';
import v2golden from '@/save/fixtures/v2-golden.json';
import { replay, zeroState } from '@/save/replay';
import type { Save } from '@/save/schema';
import { SaveV6Schema } from '@/save/schema';
import { asCurrent } from '@/save/testing/currentSave';
import { Cargo, applyCargoAction } from '@/ship/cargo';
import { DRONE_STORE_KG } from '@/ship/drone';
import { partWeightKg } from '@/ship/recipes';
import { Belt } from './Belt';
import { Drones } from './Drones';
import { WorldState } from './worldState';
import { startSystem } from './testing/beltFixture';

const K = 3;
const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function rig(o: { parts?: number; capacityKg?: number } = {}) {
  const sys = startSystem();
  const world = {
    system: sys as ReturnType<typeof startSystem> | null,
    orbitSeconds: 0,
    playSeconds: 100,
    cargo: new Cargo(o.capacityKg ?? 8_000),
    shipParent: null,
    flight: { worldPosition: new Vector3(), velocity: new Vector3() },
  };
  world.cargo.restore({}, { drone: o.parts ?? 1 });
  const journal = new ActionJournal({ wallMs: () => 5, orbitSeconds: () => 7 });
  offs.push(() => journal.dispose());
  const worldState = new WorldState({ orbitSeconds: () => 7, wallMs: () => 5, onMined: (e) => journal.noteMined(e) });
  const belt = new Belt({ universe: world, worldState });
  let acts = 0;
  const drones = new Drones({ universe: world, belt, worldState, onAct: () => acts++ });
  const logs: string[] = [];
  const seen: GameEvents['drone:action'][] = [];
  const broken: string[] = [];
  offs.push(bus.on('log', ({ text }) => logs.push(text)));
  offs.push(bus.on('drone:action', (e) => seen.push(e)));
  offs.push(bus.on('asteroid:destroyed', (e) => broken.push(e.asteroidId)));
  const ctx = {} as EngineContext;
  belt.update(0, ctx); // reads the system
  const rocks = fieldRocks(sys.id, sys.seed, K);
  /** The ship at rest 0.3 km off rock n. */
  const at = (n: number): string => {
    const f = new Vector3();
    belt.fieldWorld(`field:${sys.id}:${K}`, f);
    belt.fieldVelocity(`field:${sys.id}:${K}`, world.flight.velocity);
    const r = rocks[n]!;
    world.flight.worldPosition.copy(f).add(new Vector3(...r.offsetKm)).add(new Vector3(0, r.radiusKm + 0.3, 0));
    belt.update(0, ctx);
    return r.id;
  };
  const play = (s: number, steps = 1): void => {
    for (let i = 0; i < steps; i++) {
      world.playSeconds += s / steps;
      drones.update(0, ctx);
    }
  };
  const gone = (r: Resource): number => rocks.reduce((sum, a) => sum + worldState.depleted(a.id)[r], 0);
  const best = (r: Resource): number => rocks.reduce((b, a, i) => (a.composition[r] > rocks[b]!.composition[r] ? i : b), 0);
  return { world, worldState, belt, drones, journal, logs, seen, broken, rocks, at, play, gone, best, ctx, acts: () => acts, sys };
}

/** Set one out at the richest rock for `r`. */
function working(r: Resource = 'metal', o: Parameters<typeof rig>[0] = {}) {
  const g = rig(o);
  const n = g.best(r);
  expect(g.drones.place(g.at(n), r)).toBe('drone:1');
  return { ...g, n };
}

describe('set out (M2, D1)', () => {
  it('Given a drone in the hold, When set out at a rock, Then it leaves the hold and works there with the beam’s resource', () => {
    const g = working('rare');
    expect(g.world.cargo.parts('drone')).toBe(0);
    expect(g.drones.snapshot()).toEqual([
      { id: 'drone:1', system: { id: g.sys.id, seed: g.sys.seed, name: g.sys.name }, field: K, rock: g.n, resource: 'rare', storeKg: 0 },
    ]);
    expect(g.logs).toContain('DRONE 1 SET OUT · RARE');
    expect(g.acts(), 'the WAL is told').toBe(1);
    expect(g.seen.map((e) => e.act)).toEqual(['place']);
  });

  it('Given no drone in the hold, Then nothing happens', () => {
    const g = rig({ parts: 0 });
    expect(g.drones.place(g.at(0), 'ice')).toBeNull();
    expect(g.drones.snapshot()).toEqual([]);
    expect(g.seen).toEqual([]);
  });
});

describe('at work (M3, M4, M8)', () => {
  it('Given the ship in another system, When time passes, Then the store grows all the same (D6)', () => {
    const g = working('metal');
    g.world.system = { ...g.sys, id: 'elsewhere', seed: 9, hasAsteroidBelt: false };
    g.belt.update(0, g.ctx);
    g.play(600, 60);
    expect(g.drones.snapshot()[0]!.storeKg).toBeCloseTo(6_000, 5);
    expect(g.drones.has('drone:1'), 'not a target here').toBe(false);
  });

  it('Given play time stands still, Then so does the drone', () => {
    const g = working();
    for (let i = 0; i < 100; i++) g.drones.update(10, g.ctx);
    expect(g.drones.snapshot()[0]!.storeKg).toBe(0);
  });

  it('Given the store is full, Then the log says so once', () => {
    const g = working('metal');
    g.play(DRONE_STORE_KG / 10 + 500, 200);
    g.play(500, 50);
    expect(g.logs.filter((t) => t.startsWith('DRONE 1 FULL'))).toHaveLength(1);
    expect(g.drones.list()[0]).toMatchObject({ status: 'full', storeKg: DRONE_STORE_KG });
  });

  it('Given the field has no more, Then the log says so once, and a load does not say it again', () => {
    const g = working('rare');
    g.play(20_000, 100);
    expect(g.logs.filter((t) => t === 'DRONE 1 — NO RARE LEFT IN THE FIELD')).toHaveLength(1);
    expect(g.drones.list()[0]!.status).toBe('empty');
    g.logs.length = 0;
    g.drones.restore(g.drones.snapshot());
    g.play(100, 5);
    expect(g.logs).toEqual([]);
  });

  it('Given a rock is emptied of everything beside the ship, Then it breaks up as for the ship’s beam', () => {
    const g = working('metal');
    const a = g.rocks[g.n]!;
    for (const r of ['ice', 'silicate', 'rare'] as const) g.worldState.recordMined(a.id, r, a.composition[r], 'local');
    g.worldState.recordMined(a.id, 'metal', a.composition.metal - 40, 'local');
    g.play(10, 10);
    expect(g.broken).toEqual([a.id]);
  });
});

describe('collected (M5, D3)', () => {
  it('Given more in the store than fits, When collected, Then the hold is full and the rest stays', () => {
    const g = working('metal', { capacityKg: 2_000 });
    g.play(500, 10);
    expect(g.drones.haulRefusal('drone:1')).toBeNull();
    expect(g.drones.haul('drone:1')).toBeCloseTo(2_000, 6);
    expect(g.world.cargo.kg('metal')).toBeCloseTo(2_000, 6);
    expect(g.drones.snapshot()[0]!.storeKg).toBeCloseTo(3_000, 5);
    expect(g.drones.haulRefusal('drone:1')).toBe('hold-full');
  });

  it('Given an empty store, Then it says so', () => {
    expect(working().drones.haulRefusal('drone:1')).toBe('store-empty');
  });
});

describe('packed down (M6, D5)', () => {
  it('Given it is beside the ship, When packed, Then it is a part again and its number is free', () => {
    const g = working();
    expect(g.drones.packRefusal('drone:1')).toBeNull();
    expect(g.drones.pack('drone:1')).toBe(true);
    expect(g.world.cargo.parts('drone')).toBe(1);
    expect(g.drones.snapshot()).toEqual([]);
    expect(g.drones.place(g.at(g.n), 'ice')).toBe('drone:1');
    expect(g.drones.snapshot()[0]).toMatchObject({ resource: 'ice', storeKg: 0 });
  });

  it('Given it is too far away, too fast, in another system, or the hold is full, Then it says which', () => {
    const g = working('metal', { capacityKg: 2_000 });
    g.world.flight.velocity.x += 0.1;
    expect(g.drones.packRefusal('drone:1')).toBe('speed');
    g.world.flight.worldPosition.y += 5;
    expect(g.drones.packRefusal('drone:1')).toBe('range');
    g.world.system = null;
    expect(g.drones.packRefusal('drone:1')).toBe('elsewhere');
    g.world.system = g.sys;
    g.at(g.n);
    g.world.cargo.restore({ ice: 2_000 - partWeightKg('drone') + 1 });
    expect(g.drones.packRefusal('drone:1')).toBe('hold-full');
    expect(g.drones.pack('drone:1')).toBe(false);
    expect(g.drones.snapshot()).toHaveLength(1);
  });
});

describe('the books (D7)', () => {
  it('Given the player and two drones share a rock, Then rocks + stores + hold always hold the same', () => {
    const g = rig({ parts: 2 });
    const n = g.best('metal');
    const id = g.at(n);
    g.drones.place(id, 'metal');
    g.drones.place(id, 'metal');
    const sum = (): number => g.drones.snapshot().reduce((s, d) => s + d.storeKg, 0) + g.world.cargo.kg('metal') - g.gone('metal');
    for (let i = 0; i < 400; i++) {
      g.play(7);
      const rest = g.belt.remainingKg(id, 'metal');
      const r = applyCargoAction(g.world.cargo, null, { kind: 'mine', asteroidId: id, resource: 'metal', kg: Math.min(11, rest) });
      if (r.ok) g.worldState.recordMined(id, 'metal', r.kgIn, 'local');
      if (i % 50 === 0) g.drones.haul('drone:2');
      expect(sum()).toBeCloseTo(0, 5);
      expect(g.belt.remainingKg(id, 'metal')).toBeGreaterThanOrEqual(0);
    }
    for (const a of g.rocks) expect(g.worldState.depleted(a.id).metal).toBeLessThanOrEqual(a.composition.metal + 1e-6);
  });

  it('Given the log alone, When replayed, Then the hold, the parts and every rock come out as they are', () => {
    const g = working('metal');
    g.play(300, 30);
    g.drones.haul('drone:1');
    g.play(200, 20);
    g.drones.book();
    g.play(100, 10);
    g.drones.pack('drone:1');
    const s = replay({ ...zeroState(), parts: { ...zeroState().parts, drone: 1 } }, g.journal.peek());
    expect(s.cargo.metal).toBeCloseTo(g.world.cargo.kg('metal'), 6);
    expect(s.parts.drone).toBe(1);
    for (const [id, d] of Object.entries(s.depletion)) expect(d.metal).toBeCloseTo(g.worldState.depleted(id).metal, 6);
    expect(g.gone('metal')).toBeCloseTo(6_000, 5);
  });

  it('Given nothing mined since, When booked again, Then the log does not grow', () => {
    const g = working();
    g.play(10);
    g.drones.book();
    const n = g.journal.size;
    g.drones.book();
    expect(g.journal.size).toBe(n);
  });

  it('Given a reload right after a collection, before the next save, Then hold, store and rocks are as they were', () => {
    const g = working('metal');
    const start = asCurrent(v2golden);
    const save = (): Save => {
      const s = structuredClone(start);
      g.drones.book();
      s.actions = [...s.actions, ...renumber(g.journal.drain())];
      s.ship.cargo = { ...g.world.cargo.snapshot() };
      s.ship.parts = { ...g.world.cargo.partsSnapshot() };
      s.world.entries = [...g.worldState.entries()];
      s.world.drones = g.drones.snapshot();
      return s;
    };
    const base = start.actions.reduce((m, a) => Math.max(m, a.seq), 0);
    const renumber = (l: ReturnType<ActionJournal['drain']>) => l.map((e) => ({ ...e, seq: e.seq + base }));

    g.play(100, 10);
    const saved = save();
    g.play(250, 25);
    g.drones.haul('drone:1');
    const wal = renumber(g.journal.peek().slice() as ReturnType<ActionJournal['drain']>);
    const live = { hold: g.world.cargo.kg('metal'), store: g.drones.snapshot(), gone: g.gone('metal') };
    expect(live.hold).toBeCloseTo(3_500, 5);
    g.play(77, 7); // lost with the crash, from the rocks and the store alike

    const back = mergeCritical(saved, wal.map((e) => ({ e, by: null, saveId: saved.saveId })) as never);
    expect(SaveV6Schema.safeParse(back).success).toBe(true);
    expect(back.ship.cargo.metal).toBeCloseTo(live.hold, 6);
    expect(back.world.drones).toEqual(live.store);
    const w = new WorldState({ orbitSeconds: () => 0, wallMs: () => 0 });
    w.restore(back.world.entries);
    expect(g.rocks.reduce((s, a) => s + w.depleted(a.id).metal, 0)).toBeCloseTo(live.gone, 6);
    // Twice is once.
    expect(mergeCritical(back, wal.map((e) => ({ e, by: null, saveId: saved.saveId })) as never)).toEqual(back);
  });
});

describe('where it is (M9, M10)', () => {
  it('Given the ship beside its rock, Then the drone comes round to the ship’s side, outside the rock', () => {
    const g = working();
    g.play(60, 600);
    const p = new Vector3();
    expect(g.drones.siteWorld('drone:1', p)).toBe(true);
    const ship = g.world.flight.worldPosition;
    expect(p.distanceTo(ship)).toBeLessThan(0.35);
    const rock = new Vector3();
    g.belt.asteroidWorld(g.rocks[g.n]!.id, rock);
    expect(p.distanceTo(rock)).toBeGreaterThan(g.rocks[g.n]!.radiusKm);
  });

  it('Given two on one rock, Then they do not stand in the same place', () => {
    const g = rig({ parts: 2 });
    const id = g.at(g.best('ice'));
    g.drones.place(id, 'ice');
    g.drones.place(id, 'ice');
    g.play(60, 600);
    const a = new Vector3();
    const b = new Vector3();
    g.drones.siteWorld('drone:1', a);
    g.drones.siteWorld('drone:2', b);
    expect(a.distanceTo(b)).toBeGreaterThan(0.05);
  });

  it('Given it mines, Then it has a beam to its rock; full, it has none', () => {
    const g = working();
    g.play(60, 600);
    expect(g.drones.operations).toHaveLength(1);
    const op = g.drones.operations[0]!;
    expect(op.asteroidId).toBe('drone:1');
    expect(op.resource).toBe('metal');
    g.play(5_000, 100);
    expect(g.drones.operations).toHaveLength(0);
  });
});
