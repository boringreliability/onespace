/**
 * v5 sub-plan 2 — the trail as the player walks it (S1–S6), in a real start
 * system: the belt, the wreck, its world, the outpost, CORE. The ship is a
 * stub that is put where each step happens.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import { bus, type GameEvents } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import { actionForKey, type ActionName } from '@/core/Input';
import { ActionJournal } from '@/save/actionJournal';
import { Cargo } from '@/ship/cargo';
import { ShipState } from '@/ship/ShipState';
import { Propellant } from '@/ship/propellant';
import { actionRow } from '@/ui/actionRows';
import { sampleTerrain } from '@/gen/terrain';
import type { PlanetSpec } from '@/gen/types';
import { AutoPilot, WRECK_PARKED } from './AutoPilot';
import { Belt } from './Belt';
import { Mining } from './Mining';
import { SALVAGE_ACTION_S } from './miningRules';
import { CONTACT_LOG, LEARN_KM, Sites, rocksAndWrecks, type SitesWorld } from './Sites';
import { bodyTargetId } from './targets';
import { WorldState } from './worldState';
import { startUniverse } from './testing/beltFixture';

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function rig(o: { capacityKg?: number; worldState?: WorldState } = {}) {
  const u = startUniverse();
  const flight = {
    worldPosition: new Vector3(),
    velocity: new Vector3(),
    grounded: false,
    cruising: false,
    propellant: new Propellant(16_000, 0.5),
  };
  const cargo = new Cargo(o.capacityKg ?? 8_000);
  const world = {
    system: u.system,
    orbitSeconds: 0,
    paused: false,
    frozen: false,
    simulatedSeconds: 1,
    startPlace: () => u.startPlace(),
    allBodies: () => u.allBodies(),
    shipParent: null as ReturnType<typeof u.allBodies>[number] | null,
    cargo,
    ship: new ShipState(),
    flight,
  };
  const worldState = o.worldState ?? new WorldState({ orbitSeconds: () => 0, wallMs: () => 0 });
  const belt = new Belt({ universe: world, worldState });
  let acts = 0;
  const sites = new Sites({ universe: world as unknown as SitesWorld, belt, worldState, onAct: () => acts++ });
  sites.init();
  offs.push(() => sites.dispose());
  const logs: string[] = [];
  const seen: GameEvents['site:action'][] = [];
  const targets: Array<string | null> = [];
  offs.push(bus.on('log', ({ text }) => logs.push(text)));
  offs.push(bus.on('site:action', (e) => seen.push(e)));
  offs.push(bus.on('target:changed', ({ id }) => targets.push(id)));
  const ctx = {} as EngineContext;
  const tick = (): void => {
    belt.update(1 / 60, ctx);
    sites.update(1 / 60, ctx);
  };
  tick();
  const wreck = sites.all.wrecks[0]!;
  const outpost = sites.all.outposts[0]!;
  const body = u.allBodies().find((b) => b.spec.id === outpost.bodyId)!;
  const toField = (k: number): void => {
    belt.fieldWorld(`field:${u.system.id}:${k}`, flight.worldPosition);
    tick();
  };
  const scan = (target: string | null): void => {
    const s = sites.scan(target);
    if (s && 'scan' in s) bus.emit('scan:complete', s.scan);
  };
  const scanWorld = (b = body): void => bus.emit('scan:complete', { targetId: b.spec.id, name: b.spec.name, lines: [] });
  /** Stand on the outpost's world, `km` from the structure. */
  const land = (km: number): void => {
    sites.siteWorld(outpost.id, flight.worldPosition);
    const up = flight.worldPosition.clone().sub(body.world).normalize();
    const side = new Vector3(up.y, -up.x, 0).normalize();
    flight.worldPosition.addScaledVector(side, km);
    flight.grounded = true;
    world.shipParent = body;
  };
  return { u, world, flight, cargo, worldState, belt, sites, logs, seen, targets, wreck, outpost, body, tick, toField, scan, scanWorld, land, acts: () => acts };
}

describe('S1 — the wreck reports itself', () => {
  it('Given a new game outside the belt, Then nothing is known of the wreck, and the lead points at the belt', () => {
    const g = rig();
    expect(g.sites.targets()).toEqual([]);
    expect(g.sites.newContact()).toBeNull();
    expect(g.sites.lead()).toEqual({ step: 'belt' });
  });

  it.each(['its own field', 'another field'])('Given the ship comes into %s, Then UNKNOWN CONTACT is a target, said once', (which) => {
    const g = rig();
    g.toField(which === 'its own field' ? g.wreck.field : (g.wreck.field + 3) % 6);
    g.tick();
    expect(g.sites.targets()).toEqual([g.wreck.id]);
    expect(g.sites.siteName(g.wreck.id)).toBe('UNKNOWN CONTACT');
    expect(g.logs.filter((t) => t === CONTACT_LOG)).toHaveLength(1);
    expect(g.sites.lead()).toEqual({ step: 'contact' });
  });

  it('Given the ship passes a field in cruise, Then nothing is picked up until it drops out', () => {
    const g = rig();
    g.flight.cruising = true;
    g.toField(0);
    expect(g.sites.targets()).toEqual([]);
    g.flight.cruising = false;
    g.tick();
    expect(g.sites.targets()).toEqual([g.wreck.id]);
  });
});

describe('S2, S3, S5 — the trail', () => {
  it('Given each step in its order, Then it opens the next, and CORE is learned at the end', () => {
    const g = rig();
    g.toField(g.wreck.field);
    g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
    g.scan(g.wreck.id);
    expect(g.sites.siteName(g.wreck.id)).toBe('WRECK');
    expect(g.logs.at(-1)).toContain(g.outpost.bodyName.toUpperCase());
    expect(g.sites.lead()).toEqual({ step: 'world', world: g.outpost.bodyName });
    expect(g.sites.suspects().map((o) => o.id)).toEqual([g.outpost.id]);

    g.scanWorld();
    expect(g.sites.targets()).toEqual([g.wreck.id, g.outpost.id]);
    expect(g.targets.at(-1)).toBe(g.outpost.id);
    expect(g.sites.suspects()).toEqual([]);
    expect(g.sites.lead()).toEqual({ step: 'outpost', world: g.outpost.bodyName });

    g.land(0.3);
    g.scan(g.outpost.id);
    expect(g.world.ship.knows('core')).toBe(true);
    expect(g.sites.lead()).toBeNull();
    expect(g.seen.map((e) => e.mark)).toEqual(['seen', 'read', 'found', 'learned']);
    expect(g.seen.at(-1)!.teaches).toBe('core');
    expect(g.acts()).toBe(4); // each one in the WAL at once
  });

  it('Given the world is scanned without the wreck, Then the scan says nothing, and a second one after the wreck finds the outpost', () => {
    const g = rig();
    g.scanWorld();
    expect(g.seen).toEqual([]);
    g.toField(g.wreck.field);
    g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
    g.scan(g.wreck.id);
    expect(g.sites.known(g.outpost.id)).toBe(false);
    g.scanWorld();
    expect(g.sites.known(g.outpost.id)).toBe(true);
  });

  it('Given its world turns, Then the outpost has the velocity of the ground under it', () => {
    const g = rig();
    const { rotationPeriod: P, axialTilt: tilt } = g.body.spec;
    const axis = new Vector3(Math.sin(tilt), Math.cos(tilt), 0);
    const at = (t: number): Vector3 => {
      g.body.spin.setFromAxisAngle(axis, (2 * Math.PI * t) / P);
      const p = new Vector3();
      g.sites.siteWorld(g.outpost.id, p);
      return p.sub(g.body.world);
    };
    const moved = at(5).sub(at(-5)).divideScalar(10);
    at(0);
    const v = new Vector3();
    g.sites.siteVelocity(g.outpost.id, v);
    expect(moved.length()).toBeGreaterThan(0.001);
    expect(v.sub(g.body.worldVelocity).distanceTo(moved)).toBeLessThan(moved.length() * 1e-3);

    // On the ground the ship's own velocity leaves the turn out: parked, the outpost stands still.
    g.flight.grounded = true;
    g.sites.siteVelocity(g.outpost.id, v);
    expect(v.distanceTo(g.body.worldVelocity)).toBe(0);
  });

  it('Given another target is picked while the world is swept, Then the find leaves it alone', () => {
    const g = rig();
    g.toField(g.wreck.field);
    g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
    g.scan(g.wreck.id);
    bus.emit('target:changed', { id: g.wreck.id, name: 'WRECK' });
    g.scanWorld();
    expect(g.sites.known(g.outpost.id)).toBe(true);
    expect(g.targets.at(-1)).toBe(g.wreck.id);
    expect(g.logs.at(-1)).toContain('TAB TO TARGET');
  });

  it('Given another world is scanned after the wreck, Then no outpost is found', () => {
    const g = rig();
    g.toField(0);
    g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
    g.scan(g.wreck.id);
    for (const b of g.u.allBodies()) if (b !== g.body) g.scanWorld(b);
    expect(g.sites.known(g.outpost.id)).toBe(false);
  });

  it('Given the wreck beyond 150 km, Then T refuses and says so', () => {
    const g = rig();
    g.toField(g.wreck.field);
    g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
    g.flight.worldPosition.x += 200;
    expect(g.sites.scan(g.wreck.id)).toEqual({ refuse: 'UNKNOWN CONTACT BEYOND ARRAY RANGE' });
  });

  it.each([
    [LEARN_KM - 0.2, true],
    [LEARN_KM + 0.2, false],
  ])('Given a landing %s km off with the world, the outpost or nothing targeted, Then T reads it: %s', (km, ok) => {
    const g = rig();
    g.toField(0);
    g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
    g.scan(g.wreck.id);
    g.scanWorld();
    g.land(km);
    for (const t of [null, g.outpost.id, bodyTargetId(g.outpost.bodyName)]) {
      const s = g.sites.scan(t);
      expect(s !== null && 'scan' in s, String(t)).toBe(ok);
    }
    g.flight.grounded = false;
    expect(g.sites.scan(g.outpost.id)).toHaveProperty('refuse');
  });

  it('Then the outpost stands on the ground the ship stands on, and turns with its world', () => {
    const g = rig();
    const p = g.body.spec as PlanetSpec;
    const at = new Vector3();
    g.sites.siteWorld(g.outpost.id, at);
    const local = at.clone().sub(g.body.world).applyQuaternion(g.body.spin.clone().invert());
    expect(local.length()).toBeCloseTo(p.radius + sampleTerrain(p.terrain, p.seed, g.outpost.dir), 5);
    expect(local.normalize().distanceTo(new Vector3(...g.outpost.dir))).toBeLessThan(1e-9);
  });

  it('Then the drive flies to the field of a wreck and the world of an outpost', () => {
    const g = rig();
    expect(g.sites.cruiseTarget(g.wreck.id)).toBe(`field:${g.u.system.id}:${g.wreck.field}`);
    expect(g.sites.cruiseTarget(g.outpost.id)).toBe(bodyTargetId(g.outpost.bodyName));
    expect(g.sites.cruiseTarget('body:X')).toBe('body:X');
    expect(g.sites.cruiseTarget(null)).toBeNull();
  });
});

/** B beside the wreck, through the real Mining. */
function salvageRig(o: Parameters<typeof rig>[0] = {}) {
  const g = rig(o);
  g.toField(g.wreck.field);
  g.sites.siteWorld(g.wreck.id, g.flight.worldPosition);
  g.flight.worldPosition.x += 0.3;
  g.sites.siteVelocity(g.wreck.id, g.flight.velocity);
  const targeting = { targetId: g.wreck.id as string | null };
  const mining = new Mining({
    universe: g.world as never,
    belt: g.belt,
    worldState: g.worldState,
    targeting,
    cruise: { busy: false },
    warp: { phase: 'idle' },
    sites: g.sites,
  });
  let keys = new Set<ActionName>();
  const ctx = { input: { pressed: (a: ActionName) => keys.has(a) } } as unknown as EngineContext;
  mining.init?.(ctx);
  offs.push(() => mining.dispose?.());
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      mining.update(1, ctx);
      keys = new Set();
    }
  };
  const press = (code: string): void => {
    keys.add(actionForKey(code)!);
    tick();
  };
  tick();
  return { ...g, mining, targeting, tick, press };
}

describe('S2, B3 — B salvages the wreck once', () => {
  it('Given the ship beside it, When B is pressed, Then 2 FRAME and 1 CIRCUIT come aboard after the time, once', () => {
    const g = salvageRig();
    expect(actionRow('mine', g.mining.status('mine')).text).toContain('SALVAGE');
    g.press('KeyB');
    expect(g.mining.operations[0]?.asteroidId).toBe(g.wreck.id);
    g.tick(SALVAGE_ACTION_S - 3);
    expect(g.cargo.parts('frame')).toBe(0);
    g.tick(4);
    expect([g.cargo.parts('frame'), g.cargo.parts('circuit')]).toEqual([2, 1]);
    expect(g.mining.operations).toHaveLength(0);
    g.press('KeyB');
    g.tick(SALVAGE_ACTION_S + 2);
    expect(g.cargo.parts('frame')).toBe(2);
    expect(g.logs.at(-1)).toBe('ALREADY SALVAGED');
    expect(g.seen.filter((e) => e.mark === 'salvaged')).toHaveLength(1);
  });

  it('Given no room for all of it, Then HOLD FULL, and nothing is lost', () => {
    const g = salvageRig({ capacityKg: 500 });
    g.press('KeyB');
    g.tick(SALVAGE_ACTION_S + 2);
    expect(g.logs.at(-1)).toBe('HOLD FULL');
    expect(g.cargo.parts('frame')).toBe(0);
    expect(g.worldState.siteHas(g.wreck.id, 'salvaged')).toBe(false);
  });

  it('Given it drifts out of range, or the target is changed, Then it is aborted and can be done again', () => {
    for (const spoil of ['range', 'target'] as const) {
      const g = salvageRig();
      g.press('KeyB');
      g.tick(5);
      if (spoil === 'range') g.flight.worldPosition.x += 5;
      else g.targeting.targetId = null;
      g.tick(SALVAGE_ACTION_S);
      expect(g.logs, spoil).toContain('SALVAGE ABORTED');
      expect(g.cargo.parts('frame'), spoil).toBe(0);
      expect(g.sites.salvageRefusal(g.wreck.id), spoil).toBeNull();
    }
  });

  it('Given a save and a load in between, Then it stays emptied; and the journal has what came aboard', () => {
    const journal = new ActionJournal({ wallMs: () => 0, orbitSeconds: () => 0 });
    const g = salvageRig();
    g.press('KeyB');
    g.tick(SALVAGE_ACTION_S + 2);
    const loaded = new WorldState({ orbitSeconds: () => 0, wallMs: () => 0 });
    loaded.restore([], g.worldState.siteRecords());
    const h = salvageRig({ worldState: loaded });
    h.press('KeyB');
    h.tick(SALVAGE_ACTION_S + 2);
    expect(h.cargo.parts('frame')).toBe(0);
    expect(JSON.stringify(journal.peek())).toContain('"salvaged"');
  });
});

describe('L at a wreck', () => {
  it('Then the autopilot asks the same thing for rocks and wrecks', () => {
    const g = rig();
    const both = rocksAndWrecks(g.belt, g.sites);
    const at = new Vector3();
    const want = new Vector3();
    expect(both.asteroidWorld(g.wreck.id, at) && g.sites.siteWorld(g.wreck.id, want)).toBe(true);
    expect(at.distanceTo(want)).toBe(0);
    expect(both.asteroidSpec(g.wreck.id)!.radiusKm).toBeGreaterThan(0);
    expect(both.asteroidSpec('ast:none:0:0')).toBeNull();
    expect(WRECK_PARKED).toContain('B TO SALVAGE');
    expect(AutoPilot).toBeDefined();
  });
});
