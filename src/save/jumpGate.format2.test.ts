/**
 * v5 sub-plan 1, Task 6 (phase A) — Review Focus 1, the jump: a v4 save
 * (format 2) lifted to format 3 jumps as before; a new game does not.
 *
 *  - A new Universe: `ship.stats.hasJumpDrive` is false, range 0 (lock).
 *  - `v2-golden.json` through `migrate` and `applySave`: the inherited drive,
 *    `hasJumpDrive` true and 140 ly (lock on Task 5), and a jump of ~100 ly
 *    passes the gate — through `jumpGate` itself and through `MapMode.jump`
 *    on that same real Universe, paid at today's price (0.3 · 20 000 kg).
 *  - A format 3 save without the inherited drive: the same jump is refused
 *    with NO JUMP DRIVE, the chart open, the tank untouched.
 *
 * Rig as capture.format3.test.ts: a REAL Universe after init with its
 * renderer-bound steps stubbed. MapMode's jump runs on a prototype-made
 * object (see src/game/MapMode.jumpGate.test.ts). jumpGate.ts is reached
 * through a dynamic import.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import type { EngineContext } from '@/core/Engine';
import { Emergency } from '@/game/Emergency';
import { ShipLog } from '@/game/Log';
import { MapMode } from '@/game/MapMode';
import { Universe } from '@/game/Universe';
import { nodeCtx } from '@/game/testing/beltFixture';
import { WorldState } from '@/game/worldState';
import { sampleSystemsNear, type StarSystemStub } from '@/gen/galaxy';
import { INHERITED_JUMP_RANGE_LY } from '@/ship/shipStats';
import { PRICE_REFERENCE_KG } from '@/ship/propellant';
import { ActionJournal } from './actionJournal';
import { applySave, type SaveWorld } from './capture';
import v2golden from './fixtures/v2-golden.json';
import type { Save } from './schema';
import { asCurrent } from './testing/currentSave';

type Vec3T = readonly [number, number, number];
type JumpGate = { ok: true } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string };
interface GateModule {
  jumpGate?: (i: { hasJumpDrive: boolean; rangeLy: number; distanceLy: number; systemId: string | null; nearest: readonly string[] }) => JumpGate;
  nearestSystemIds?: (charted: ReadonlyArray<{ id: string; position: Vec3T }>, origin: Vec3T, originId: string | null, n?: number) => string[];
}

let gateMod: GateModule = {};
beforeAll(async () => {
  const path = '../game/jumpGate';
  gateMod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as GateModule;
});
function need<K extends keyof GateModule>(k: K): NonNullable<GateModule[K]> {
  const v = gateMod[k];
  if (v === undefined) throw new Error(`src/game/jumpGate.ts does not export ${String(k)} yet`);
  return v as NonNullable<GateModule[K]>;
}

const RENDER_STEPS = ['streamRenderers', 'updateBodies', 'updateStar', 'publishMotionReference', 'refreshAtmosphere'];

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

const logs: Array<{ text: string; tone: string }> = [];
const offs: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  logs.length = 0;
  offs.push(bus.on('log', (e) => logs.push({ text: e.text, tone: e.tone ?? 'normal' })));
});
afterEach(() => {
  for (const off of offs.splice(0)) off();
  bus.clear();
  vi.unstubAllGlobals();
});

interface Live {
  u: Universe;
  ctx: EngineContext;
  w: SaveWorld;
}

function live(): Live {
  const ctx = nodeCtx();
  const shipLog = new ShipLog();
  shipLog.init();
  const u = new Universe();
  const journal = new ActionJournal({ wallMs: () => Date.now(), orbitSeconds: () => u.orbitSeconds });
  const worldState = new WorldState({ orbitSeconds: () => u.orbitSeconds, wallMs: () => Date.now() });
  u.init(ctx);
  const raw = u as unknown as Record<string, unknown>;
  for (const k of RENDER_STEPS) raw[k] = () => undefined;
  const emergency = new Emergency({ universe: u, recovery: { active: false }, warp: { phase: 'idle' }, log: shipLog });
  offs.push(() => {
    shipLog.dispose();
    journal.dispose();
  });
  return { u, ctx, w: { universe: u, worldState, shipLog, emergency, journal } };
}

/**
 * The system nearest to 100 ly from where the ship is. MapMode charts the 220
 * nearest (out to ~57 ly around Fyss), so the chart handed to the gate and to
 * MapMode here is the same 140 ly sample with room for more systems.
 */
function about100Ly(u: Universe): { stub: StarSystemStub; distanceLy: number; charted: StarSystemStub[] } {
  const p = u.system.position;
  const charted = sampleSystemsNear(u.galaxy, p, 140, 4000);
  const d = (s: StarSystemStub): number => Math.hypot(s.position[0] - p[0], s.position[1] - p[1], s.position[2] - p[2]);
  const stub = [...charted].sort((a, b) => Math.abs(d(a) - 100) - Math.abs(d(b) - 100))[0]!;
  return { stub, distanceLy: d(stub), charted };
}

/** MapMode.jump on the real Universe, the warp engaging at once. */
async function mapJump(l: Live, charted: StarSystemStub[], stub: StarSystemStub): Promise<{ toggled: number; engaged: number }> {
  let toggled = 0;
  let engaged = 0;
  const m = Object.create(MapMode.prototype) as Record<string, unknown>;
  Object.assign(m, {
    open: true,
    charted,
    universe: l.u,
    warp: {
      phase: 'idle',
      engage: () => {
        engaged++;
        return Promise.resolve();
      },
    },
    ui: { setJumpGate: () => undefined, setOrigin: () => undefined, setOpen: () => undefined },
    toggle: () => {
      toggled++;
      m['open'] = !m['open'];
    },
  });
  const jump = (MapMode.prototype as unknown as { jump(id: string, name: string, ctx: EngineContext): Promise<void> }).jump;
  await jump.call(m, stub.id, stub.name, l.ctx);
  return { toggled, engaged };
}

describe('a new game has no jump drive', () => {
  it('Given a new Universe, Then ship.stats.hasJumpDrive is false and jumpRangeLy is 0 — lock', () => {
    const u = new Universe();
    expect(u.ship.stats.hasJumpDrive).toBe(false);
    expect(u.ship.stats.jumpRangeLy).toBe(0);
    expect(u.ship.inheritedDrive).toBe(false);
  });
});

describe('Review Focus 1 — a v4 save (format 2) jumps as before', () => {
  it('Given v2-golden.json through migrate and applySave, Then the ship has the inherited drive: hasJumpDrive true, 140 ly — lock (Task 5)', () => {
    const l = live();
    expect(applySave(l.w, asCurrent(v2golden))).toBe(true);
    expect(l.u.ship.inheritedDrive).toBe(true);
    expect(l.u.ship.stats.hasJumpDrive).toBe(true);
    expect(l.u.ship.stats.jumpRangeLy).toBe(INHERITED_JUMP_RANGE_LY);
  });

  it('Given v2-golden.json loaded, When a system about 100 ly away is asked at the gate, Then it is ok', () => {
    const l = live();
    applySave(l.w, asCurrent(v2golden));
    const { stub, distanceLy, charted } = about100Ly(l.u);
    expect(distanceLy).toBeGreaterThan(90);
    expect(distanceLy).toBeLessThan(110);
    const nearest = need('nearestSystemIds')(charted, l.u.system.position, l.u.system.id);
    expect(nearest).not.toContain(stub.id);
    const s = l.u.ship.stats;
    expect(need('jumpGate')({ hasJumpDrive: s.hasJumpDrive, rangeLy: s.jumpRangeLy, distanceLy, systemId: stub.id, nearest })).toEqual({
      ok: true,
    });
  });

  it("Given v2-golden.json loaded, When MapMode.jump takes it ~100 ly, Then it jumps as in v4: the chart closes, JUMP AUTHORISED, 0.3 · 20 000 kg paid, the system entered", async () => {
    const l = live();
    applySave(l.w, asCurrent(v2golden));
    const { stub, charted } = about100Ly(l.u);
    const before = l.u.flight.propellant!.massKg;
    const r = await mapJump(l, charted, stub);
    expect(logs.map((x) => x.text)).not.toContain('NO JUMP DRIVE — PRINT ONE: I');
    expect(logs.some((x) => x.text.startsWith('OUT OF RANGE'))).toBe(false);
    expect(logs.map((x) => x.text)).toContain(`JUMP AUTHORISED — ${stub.name}`);
    expect(r).toEqual({ toggled: 1, engaged: 1 });
    expect(l.u.flight.propellant!.massKg).toBeCloseTo(before - 0.3 * PRICE_REFERENCE_KG, 6);
    expect(l.u.system.id).toBe(stub.id);
  });
});

describe('a format 3 save without the inherited drive does not jump', () => {
  it('Given the golden save as format 3 with inheritedDrive false and nothing built, When MapMode.jump takes it ~100 ly, Then NO JUMP DRIVE (warn) only, the chart open, the tank untouched, the system unchanged', async () => {
    const l = live();
    const s = asCurrent(v2golden) as Save & { ship: { inheritedDrive: boolean } };
    s.ship.inheritedDrive = false;
    expect(applySave(l.w, s)).toBe(true);
    expect(l.u.ship.stats.hasJumpDrive).toBe(false);
    const { stub, charted } = about100Ly(l.u);
    const here = l.u.system.id;
    const before = l.u.flight.propellant!.massKg;
    logs.length = 0;
    const r = await mapJump(l, charted, stub);
    expect(logs).toEqual([{ text: 'NO JUMP DRIVE — PRINT ONE: I', tone: 'warn' }]);
    expect(r).toEqual({ toggled: 0, engaged: 0 });
    expect(l.u.flight.propellant!.massKg).toBe(before);
    expect(l.u.system.id).toBe(here);
  });
});
