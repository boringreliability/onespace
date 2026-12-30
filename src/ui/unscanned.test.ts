/**
 * v5 sub-plan 3 — nothing is given away before the scan (B2–B4): the system
 * chart's ring, readout and mark, and the HUD's target, for the same worlds.
 *
 * SystemMap builds DOM, which node has not: its methods run on an object made
 * from its prototype with recording elements. Targeting is the real module.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import { bus } from '@/core/EventBus';
import { Knowledge } from '@/game/Knowledge';
import { Targeting, type TargetingOptions } from '@/game/Targeting';
import { nodeCtx, startSystem } from '@/game/testing/beltFixture';
import type { PlanetSpec } from '@/gen/types';
import { DEFAULT_SHIP_CONFIG, FlightModel } from '@/ship/FlightModel';
import type { HudTarget } from './Hud';
import { SystemMap } from './SystemMap';

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function knowledge(): Knowledge {
  const k = new Knowledge({ system: startSystem() });
  k.init();
  offs.push(() => k.dispose());
  return k;
}
const scan = (id: string) => bus.emit('scan:complete', { targetId: id, name: id, lines: [], kind: 'world' } as never);

const planets = startSystem().planets;
const mooned = planets.find((p) => p.moons.length > 0)!;
const moonless = planets.find((p) => p.moons.length === 0);

class El {
  readonly attrs: Record<string, string> = {};
  textContent = '';
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
}

function chart(k: Knowledge | undefined) {
  const m = Object.create(SystemMap.prototype) as Record<string, unknown>;
  const info = { name: new El(), type: new El(), range: new El(), eta: new El(), gravity: new El() };
  Object.assign(m, {
    opts: { ...(k ? { knowledge: k } : {}) },
    infoEls: info,
    markSelected: null,
    beltSelected: false,
    beltNode: null,
    courseTo: new Vector3(),
    universe: { flight: { worldPosition: new Vector3(1e9, 0, 0) }, allBodies: () => [], orbitSeconds: 0, system: startSystem() },
  });
  const p = SystemMap.prototype as unknown as { colour(n: unknown): void; quote(): void };
  return {
    ring(spec: PlanetSpec) {
      const el = new El();
      p.colour.call(m, { spec, el });
      return el.attrs;
    },
    quote(spec: PlanetSpec) {
      m['selected'] = { spec, distanceKm: 5e7 };
      p.quote.call(m);
      return { name: info.name.textContent, type: info.type.textContent, gravity: info.gravity.textContent };
    },
  };
}

describe('the system chart', () => {
  it('Given nothing scanned, Then every world has the same ring: colour, size and mark', () => {
    const c = chart(knowledge());
    expect(planets.length).toBeGreaterThan(2);
    const seen = new Set(planets.map((p) => JSON.stringify(c.ring(p))));
    expect(seen.size).toBe(1);
    expect(c.ring(mooned)['data-known']).toBe('0');
  });

  it('Given nothing scanned, Then the readout is the name, unscanned · ? moons and ? gravity', () => {
    const c = chart(knowledge());
    for (const p of planets) expect(c.quote(p)).toEqual({ name: p.name, type: 'unscanned · ? moons', gravity: '?' });
  });

  it('Given one planet scanned, Then it is drawn and told as without the rule, and the others are not', () => {
    const k = knowledge();
    const c = chart(k);
    scan(mooned.id);
    const open = chart(undefined);
    expect(c.ring(mooned)).toEqual(open.ring(mooned));
    expect(c.quote(mooned)).toEqual(open.quote(mooned));
    expect(c.quote(mooned).type).toContain(`${mooned.moons.length} moon`);
    for (const p of planets) if (p !== mooned) expect(c.quote(p).gravity).toBe('?');
    if (moonless) expect(c.ring(moonless)['data-known']).toBe('0');
  });
});

describe('the HUD target', () => {
  function target(spec: PlanetSpec, isMoon: boolean, k: Knowledge | null) {
    const fm = new FlightModel(DEFAULT_SHIP_CONFIG);
    fm.setParent({ position: new Vector3(), velocity: new Vector3(), mu: 1e11 });
    fm.teleport(new Vector3(1e8, 0, 0), new Vector3());
    const body = { spec: { id: spec.id, name: spec.name, radius: spec.radius, isMoon, type: spec.type }, world: new Vector3(1.1e8, 0, 0), worldVelocity: new Vector3(), planet: null };
    let last: HudTarget | null = null;
    const hud = { setTarget: (t: HudTarget | null) => (last = t ? { ...t } : null), setContacts: () => undefined };
    const universe = { paused: false, flight: fm, shipParent: null, system: null, orbitSeconds: 0, allBodies: () => [body] };
    const t = new Targeting({ universe, traffic: null, hud, knowledge: k } as unknown as TargetingOptions);
    offs.push(() => t.dispose());
    let tab = true;
    const ctx = nodeCtx({ input: { pressed: (a: string) => a === 'cycleTarget' && tab, down: () => false } });
    t.init(ctx);
    const frame = (): string => {
      t.update(1 / 60, ctx);
      tab = false;
      return (last as HudTarget | null)?.kind ?? 'no target';
    };
    return { frame };
  }

  it('Given an unscanned planet as target, When it is scanned while it is the target, Then its class appears without reselecting', () => {
    const h = target(mooned, false, knowledge());
    expect(h.frame()).toBe('unscanned');
    scan(mooned.id);
    expect(h.frame()).toBe(mooned.type);
  });

  it('Given a moon as target, When its PLANET is scanned, Then the moon’s class appears (B4)', () => {
    const moon = mooned.moons[0]!;
    const h = target(moon, true, knowledge());
    expect(h.frame()).toBe('moon · unscanned');
    scan(mooned.id);
    expect(h.frame()).toBe(`moon · ${moon.type}`);
  });

  it('Given no Knowledge (a showroom), Then the class is told as before', () => {
    expect(target(mooned, false, null).frame()).toBe(mooned.type);
  });
});
