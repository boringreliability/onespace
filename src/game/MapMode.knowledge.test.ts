/**
 * v5 sub-plan 3 — the galactic chart tells only what the drone has seen (K1,
 * K2), and warns before a jump there is no fuel to come back from (K6).
 *
 * Rig: MapMode's prototype with fake `ui` and `warp`, as in
 * MapMode.jumpGate.test.ts; the galaxy, the systems and the Knowledge are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import { generateGalaxy, sampleSystemsNear, type StarSystemStub } from '@/gen/galaxy';
import { generateSystem } from '@/gen/system';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { INHERITED_JUMP_RANGE_LY } from '@/ship/shipStats';
import { jumpPropellantKg } from '@/ship/travelCost';
import { planetsCell, type SystemDetails } from '@/ui/StarMap';
import { NO_RETURN_FUEL_AGAIN_TEXT, NO_RETURN_FUEL_TEXT, noReturnFuel, type JumpGate } from './jumpGate';
import { Knowledge } from './Knowledge';
import { ASKED_FOR_MS, MapMode } from './MapMode';
import { DEFAULT_UNIVERSE_SEED } from './Universe';
import { nodeCtx } from './testing/beltFixture';

const galaxy = generateGalaxy(DEFAULT_UNIVERSE_SEED);
const HOME = { id: 'gx-1mwhji--377.-3.266.1', name: 'Fyss', position: [-5267.702264680527, -31.999891466926783, 3734.344962382689] as const };
const charted = sampleSystemsNear(galaxy, [...HOME.position], 140, 220);
const ly = (s: StarSystemStub): number => Math.hypot(...s.position.map((x, i) => x - HOME.position[i]!));
const others = charted.filter((s) => s.id !== HOME.id).sort((a, b) => ly(a) - ly(b));
const belted = others.find((s) => ly(s) < 40 && generateSystem(galaxy, s).hasAsteroidBelt && generateSystem(galaxy, s).planets.length > 0)!;
const bare = others.find((s) => ly(s) < 40 && !generateSystem(galaxy, s).hasAsteroidBelt)!;

const logs: string[] = [];
const offs: Array<() => void> = [];
beforeEach(() => {
  logs.length = 0;
  offs.push(bus.on('log', (e) => logs.push(e.text)));
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  vi.restoreAllMocks();
});

function rig(tankKg = PROBE_TANK_CAPACITY_KG, withKnowledge = true) {
  const system = { ...HOME };
  const k = new Knowledge({ system });
  const tank = new Propellant(PROBE_TANK_CAPACITY_KG, tankKg / PROBE_TANK_CAPACITY_KG);
  const engage = vi.fn(() => Promise.reject(new Error('test: warp held')));
  const m = Object.create(MapMode.prototype) as Record<string, unknown>;
  Object.assign(m, {
    open: true,
    asked: null,
    beltMemo: new Map(),
    charted: [...charted],
    knowledge: withKnowledge ? k : null,
    universe: { system, galaxy, flight: { propellant: tank }, ship: { stats: { hasJumpDrive: true, jumpRangeLy: INHERITED_JUMP_RANGE_LY } }, enterSystem: vi.fn() },
    warp: { phase: 'idle', engage },
    ui: { setOrigin: vi.fn(), setOpen: vi.fn() },
    toggle: vi.fn(() => {
      m['open'] = !m['open'];
      m['asked'] = null;
    }),
  });
  const p = MapMode.prototype as unknown as {
    detailsOf(id: string): SystemDetails | null;
    gate(sel: { id: string; distanceLy: number } | null): JumpGate;
    jump(id: string, name: string, ctx: unknown): Promise<void>;
  };
  return {
    m,
    k,
    tank,
    engage,
    details: (id: string) => p.detailsOf.call(m, id),
    gate: (s: StarSystemStub) => p.gate.call(m, { id: s.id, distanceLy: ly(s) }),
    jump: (s: StarSystemStub) => p.jump.call(m, s.id, s.name, nodeCtx()),
  };
}

describe('the panel (B1, B2)', () => {
  it('Given 100 unvisited systems, Then each tells its star and UNVISITED: no planet count, no belt, no civilisation', () => {
    const r = rig();
    const some = others.slice(0, 100);
    expect(some).toHaveLength(100);
    for (const s of some) {
      const d = r.details(s.id)!;
      expect(Object.keys(d).sort(), s.name).toEqual(['note', 'spectralClass']);
      expect(d.note).toBe('UNVISITED');
      expect(planetsCell(d), s.name).toBe('--');
    }
  });

  it('Given a system the drone has been in, Then its planets, its belt and how much is scanned; a scan counts up', () => {
    const r = rig();
    const sys = generateSystem(galaxy, belted);
    r.k.restore({ systems: [belted.id], scanned: [], landed: [] });
    expect(r.details(belted.id)).toMatchObject({ planetCount: sys.planets.length, belt: true, note: `0 / ${sys.planets.length} SCANNED` });
    r.k.restore({ systems: [belted.id], scanned: [sys.planets[0]!.id], landed: [] });
    expect(r.details(belted.id)!.note).toBe(`1 / ${sys.planets.length} SCANNED`);
  });

  it('Given a system charted elsewhere only, Then nothing', () => {
    expect(rig().details('nowhere')).toBeNull();
  });
});

describe('noReturnFuel — the limit', () => {
  it('Given a jump of 100 kg, Then 100 to just under 200 warns; 200 is enough for both ways; 99 is a refusal, not a warning', () => {
    expect([99, 100, 199.9, 200, 500].map((kg) => noReturnFuel(kg, 100))).toEqual([false, true, true, false, false]);
  });
});

describe('the warning (B5, K6)', () => {
  const price = (s: StarSystemStub) => jumpPropellantKg(ly(s));

  it('Given fuel for one way, When the jump is asked for, Then nothing is paid and the chart stays; asked again, it goes', async () => {
    const r = rig(price(bare) * 1.5);
    const before = r.tank.massKg;
    expect(r.gate(bare)).toEqual({ ok: true, warning: { asked: false, text: NO_RETURN_FUEL_TEXT } });
    await r.jump(bare);
    expect(logs).toEqual([NO_RETURN_FUEL_AGAIN_TEXT]);
    expect(r.m['open']).toBe(true);
    expect(r.engage).not.toHaveBeenCalled();
    expect(r.tank.massKg).toBe(before);
    expect(r.gate(bare)).toEqual({ ok: true, warning: { asked: true, text: NO_RETURN_FUEL_AGAIN_TEXT } });
    await r.jump(bare);
    expect(r.engage).toHaveBeenCalledTimes(1);
  });

  it('Given fuel for both ways, Then no warning and the first jump goes', async () => {
    const r = rig(price(bare) * 2.01);
    expect(r.gate(bare)).toEqual({ ok: true });
    await r.jump(bare);
    expect(r.engage).toHaveBeenCalledTimes(1);
  });

  it('Given one system asked about, When another is jumped to, Then it is asked about too', async () => {
    const other = others.find((s) => s.id !== bare.id && Math.abs(ly(s) - ly(bare)) < 5)!;
    const r = rig(Math.max(price(bare), price(other)) * 1.2);
    await r.jump(bare);
    await r.jump(other);
    expect(logs).toEqual([NO_RETURN_FUEL_AGAIN_TEXT, NO_RETURN_FUEL_AGAIN_TEXT]);
    expect(r.engage).not.toHaveBeenCalled();
  });

  it('Given the pilot does not answer, When the jump is asked for much later, Then it is asked about again', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    const r = rig(price(bare) * 1.5);
    await r.jump(bare);
    now.mockReturnValue(1_000 + ASKED_FOR_MS);
    expect(r.gate(bare)).toMatchObject({ warning: { asked: false } });
    await r.jump(bare);
    expect(r.engage).not.toHaveBeenCalled();
    now.mockReturnValue(1_000 + 2 * ASKED_FOR_MS - 1);
    await r.jump(bare);
    expect(r.engage).toHaveBeenCalledTimes(1);
  });

  it('Given a jump already running, When another without return fuel is asked for, Then it is not asked about and the chart closes', async () => {
    const r = rig(price(bare) * 1.5);
    (r.m['warp'] as { phase: string }).phase = 'spool';
    await r.jump(bare);
    expect(r.m['open']).toBe(false);
    expect(r.gate(bare)).toMatchObject({ warning: { asked: false } });
    expect(r.engage).not.toHaveBeenCalled();
  });

  it('Given a belt: seen, it is fuel and there is no warning; not seen, the warning does not tell of it', () => {
    const r = rig(price(belted) * 1.5);
    expect(r.gate(belted)).toEqual({ ok: true, warning: { asked: false, text: NO_RETURN_FUEL_TEXT } });
    r.k.restore({ systems: [belted.id], scanned: [], landed: [] });
    expect(r.gate(belted)).toEqual({ ok: true });
  });

  it('Given a visited system without a belt, Then it still warns', () => {
    const r = rig(price(bare) * 1.5);
    r.k.restore({ systems: [bare.id], scanned: [], landed: [] });
    expect(r.gate(bare)).toMatchObject({ warning: { asked: false } });
  });

  it('Given too little for the jump itself, Then no warning: the price refuses it', async () => {
    const r = rig(price(bare) * 0.5);
    expect(r.gate(bare)).toEqual({ ok: true });
    await r.jump(bare);
    expect(r.engage).not.toHaveBeenCalled();
    expect(logs).not.toContain(NO_RETURN_FUEL_AGAIN_TEXT);
  });
});
