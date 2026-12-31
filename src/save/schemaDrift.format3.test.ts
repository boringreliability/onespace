/**
 * v5 sub-plan 1, Task 5 (phase A) — the `build` journal source and the saved
 * builds cannot drift from the runtime types they mirror (R4).
 *
 * Runtime half only: real outputs of `applyBuildAction` (every BuildResult
 * reason and every success), the `build:action` event as the bus carries it,
 * and real `Printer.snapshot()` items (SavedBuild) are fed through the
 * schemas. The type-level half (BuildAction, BuildResult,
 * GameEvents['build:action'] and SavedBuild assignable to the schema's
 * z.input, as the DriftGuards in schemaDrift.test.ts) cannot be written
 * before the schema has a `build` source without breaking `tsc`; it belongs
 * in schemaDrift.test.ts in phase B (see the phase A report).
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { bus, type GameEvents } from '@/core/EventBus';
import { Printer } from '@/game/Printer';
import { applyBuildAction, applyCargoAction, Cargo, CARGO_CAPACITY_KG, type BuildAction } from '@/ship/cargo';
import { PRINT_IDS } from '@/ship/recipes';
import { ShipState } from '@/ship/ShipState';
import v2golden from './fixtures/v2-golden.json';
import { migrate } from './migrate';
import { ActionEntrySchema } from './schema';

beforeEach(() => {
  bus.clear();
});

let seq = 100;
function asEntry(source: string, payload: unknown) {
  seq += 1;
  return { seq, source, payload, wallMs: 1762891200000, orbitSeconds: 5412.25 };
}

function issuesOf(r: { success: boolean; error?: { issues: unknown[] } }): unknown[] {
  return r.success ? [] : (r.error?.issues ?? []);
}

function heard(): Array<GameEvents['build:action']> {
  const out: Array<GameEvents['build:action']> = [];
  bus.on('build:action', (e) => out.push(structuredClone(e)));
  return out;
}

const fill = (c: Cargo, resource: 'metal' | 'silicate' | 'rare', kg: number): void => {
  expect(applyCargoAction(c, null, { kind: 'mine', asteroidId: 'ast:gx-a:0:0', resource, kg }).ok).toBe(true);
};

describe('runtime drift — build:action, every BuildAction kind on its success path', () => {
  it('Given a hold with metal, silicate and rare, When every part is started and finished, a thing is finished and a part jettisoned, Then each announced event parses as a build ActionEntry', () => {
    const events = heard();
    const c = new Cargo(CARGO_CAPACITY_KG);
    fill(c, 'metal', 1_200);
    fill(c, 'silicate', 600);
    fill(c, 'rare', 200);
    const actions: BuildAction[] = [
      { kind: 'build-start', recipe: 'frame' },
      { kind: 'build-start', recipe: 'circuit' },
      { kind: 'build-start', recipe: 'coil' },
      { kind: 'build-finish', recipe: 'frame' },
      { kind: 'build-finish', recipe: 'circuit' },
      { kind: 'build-finish', recipe: 'coil' },
      { kind: 'build-finish', recipe: 'jump-drive' },
      { kind: 'jettison-part', part: 'frame', count: 1 },
    ];
    for (const a of actions) expect(applyBuildAction(c, a).ok, a.kind).toBe(true);
    expect(events).toHaveLength(actions.length);
    for (const e of events) {
      const r = ActionEntrySchema.safeParse(asEntry('build', e));
      expect(r.success, `${JSON.stringify(e)} → ${JSON.stringify(issuesOf(r))}`).toBe(true);
    }
  });

  it('Given a build entry made of a real event, When parsed, Then the payload comes back as the event (nothing added, nothing dropped)', () => {
    const events = heard();
    const c = new Cargo(CARGO_CAPACITY_KG);
    fill(c, 'metal', 400);
    applyBuildAction(c, { kind: 'build-start', recipe: 'frame' });
    const r = ActionEntrySchema.safeParse(asEntry('build', events[0]));
    expect(r.success, JSON.stringify(issuesOf(r))).toBe(true);
    if (!r.success) return;
    expect((r.data as { payload: unknown }).payload).toEqual(events[0]);
  });
});

describe('runtime drift — build:action, every BuildResult reason', () => {
  it('Given each refusal path (unknown, insufficient, hold-full, empty, invalid), Then every reason is reached and each result fits the schema beside a known-good action', () => {
    const events = heard();
    const empty = new Cargo(CARGO_CAPACITY_KG);
    applyBuildAction(empty, { kind: 'build-start', recipe: 'weld' } as unknown as BuildAction);
    applyBuildAction(empty, { kind: 'build-start', recipe: 'frame' });
    applyBuildAction(empty, { kind: 'jettison-part', part: 'frame', count: 1 });
    applyBuildAction(empty, { kind: 'jettison-part', part: 'frame', count: 0 });
    const full = new Cargo(CARGO_CAPACITY_KG);
    fill(full, 'metal', CARGO_CAPACITY_KG);
    applyBuildAction(full, { kind: 'build-finish', recipe: 'frame' });

    const reasons = new Set(events.map((e) => e.result.reason));
    for (const want of ['unknown', 'insufficient', 'hold-full', 'empty', 'invalid']) expect(reasons.has(want as never), want).toBe(true);
    for (const e of events) {
      expect(e.result.ok).toBe(false);
      const payload = { action: { kind: 'build-start', recipe: 'frame' }, result: e.result };
      const r = ActionEntrySchema.safeParse(asEntry('build', payload));
      expect(r.success, `${JSON.stringify(e.result)} → ${JSON.stringify(issuesOf(r))}`).toBe(true);
    }
  });
});

describe('runtime drift — SavedBuild, as Printer.snapshot() writes it', () => {
  it('Given a real 2-printer Printer with a FRAME 40 s in and a CIRCUIT just started, When its snapshot is the ship.builds of a format 6 save, Then migrate accepts it unchanged', () => {
    const cargo = new Cargo(CARGO_CAPACITY_KG);
    fill(cargo, 'metal', 400);
    fill(cargo, 'silicate', 300);
    fill(cargo, 'rare', 20);
    const ship = new ShipState();
    ship.restore({ installed: { printer: 1 }, inheritedDrive: true });
    let play = 100;
    const printer = new Printer({
      universe: {
        get playSeconds() {
          return play;
        },
        cargo,
        ship,
      },
    });
    expect(printer.start('frame')).toBeNull();
    play += 40;
    expect(printer.start('circuit')).toBeNull();
    const builds = printer.snapshot();
    expect(builds).toEqual([
      { recipe: 'frame', remainingS: 20 },
      { recipe: 'circuit', remainingS: 90 },
    ]);

    const s = structuredClone(v2golden) as unknown as Record<string, unknown> & { savedAt: object; ship: object; world: object };
    s.format = 6;
    s.savedAt = { ...s.savedAt, playSeconds: play };
    s.ship = {
      ...s.ship,
      installed: { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 1, 'jump-drive': 0 },
      inheritedDrive: true,
      parts: { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 },
      knownRecipes: [...PRINT_IDS],
      builds: structuredClone(builds),
    };
    s.world = { ...s.world, sites: [], drones: [] };
    s.player = { ...(s.player as object), known: { systems: [], scanned: [], landed: [] } };
    const r = migrate(s);
    expect(r.ok, r.ok ? '' : `${r.reason}: ${r.issues.join('; ')}`).toBe(true);
    if (!r.ok) return;
    expect((r.save.ship as unknown as { builds: unknown }).builds).toEqual(builds);
  });
});
