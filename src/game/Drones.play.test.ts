/**
 * v5 sub-plan 4 — the mine drones as the player meets them: the resources
 * screen's keys (set out, pack down), B (collect), the printer's limit of
 * four, the targets and the chart. Real Mining, Printer, Resources, Drones.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Quaternion, Vector3 } from 'three';

import { bus } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import { actionForKey, type ActionName } from '@/core/Input';
import { modes } from '@/core/Modes';
import { fieldRocks } from '@/gen/belt';
import { Cargo } from '@/ship/cargo';
import { DRONE_STORE_KG } from '@/ship/drone';
import { Propellant } from '@/ship/propellant';
import { ShipState } from '@/ship/ShipState';
import { actionRow } from '@/ui/actionRows';
import { Resources } from '@/ui/Resources';
import { resourcesView, type ResourcesViewInput } from '@/ui/resourcesState';
import { Belt } from './Belt';
import { Drones, type DroneView } from './Drones';
import { Mining } from './Mining';
import { HAUL_ACTION_S } from './miningRules';
import { places } from './places';
import { Printer } from './Printer';
import type { Sites } from './Sites';
import { startSystem } from './testing/beltFixture';
import { WorldState } from './worldState';

const K = 3;
const offs: Array<() => void> = [];
beforeEach(() => {
  if (modes.base !== 'flight') modes.go('flight');
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  if (modes.base !== 'flight') modes.go('flight');
});

const NO_SITES = {
  targets: () => [],
  known: () => false,
  siteWorld: () => false,
  siteVelocity: () => false,
  siteRadius: () => 0,
  siteName: (id: string) => id,
  siteKind: () => '',
  cruiseTarget: (id: string | null) => id,
  scan: () => null,
  isWreck: () => false,
  newContact: () => null,
  suspects: () => [],
  padDir: () => false,
  outpostDir: () => false,
  lead: () => null,
} as unknown as Sites;

function rig(o: { parts?: Partial<Record<'drone' | 'frame' | 'circuit' | 'coil', number>>; capacityKg?: number } = {}) {
  const sys = startSystem();
  const world = {
    system: sys,
    orbitSeconds: 0,
    playSeconds: 0,
    paused: false,
    frozen: false,
    simulatedSeconds: 1,
    cargo: new Cargo(o.capacityKg ?? 8_000),
    ship: new ShipState(),
    shipParent: null,
    flight: { worldPosition: new Vector3(), velocity: new Vector3(), propellant: new Propellant(16_000, 0.5) },
  };
  world.cargo.restore({}, { drone: 1, ...o.parts });
  const worldState = new WorldState({ orbitSeconds: () => 0, wallMs: () => 0 });
  const belt = new Belt({ universe: world, worldState });
  const drones = new Drones({ universe: world, belt, worldState });
  const targeting = { targetId: null as string | null };
  const mining = new Mining({ universe: world as never, belt, worldState, targeting, cruise: { busy: false }, warp: { phase: 'idle' }, sites: null, drones });
  const printer = new Printer({ universe: world as never, dronesOut: () => drones.count });
  const screen = new Resources({
    universe: world as never,
    mining,
    cruise: { busy: false },
    warp: { phase: 'idle' },
    recovery: { active: false },
    printer,
    drones,
  });
  const logs: string[] = [];
  offs.push(bus.on('log', ({ text }) => logs.push(text)));
  let keys = new Set<ActionName>();
  const ctx = { input: { pressed: (a: ActionName) => keys.has(a) } } as unknown as EngineContext;
  belt.update(0, ctx);
  mining.init(ctx);
  offs.push(() => mining.dispose());
  const rocks = fieldRocks(sys.id, sys.seed, K);
  const fid = `field:${sys.id}:${K}`;
  const at = (n: number): string => {
    const f = new Vector3();
    belt.fieldWorld(fid, f);
    belt.fieldVelocity(fid, world.flight.velocity);
    world.flight.worldPosition.copy(f).add(new Vector3(...rocks[n]!.offsetKm)).add(new Vector3(0, rocks[n]!.radiusKm + 0.3, 0));
    targeting.targetId = rocks[n]!.id;
    return rocks[n]!.id;
  };
  /** Seconds of flight, one frame each. */
  const fly = (s = 1): void => {
    for (let i = 0; i < s; i++) {
      world.playSeconds += 1;
      drones.update(1, ctx);
      mining.update(1, ctx);
      printer.update(1, ctx);
      keys = new Set();
    }
  };
  const press = (code: string): void => {
    keys.add(actionForKey(code)!);
    fly();
  };
  /** Keys on the open screen. */
  const onScreen = (...codes: string[]): void => {
    if (modes.base !== 'resources') modes.go('resources');
    for (const code of codes) {
      screen.onKeyDown({ code, repeat: false, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {}, stopPropagation() {} } as unknown as KeyboardEvent);
    }
  };
  const close = (): void => modes.go('flight');
  const best = (r: 'ice' | 'metal' | 'silicate' | 'rare'): number => rocks.reduce((b, a, i) => (a.composition[r] > rocks[b]!.composition[r] ? i : b), 0);
  return { world, worldState, belt, drones, mining, printer, screen, targeting, logs, ctx, rocks, at, fly, press, onScreen, close, best, sys };
}

const DOWN = (n: number): string[] => Array.from({ length: n }, () => 'ArrowDown');

describe('D1 — set out from the resources screen', () => {
  it('Given the ship at rest by a targeted rock, When Enter on MINING DRONE, Then it is out and mines the beam’s resource', () => {
    const g = rig();
    g.mining.setBeamResource('metal');
    g.at(g.best('metal'));
    g.fly();
    // Four resources, then the parts: the drone is the only one.
    g.onScreen(...DOWN(4), 'Enter');
    expect(g.drones.list()).toMatchObject([{ id: 'drone:1', resource: 'metal', status: 'mining', here: true }]);
    expect(g.world.cargo.parts('drone')).toBe(0);
  });

  it.each([
    ['no rock is targeted', 'CANNOT SET OUT — NO ASTEROID TARGETED', (g: ReturnType<typeof rig>) => void (g.targeting.targetId = null)],
    ['it is out of range', 'CANNOT SET OUT — OUT OF RANGE', (g: ReturnType<typeof rig>) => void (g.world.flight.worldPosition.y += 4)],
    ['it drifts', 'CANNOT SET OUT — MATCH SPEED', (g: ReturnType<typeof rig>) => void (g.world.flight.velocity.x += 0.02)],
  ])('Given %s, Then the log says so and the drone stays aboard', (_n, text, spoil) => {
    const g = rig();
    g.at(g.best('ice'));
    spoil(g);
    g.fly();
    g.onScreen(...DOWN(4), 'Enter');
    expect(g.logs).toContain(text);
    expect(g.world.cargo.parts('drone')).toBe(1);
    expect(g.drones.count).toBe(0);
  });

  it('Given it has just been set out, Then it stands on the ship’s side of the rock, in reach at once', () => {
    const g = rig();
    g.at(g.best('ice'));
    g.fly();
    g.onScreen(...DOWN(4), 'Enter');
    const p = new Vector3();
    g.drones.siteWorld('drone:1', p);
    expect(p.distanceTo(g.world.flight.worldPosition)).toBeLessThan(0.3);
  });

  it.each([0, 1, 2.5, 4])('Given the ship rolled %s rad, Then each of the four stands above it as the pilot sees it', (roll) => {
    const g = rig({ parts: { drone: 4 } });
    const id = g.at(g.best('ice'));
    // Nose to the rock (straight down here), rolled about that line.
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(0, -1, 0)).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, -1), roll));
    (g.world.flight as { orientation?: Quaternion }).orientation = q;
    const up = new Vector3(0, 1, 0).applyQuaternion(q);
    for (let i = 0; i < 4; i++) g.drones.place(id, 'ice');
    const p = new Vector3();
    for (const d of g.drones.targets()) {
      g.drones.siteWorld(d, p);
      expect(p.sub(g.world.flight.worldPosition).dot(up), d).toBeGreaterThan(0.02);
    }
  });

  it('Given the last one aboard, When Enter is pressed once more, Then the beam is as it was and nothing else happened', () => {
    const g = rig();
    g.mining.setBeamResource('rare');
    g.at(g.best('rare'));
    g.fly();
    g.onScreen(...DOWN(4), 'Enter', 'Enter');
    expect(g.mining.beamResource).toBe('rare');
    expect(g.drones.count).toBe(1);
  });

  it('Given a full hold, Then it can be set out all the same: that makes room', () => {
    const g = rig({ capacityKg: 1_780 });
    g.at(g.best('ice'));
    g.fly();
    expect(g.world.cargo.freeKg).toBe(0);
    expect(g.mining.placeRefusal()).toBeNull();
  });
});

describe('D3 — B collects', () => {
  function stocked(capacityKg = 8_000) {
    const g = rig({ capacityKg });
    g.mining.setBeamResource('metal');
    g.at(g.best('metal'));
    g.fly();
    g.onScreen(...DOWN(4), 'Enter');
    g.close();
    g.targeting.targetId = 'drone:1';
    return g;
  }

  it('Given 1 200 kg and more in the store and room for 1 000, When B, Then the hold is full after 5 s and the rest stays', () => {
    const g = stocked(1_780);
    g.world.cargo.restore({ ice: 780 });
    g.fly(120);
    expect(actionRow('mine', g.mining.status('mine')).text).toBe('▸ READY · COLLECT');
    g.press('KeyB');
    expect(actionRow('mine', g.mining.status('mine')).text).toMatch(/^COLLECT \d S$/);
    expect(g.world.cargo.kg('metal')).toBe(0);
    g.fly(HAUL_ACTION_S);
    expect(g.world.cargo.kg('metal')).toBeCloseTo(1_000, 6);
    const left = g.drones.list()[0]!.storeKg;
    expect(left).toBeGreaterThan(200);
    expect(g.logs.some((t) => /^COLLECTED · 1 000 KG METAL · \d+ KG LEFT IN THE DRONE$/.test(t))).toBe(true);
    expect(actionRow('mine', g.mining.status('mine')).text).toBe('HOLD FULL');
  });

  it('Given the ship is moved away on the way, Then nothing changes hands', () => {
    const g = stocked();
    g.fly(60);
    g.press('KeyB');
    g.world.flight.worldPosition.y += 3;
    g.fly(HAUL_ACTION_S);
    expect(g.logs).toContain('COLLECTING ABORTED');
    expect(g.world.cargo.kg('metal')).toBe(0);
    expect(actionRow('mine', g.mining.status('mine')).text).toContain('OUT OF RANGE');
  });
});

describe('D5 — packed down from the screen, and asked first', () => {
  function out() {
    const g = rig();
    g.at(g.best('ice'));
    g.fly();
    g.onScreen(...DOWN(4), 'Enter');
    return g;
  }

  it('Given an empty store, When Enter on the drone, Then it is packed at once, with the mark on the part it became', () => {
    const g = out();
    g.onScreen(...DOWN(4), 'Enter');
    expect(g.drones.count).toBe(0);
    expect(g.world.cargo.parts('drone')).toBe(1);
    g.onScreen('Enter');
    expect(g.drones.count, 'Enter again sets it out').toBe(1);
  });

  it('Given something in the store, Then the first Enter asks, another key forgets it, and Enter twice loses the store', () => {
    const g = out();
    g.close();
    g.fly(30);
    g.onScreen(...DOWN(4), 'Enter', 'ArrowUp', 'ArrowDown', 'Enter');
    expect(g.drones.count, 'asked twice, never confirmed').toBe(1);
    g.onScreen('Enter');
    expect(g.drones.count).toBe(0);
    expect(g.logs).toContain('DRONE 1 PACKED DOWN · 300 KG ICE LEFT BEHIND');
    expect(g.world.cargo.kg('ice')).toBe(0);
  });

  it('Given the screen is closed on the question, When it is opened again, Then it asks again', () => {
    const g = out();
    g.close();
    g.fly(30);
    g.onScreen(...DOWN(4), 'Enter');
    g.close();
    g.screen.onModeChange('flight', 'resources');
    g.onScreen('Enter');
    expect(g.drones.count).toBe(1);
  });
});

describe('D8 — four at most', () => {
  it('Given one at work, two aboard and one in the printer, Then a fifth is refused with the reason', () => {
    const g = rig({ parts: { drone: 3, frame: 2, circuit: 2, coil: 1 } });
    g.world.ship.restore({ installed: { printer: 1 }, inheritedDrive: false });
    g.at(g.best('ice'));
    g.fly();
    expect(g.drones.place(g.targeting.targetId!, 'ice')).toBe('drone:1');
    expect(g.printer.start('drone')).toBeNull();
    g.world.cargo.restore({}, { drone: 2, frame: 2, circuit: 2, coil: 1 });
    expect(g.printer.start('drone')).toEqual({ reason: 'fleet' });
    expect(g.logs.at(-1)).toBe('4 DRONES AT MOST');
    expect(g.world.cargo.parts('frame')).toBe(2);
  });
});

describe('M9 — targets, the chart and T', () => {
  it('Given a drone here, Then it is a target with a place, a name and a field to fly to; elsewhere it is not', () => {
    const g = rig();
    g.at(g.best('ice'));
    g.fly();
    g.drones.place(g.targeting.targetId!, 'ice');
    g.fly();
    const p = places(NO_SITES, g.drones);
    expect(p.targets()).toEqual(['drone:1']);
    expect([p.siteName('drone:1'), p.siteKind('drone:1')]).toEqual(['DRONE 1', 'mining drone · ice']);
    expect(p.cruiseTarget('drone:1')).toBe(`field:${g.sys.id}:${K}`);
    expect(p.siteWorld('drone:1', new Vector3())).toBe(true);
    const s = p.scan('drone:1');
    expect(s && 'scan' in s && s.scan.lines.join('\n')).toContain('mining');
    g.world.system = { ...g.sys, id: 'elsewhere' };
    expect(p.targets()).toEqual([]);
    expect(p.known('drone:1')).toBe(false);
    expect(p.scan('drone:1')).toBeNull();
  });

});

describe('the screen’s words', () => {
  const view = (o: Partial<ResourcesViewInput>) =>
    resourcesView({
      cargo: { ice: 0, metal: 0, silicate: 0, rare: 0 },
      capacityKg: 8_000,
      selected: 'ice',
      beam: 'rare',
      refine: { kind: 'blocked', reason: 'busy' } as never,
      repair: { kind: 'blocked', reason: 'busy' } as never,
      ...o,
    });
  const d = (n: number, o: Partial<DroneView> = {}): DroneView => ({
    id: `drone:${n}`, name: `DRONE ${n}`, resource: 'rare', storeKg: 1_234, status: 'mining', place: 'BELT · Skruz 3', here: true, ...o,
  });

  it('Given drones in the three states, Then each row has its resource, store, state and place', () => {
    const v = view({ drones: [d(1), d(2, { status: 'full', storeKg: DRONE_STORE_KG }), d(3, { status: 'empty', storeKg: 0 })], drone: 'drone:2', packRefusal: 'elsewhere' });
    expect(v.drones.map((r) => `${r.name} ${r.resource} ${r.store} ${r.status} ${r.place}`)).toEqual([
      'DRONE 1 RARE 1 234 / 24 000 KG MINING BELT · SKRUZ 3',
      'DRONE 2 RARE 24 000 / 24 000 KG FULL BELT · SKRUZ 3',
      'DRONE 3 RARE 0 / 24 000 KG FIELD EMPTY BELT · SKRUZ 3',
    ]);
    expect(v.drones.map((r) => r.selected)).toEqual([false, true, false]);
    expect(v.note).toBe('CANNOT PACK DOWN — NOT IN THIS SYSTEM');
  });

  it('Given the question, Then it says how much is lost; the part’s line says what Enter mines', () => {
    expect(view({ drones: [d(1)], drone: 'drone:1', packRefusal: null, confirming: true }).note).toBe('1 234 KG RARE WILL BE LOST — ENTER AGAIN TO PACK DOWN');
    const parts = { frame: 0, circuit: 0, coil: 0, core: 0, drone: 1 };
    expect(view({ parts, part: 'drone', placeRefusal: null }).note).toBe('ENTER SETS IT OUT AT THIS ASTEROID TO MINE RARE');
    expect(view({ parts, part: 'drone', placeRefusal: 'not-here' }).note).toBe('CANNOT SET OUT — NO RARE HERE');
    expect(view({}).note).toBeNull();
  });
});

vi.setConfig({ testTimeout: 20_000 });

describe('what four drones cost a frame', () => {
  it('Given four at work in four far fields, When frames pass, Then no field is built again', () => {
    const g = rig({ parts: { drone: 4 } });
    for (const k of [100, 200, 300, 400]) expect(g.drones.place(fieldRocks(g.sys.id, g.sys.seed, k)[0]!.id, 'ice')).not.toBeNull();
    g.fly(2);
    const seen = (g.belt as unknown as { far: unknown[] }).far.slice();
    g.fly(10);
    expect((g.belt as unknown as { far: unknown[] }).far).toEqual(seen);
    (g.belt as unknown as { far: unknown[] }).far.forEach((f, i) => expect(f).toBe(seen[i]));
    expect(seen.filter(Boolean).length).toBeGreaterThanOrEqual(4);
  });
});
