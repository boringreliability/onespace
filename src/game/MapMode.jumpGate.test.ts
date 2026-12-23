/**
 * v5 sub-plan 1, Task 6 (phase A) — `MapMode.jump` asks the jump gate.
 *
 *  - First `no-drive` — before NO CHART FIX and before the origin hint.
 *  - After the origin check, `out-of-range` (`OUT OF RANGE — n LY`).
 *  - Both log the gate's text as `warn` and return BEFORE the chart closes:
 *    the chart stays open, `paidJump` is never reached (no JUMP line, no
 *    `warp.engage`), and the tank is untouched.
 *  - In range — within `jumpRangeLy` or among the three nearest charted
 *    systems (the origin not counted) — the jump runs as today.
 *  - `MapMode` hands the chart the gate: `ui.setJumpGate(…)` (source check;
 *    `init` needs a window and is not run in node).
 *
 * Rig: `MapMode.prototype.jump` called on an object made from MapMode's
 * prototype with fake `ui`, `warp`, `toggle` and a universe that carries only
 * what a jump reads: `system` (id, name, position), `flight.propellant`,
 * `ship.stats` (hasJumpDrive, jumpRangeLy), `galaxy` and `enterSystem`. The
 * constructor (GalaxyView, StarMap: DOM) is not run. `paidJump` is observed
 * through what it does — its JUMP lines, `warp.engage`, the tank — since an
 * ES module's import cannot be spied on.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import { generateGalaxy, sampleSystemsNear, type StarSystemStub } from '@/gen/galaxy';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { INHERITED_JUMP_RANGE_LY, JUMP_DRIVE_RANGE_LY } from '@/ship/shipStats';
import { JUMP_NO_SELECTION_HINT } from './jumpKey';
import { MapMode } from './MapMode';
import { DEFAULT_UNIVERSE_SEED } from './Universe';
import { nodeCtx } from './testing/beltFixture';

type Vec3T = readonly [number, number, number];

const NO_JUMP_DRIVE = 'NO JUMP DRIVE — PRINT ONE: I';
const OUT_15 = `OUT OF RANGE — ${JUMP_DRIVE_RANGE_LY} LY`;

const logs: Array<{ text: string; tone: string }> = [];
const offs: Array<() => void> = [];
beforeEach(() => {
  logs.length = 0;
  offs.push(bus.on('log', (e) => logs.push({ text: e.text, tone: e.tone ?? 'normal' })));
});
afterEach(() => {
  while (offs.length) offs.pop()!();
});

interface Drive {
  hasJumpDrive: boolean;
  jumpRangeLy: number;
}

const NONE: Drive = { hasJumpDrive: false, jumpRangeLy: 0 };
const BUILT: Drive = { hasJumpDrive: true, jumpRangeLy: JUMP_DRIVE_RANGE_LY };
const INHERITED: Drive = { hasJumpDrive: true, jumpRangeLy: INHERITED_JUMP_RANGE_LY };

interface Rig {
  m: Record<string, unknown>;
  toggle: ReturnType<typeof vi.fn>;
  engage: ReturnType<typeof vi.fn>;
  enterSystem: ReturnType<typeof vi.fn>;
  tank: Propellant;
  jump(systemId: string, name: string): Promise<void>;
}

function rig(o: {
  drive: Drive;
  charted: readonly StarSystemStub[];
  origin: { id: string; name: string; position: Vec3T };
  galaxy?: unknown;
  engage?: () => Promise<void>;
}): Rig {
  const tank = new Propellant(PROBE_TANK_CAPACITY_KG, 1);
  const enterSystem = vi.fn();
  const engage = vi.fn(o.engage ?? (() => Promise.reject(new Error('test: warp held'))));
  const m = Object.create(MapMode.prototype) as Record<string, unknown>;
  const toggle = vi.fn(() => {
    m['open'] = !m['open'];
  });
  Object.assign(m, {
    open: true,
    charted: [...o.charted],
    universe: {
      system: { id: o.origin.id, name: o.origin.name, position: o.origin.position },
      flight: { propellant: tank },
      ship: { stats: { ...o.drive } },
      galaxy: o.galaxy ?? null,
      enterSystem,
    },
    warp: { phase: 'idle', engage },
    ui: { setJumpGate: vi.fn(), setOrigin: vi.fn(), setOpen: vi.fn() },
    toggle,
  });
  const jumpFn = (MapMode.prototype as unknown as { jump(id: string, name: string, ctx: EngineContext): Promise<void> })
    .jump;
  return {
    m,
    toggle,
    engage,
    enterSystem,
    tank,
    jump: (id, name) => jumpFn.call(m, id, name, nodeCtx()),
  };
}

const stub = (id: string, position: Vec3T): StarSystemStub =>
  ({ id, name: id.toUpperCase(), position, temperature: 5000, luminosity: 1 }) as unknown as StarSystemStub;

/**
 * Origin `o` at 0; `a` 20 ly, `b` 30, `c` 40, `d` 50. Nothing within 15 ly:
 * the three nearest (a, b, c) are in reach only because they are nearest.
 */
const ORIGIN = { id: 'o', name: 'Origo', position: [0, 0, 0] as Vec3T };
const CHART = [
  stub('o', [0, 0, 0]),
  stub('a', [20, 0, 0]),
  stub('b', [0, 30, 0]),
  stub('c', [0, 0, 40]),
  stub('d', [-50, 0, 0]),
];

const jumpLines = (): string[] => logs.map((l) => l.text).filter((t) => t.startsWith('JUMP'));

describe('MapMode.jump — no drive: refused first, the chart stays open', () => {
  it('Given no jump drive and one of the three nearest selected, When the jump is requested, Then NO JUMP DRIVE (warn) is the only line, the chart is not closed, the warp is not engaged and the tank is untouched', async () => {
    const r = rig({ drive: NONE, charted: CHART, origin: ORIGIN });
    const before = r.tank.massKg;
    await r.jump('c', 'C');
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(r.toggle).not.toHaveBeenCalled();
    expect(r.m['open']).toBe(true);
    expect(r.engage).not.toHaveBeenCalled();
    expect(r.tank.massKg).toBe(before);
    expect(r.enterSystem).not.toHaveBeenCalled();
  });

  it('Given no jump drive and the origin selected, When the jump is requested, Then NO JUMP DRIVE comes before the origin hint — the only line', async () => {
    const r = rig({ drive: NONE, charted: CHART, origin: ORIGIN });
    await r.jump('o', 'Origo');
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(r.toggle).not.toHaveBeenCalled();
  });

  it('Given no jump drive and a system the chart does not hold, When the jump is requested, Then NO JUMP DRIVE comes before NO CHART FIX — the only line', async () => {
    const r = rig({ drive: NONE, charted: CHART, origin: ORIGIN });
    await r.jump('nowhere', 'Nowhere');
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(r.toggle).not.toHaveBeenCalled();
  });
});

describe('MapMode.jump — a built drive: out of range is refused after the origin check', () => {
  it(`Given a built drive (${JUMP_DRIVE_RANGE_LY} ly) and a system 50 ly away that is not among the nearest, When the jump is requested, Then '${OUT_15}' (warn) is the only line, the chart stays open, nothing is paid`, async () => {
    const r = rig({ drive: BUILT, charted: CHART, origin: ORIGIN });
    const before = r.tank.massKg;
    await r.jump('d', 'D');
    expect(logs).toEqual([{ text: OUT_15, tone: 'warn' }]);
    expect(r.toggle).not.toHaveBeenCalled();
    expect(r.m['open']).toBe(true);
    expect(r.engage).not.toHaveBeenCalled();
    expect(r.tank.massKg).toBe(before);
  });

  it('Given a built drive and the origin selected, When the jump is requested, Then the origin hint is logged as today (the origin check comes first) — lock', async () => {
    const r = rig({ drive: BUILT, charted: CHART, origin: ORIGIN });
    await r.jump('o', 'Origo');
    expect(logs).toEqual([{ text: JUMP_NO_SELECTION_HINT, tone: 'normal' }]);
    expect(r.toggle).not.toHaveBeenCalled();
  });

  it('Given a built drive and a system the chart does not hold, When the jump is requested, Then NO CHART FIX as today — lock', async () => {
    const r = rig({ drive: BUILT, charted: CHART, origin: ORIGIN });
    await r.jump('nowhere', 'Nowhere');
    expect(logs).toEqual([{ text: 'NO CHART FIX ON NOWHERE', tone: 'warn' }]);
  });

  it('Given a built drive and a system 40 ly away that IS among the three nearest (origin not counted), When the jump is requested, Then it runs as today: the chart closes, JUMP AUTHORISED, the warp is engaged', async () => {
    const r = rig({ drive: BUILT, charted: CHART, origin: ORIGIN });
    await r.jump('c', 'C');
    expect(r.toggle).toHaveBeenCalledTimes(1);
    expect(r.engage).toHaveBeenCalledTimes(1);
    expect(jumpLines()[0]).toBe('JUMP AUTHORISED — C');
    expect(logs.map((l) => l.text)).not.toContain(OUT_15);
  });

  it('Given an inherited drive (140 ly), When the system 50 ly away is requested, Then it runs as today', async () => {
    const r = rig({ drive: INHERITED, charted: CHART, origin: ORIGIN });
    await r.jump('d', 'D');
    expect(r.toggle).toHaveBeenCalledTimes(1);
    expect(r.engage).toHaveBeenCalledTimes(1);
    expect(jumpLines()[0]).toBe('JUMP AUTHORISED — D');
  });
});

// -----------------------------------------------------------------------------
// The real chart around Fyss: Step 0 measured 7.7, 11.8, 14.7, 14.7, 17.0 ly
// to the five nearest systems. With a built drive (15 ly) the one at 17.0 is
// out of range; the nearest at 7.7 is a jump as today, to the end.

describe('MapMode.jump on the real chart around Fyss', () => {
  const galaxy = generateGalaxy(DEFAULT_UNIVERSE_SEED);
  const FYSS = { id: 'gx-1mwhji--377.-3.266.1', name: 'Fyss', position: [-5267.702264680527, -31.999891466926783, 3734.344962382689] as Vec3T };
  const charted = sampleSystemsNear(galaxy, [FYSS.position[0], FYSS.position[1], FYSS.position[2]], 140, 220);
  const d = (s: StarSystemStub): number =>
    Math.hypot(s.position[0] - FYSS.position[0], s.position[1] - FYSS.position[1], s.position[2] - FYSS.position[2]);
  const ranked = charted.filter((s) => s.id !== FYSS.id).sort((x, y) => d(x) - d(y));

  it('Given the chart around Fyss (lock on the Step 0 measurement), Then the fifth nearest is beyond 15 ly and the nearest within it', () => {
    expect(d(ranked[0]!)).toBeLessThan(JUMP_DRIVE_RANGE_LY);
    expect(d(ranked[4]!)).toBeGreaterThan(JUMP_DRIVE_RANGE_LY);
  });

  it(`Given a built drive, When the fifth-nearest system (≈17 ly) is requested, Then '${OUT_15}' and the chart stays open`, async () => {
    const r = rig({ drive: BUILT, charted, origin: FYSS, galaxy });
    await r.jump(ranked[4]!.id, ranked[4]!.name);
    expect(logs).toEqual([{ text: OUT_15, tone: 'warn' }]);
    expect(r.toggle).not.toHaveBeenCalled();
    expect(r.engage).not.toHaveBeenCalled();
  });

  it('Given a built drive, When the nearest system is requested, Then the jump runs to the end: paid, the warp engaged, the system entered', async () => {
    const r = rig({ drive: BUILT, charted, origin: FYSS, galaxy, engage: () => Promise.resolve() });
    const before = r.tank.massKg;
    await r.jump(ranked[0]!.id, ranked[0]!.name);
    expect(r.toggle).toHaveBeenCalledTimes(1);
    expect(r.engage).toHaveBeenCalledTimes(1);
    expect(r.tank.massKg).toBeLessThan(before);
    expect(r.enterSystem).toHaveBeenCalledTimes(1);
    expect((r.enterSystem.mock.calls[0]![0] as { id: string }).id).toBe(ranked[0]!.id);
  });

  it('Given no drive, When the nearest system is requested, Then NO JUMP DRIVE and nothing else happens', async () => {
    const r = rig({ drive: NONE, charted, origin: FYSS, galaxy, engage: () => Promise.resolve() });
    await r.jump(ranked[0]!.id, ranked[0]!.name);
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(r.enterSystem).not.toHaveBeenCalled();
  });
});

describe('MapMode hands the chart the gate (source)', () => {
  const src = readFileSync(fileURLToPath(new URL('./MapMode.ts', import.meta.url)), 'utf8');

  it('Given MapMode.ts, Then it calls ui.setJumpGate(…)', () => {
    expect(src).toMatch(/this\.ui\.setJumpGate\(/);
  });

  it("Given MapMode.ts, Then it imports from '@/game/jumpGate' (one gate, not a copy of its rule)", () => {
    expect(src).toMatch(/from\s+'(@\/game|\.)\/jumpGate'/);
  });
});
