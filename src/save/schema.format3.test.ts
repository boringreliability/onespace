/**
 * v5 sub-plan 1, Task 5 (phase A) — save format 3: the schema.
 *
 * Format 3 = format 2 plus `savedAt.playSeconds` (≥ 0) and, in `ship`:
 * `installed` (strict, the five thing ids, integers ≥ 0), `inheritedDrive`
 * (boolean), `parts` (strict, the three part ids, integers ≥ 0),
 * `knownRecipes` (print ids, no duplicates) and `builds` ({ recipe: print id,
 * remainingS ≥ 0 }). A new journal source `build` mirrors BuildAction /
 * BuildResult (src/ship/cargo.ts). A checkpoint may carry an OPTIONAL
 * `build: { partsNet, installedNet, buildingNet, spentKg }` (signed integers
 * per part / thing / print id; spentKg ≥ 0 per resource).
 *
 * `SaveV3Schema` does not exist yet: it is reached through the schema module
 * at run time and a missing export fails with a message that says so.
 * Everything is also checked through `migrate`, the one door a save comes in
 * by. Tests marked (lock) pass today and must keep passing.
 */

import { describe, expect, it } from 'vitest';

import v2golden from './fixtures/v2-golden.json';
import v2long from './fixtures/v2-long-checkpoint.json';
import { migrate } from './migrate';
import * as schemaModule from './schema';
import { PRINT_IDS } from '@/ship/recipes';
import { PRINT_IDS_V3 } from './schema';
import { knownInFixture } from './testing/currentSave';

type Entry = { seq: number; source: string; payload: Record<string, unknown>; wallMs: number; orbitSeconds: number };
interface Save3 {
  format: number;
  saveId: string;
  revision: number;
  savedAt: Record<string, unknown>;
  ship: Record<string, unknown> & {
    installed: Record<string, unknown>;
    parts: Record<string, unknown>;
    knownRecipes: unknown;
    builds: Array<Record<string, unknown>>;
    inheritedDrive: unknown;
  };
  actions: Entry[];
  [k: string]: unknown;
}

interface Parser {
  safeParse(x: unknown): { success: boolean; error?: { issues: unknown[] } };
}

function v3Schema(): Parser {
  const s = (schemaModule as unknown as Record<string, unknown>).SaveV3Schema;
  if (!s) throw new Error('src/save/schema.ts does not export SaveV3Schema yet');
  return s as Parser;
}

const ZERO_THINGS = { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 };
const ZERO_PARTS = { frame: 0, circuit: 0, coil: 0 };
const ZERO_PRINTS = Object.fromEntries(PRINT_IDS_V3.map((id) => [id, 0]));
const ZERO_RES = { ice: 0, metal: 0, silicate: 0, rare: 0 };

/** A format 2 fixture written as format 3 with the lift's defaults. */
function asV3(src: unknown): Save3 {
  const s = structuredClone(src) as Save3;
  s.format = 3;
  s.savedAt = { ...s.savedAt, playSeconds: 0 };
  s.ship = {
    ...s.ship,
    installed: { ...ZERO_THINGS },
    inheritedDrive: true,
    parts: { ...ZERO_PARTS },
    knownRecipes: [...PRINT_IDS_V3],
    builds: [],
  };
  return s;
}

const BUILD_START: Entry = {
  seq: 16,
  source: 'build',
  payload: { action: { kind: 'build-start', recipe: 'frame' }, result: { ok: true, partsOut: 0, kgOut: 0 } },
  wallMs: 1762894750000,
  orbitSeconds: 8990,
};

/** The brief's valid save: 1 FRAME in the hold, 1 CARGO BAY installed, one build running, a `build` entry. */
function valid(): Save3 {
  const s = asV3(v2golden);
  s.savedAt.playSeconds = 1234.5;
  s.ship.parts.frame = 1;
  s.ship.installed['cargo-bay'] = 1;
  s.ship.builds = [{ recipe: 'frame', remainingS: 30.25 }];
  s.actions = [...s.actions, structuredClone(BUILD_START)];
  return s;
}

/** The long fixture as format 3, its leading checkpoint carrying a `build` field. */
function withCheckpointBuild(): Save3 {
  const s = asV3(v2long);
  s.actions[0]!.payload.build = {
    partsNet: { frame: -1, circuit: 0, coil: 2 },
    installedNet: { ...ZERO_THINGS, 'cargo-bay': 1 },
    buildingNet: { ...ZERO_PRINTS, frame: 1 },
    spentKg: { ...ZERO_RES, metal: 2_800, rare: 80 },
  };
  return s;
}

function expectAccepted(s: unknown): void {
  const r = migrate(structuredClone(s));
  expect(r.ok, r.ok ? '' : `${r.reason}: ${r.issues.join('; ')}`).toBe(true);
  if (!r.ok) return;
  expect(r.migratedFrom).toBe(3);
  const p = v3Schema().safeParse(structuredClone(s));
  expect(p.success, JSON.stringify(p.error?.issues ?? [])).toBe(true);
}

function expectInvalid(s: unknown): void {
  const r = migrate(structuredClone(s));
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.reason, r.issues.join('; ')).toBe('invalid');
  expect(v3Schema().safeParse(structuredClone(s)).success).toBe(false);
}

describe('save format 3 — frozen, read by migrate and lifted to format 6', () => {
  it('Given the schema module, Then CURRENT_FORMAT is 5 and SaveV3Schema is exported beside SaveV1Schema and SaveV2Schema', () => {
    expect(schemaModule.CURRENT_FORMAT).toBe(6);
    expect(v3Schema()).toBeDefined();
    expect(schemaModule.SaveV1Schema).toBeDefined();
    expect(schemaModule.SaveV2Schema).toBeDefined();
  });

  it('Given a format 3 save with 1 FRAME, 1 CARGO BAY installed, a build running and a build entry, When migrated, Then it is accepted (migratedFrom 3) and lifted: format 6, no CORE, no sites, what its log remembers, nothing else changed', () => {
    const s = valid();
    expectAccepted(s);
    const r = migrate(structuredClone(s));
    expect(r.ok && r.save).toEqual({
      ...s,
      format: 6,
      player: { ...(s as unknown as { player: object }).player, known: knownInFixture() },
      ship: { ...s.ship, parts: { ...s.ship.parts, core: 0, drone: 0 }, knownRecipes: PRINT_IDS.filter((id) => id !== 'core') },
      world: { ...(s.world as object), sites: [], drones: [] },
    });
  });

  it('Given the same save with a build-finish and a jettison-part entry and a 2-printer ship running two builds, Then it is accepted', () => {
    const s = valid();
    s.ship.installed.printer = 1;
    s.ship.parts.frame = 0;
    s.ship.builds = [
      { recipe: 'frame', remainingS: 60 },
      { recipe: 'cargo-bay', remainingS: 0 },
    ];
    s.actions.push(
      { ...structuredClone(BUILD_START), seq: 17, payload: { action: { kind: 'build-finish', recipe: 'frame' }, result: { ok: true, partsOut: 0, kgOut: 0 } } },
      { ...structuredClone(BUILD_START), seq: 18, payload: { action: { kind: 'jettison-part', part: 'frame', count: 1 }, result: { ok: true, partsOut: 1, kgOut: 400 } } },
    );
    expectAccepted(s);
  });

  it('Given a format 3 save without an inherited drive and with one jump drive built, Then it is accepted', () => {
    const s = valid();
    s.ship.inheritedDrive = false;
    s.ship.installed['jump-drive'] = 1;
    expectAccepted(s);
  });

  it('Given a format 3 save that knows only some recipes, in any order, Then it is accepted (knownRecipes is a set of print ids, not the table)', () => {
    const s = valid();
    s.ship.knownRecipes = ['coil', 'frame'];
    expectAccepted(s);
    s.ship.knownRecipes = [];
    expectAccepted(s);
  });

  it('Given the long save as format 3 whose leading checkpoint carries a build field (signed nets, a negative partsNet included), Then it is accepted; and the same checkpoint without the field too', () => {
    expectAccepted(withCheckpointBuild());
    expectAccepted(asV3(v2long));
  });
});

describe('save format 3 — the new fields never come in by way of format 2 (R4)', () => {
  it('Given a format 2 save holding a build entry, When migrated, Then invalid (lock: format 2 has no build source)', () => {
    const s = structuredClone(v2golden) as unknown as Save3;
    s.actions = [...s.actions, structuredClone(BUILD_START)];
    const r = migrate(s);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('invalid');
  });

  // The brief says `invalid`; R4 (schema.ts, migrate.test.ts "format 2 save with only an extra key")
  // says a known format failing ONLY on unknown keys is `newer-build`. Both refuse the save; which
  // reason is left to the owner (see the phase A report). Lock: refused today, must stay refused.
  for (const field of ['installed', 'inheritedDrive', 'parts', 'knownRecipes', 'builds', 'playSeconds'] as const) {
    it(`Given a format 2 save carrying the format 3 field ${field}, When migrated, Then it is refused — never lifted into a format 3 save (lock)`, () => {
      const s3 = valid();
      const s = structuredClone(v2golden) as unknown as Save3;
      if (field === 'playSeconds') s.savedAt.playSeconds = s3.savedAt.playSeconds;
      else (s.ship as Record<string, unknown>)[field] = s3.ship[field];
      const r = migrate(s);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(['invalid', 'newer-build']).toContain(r.reason);
    });
  }
});

type Mutation = [string, (s: Save3) => void];

const SHIP_MUTATIONS: Mutation[] = [
  ['installed with an unknown key', (s) => (s.ship.installed['warp-core'] = 0)],
  ['installed missing a thing id', (s) => delete s.ship.installed.printer],
  ['installed with a negative count', (s) => (s.ship.installed['beam-emitter'] = -1)],
  ['installed with a count of 1.5', (s) => (s.ship.installed['cargo-bay'] = 1.5)],
  ['installed with a string count', (s) => (s.ship.installed['cargo-bay'] = '1')],
  ['installed with "__proto__" as a key', (s) => {
    s.ship.installed = JSON.parse('{"cargo-bay":1,"tank-section":0,"beam-emitter":0,"printer":0,"jump-drive":0,"__proto__":{"x":1}}');
  }],
  ['parts with an unknown key', (s) => (s.ship.parts.gear = 1)],
  ['parts missing a part id', (s) => delete s.ship.parts.coil],
  ['parts with a negative count', (s) => (s.ship.parts.frame = -1)],
  ['parts with a count of 1.5', (s) => (s.ship.parts.frame = 1.5)],
  ['inheritedDrive as a string', (s) => (s.ship.inheritedDrive = 'yes')],
  ['inheritedDrive as 1', (s) => (s.ship.inheritedDrive = 1)],
  ['inheritedDrive missing', (s) => delete s.ship.inheritedDrive],
  ['knownRecipes with a hand recipe (refine)', (s) => (s.ship.knownRecipes = ['frame', 'refine'])],
  ['knownRecipes with an unknown id', (s) => (s.ship.knownRecipes = ['frame', 'weld'])],
  ['knownRecipes with a duplicate', (s) => (s.ship.knownRecipes = ['frame', 'coil', 'frame'])],
  ['knownRecipes not an array', (s) => (s.ship.knownRecipes = 'frame')],
  ['a build of an unknown recipe', (s) => (s.ship.builds = [{ recipe: 'weld', remainingS: 10 }])],
  ['a build of a hand recipe (repair)', (s) => (s.ship.builds = [{ recipe: 'repair', remainingS: 5 }])],
  ['a build with a negative remainingS', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: -1 }])],
  ['a build without remainingS', (s) => (s.ship.builds = [{ recipe: 'frame' }])],
  ['a build with an unknown key', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: 10, slot: 0 }])],
  ['builds missing', (s) => delete (s.ship as Record<string, unknown>).builds],
  ['savedAt.playSeconds negative', (s) => (s.savedAt.playSeconds = -1)],
  ['savedAt.playSeconds missing', (s) => delete s.savedAt.playSeconds],
  ['savedAt.playSeconds a string', (s) => (s.savedAt.playSeconds = '5')],
];

/** The build entry at the end of `valid()`. */
const lastPayload = (s: Save3): Record<string, unknown> & { action: Record<string, unknown>; result: Record<string, unknown> } =>
  s.actions[s.actions.length - 1]!.payload as Record<string, unknown> & { action: Record<string, unknown>; result: Record<string, unknown> };

const ENTRY_MUTATIONS: Mutation[] = [
  ['a build action of an unknown kind', (s) => (lastPayload(s).action = { kind: 'weld', recipe: 'frame' })],
  ['a build-start of an unknown recipe', (s) => (lastPayload(s).action = { kind: 'build-start', recipe: 'weld' })],
  ['a build-start of a hand recipe', (s) => (lastPayload(s).action = { kind: 'build-start', recipe: 'refine' })],
  ['a build action with an unknown key', (s) => (lastPayload(s).action = { kind: 'build-start', recipe: 'frame', slot: 1 })],
  ['a jettison-part of an unknown part', (s) => (lastPayload(s).action = { kind: 'jettison-part', part: 'gear', count: 1 })],
  ['a jettison-part with count 1.5', (s) => (lastPayload(s).action = { kind: 'jettison-part', part: 'frame', count: 1.5 })],
  ['a jettison-part with a negative count', (s) => (lastPayload(s).action = { kind: 'jettison-part', part: 'frame', count: -1 })],
  ['a build result with a negative partsOut', (s) => (lastPayload(s).result = { ok: true, partsOut: -1, kgOut: 0 })],
  ['a build result with partsOut 1.5', (s) => (lastPayload(s).result = { ok: true, partsOut: 1.5, kgOut: 0 })],
  ['a build result with a negative kgOut', (s) => (lastPayload(s).result = { ok: true, partsOut: 0, kgOut: -400 })],
  ['a build result with an unknown reason', (s) => (lastPayload(s).result = { ok: false, partsOut: 0, kgOut: 0, reason: 'jammed' })],
  ['a build result with an unknown key', (s) => (lastPayload(s).result = { ok: true, partsOut: 0, kgOut: 0, fuelKg: 0 })],
  ['a build payload with an unknown key', (s) => (lastPayload(s).note = 'x')],
];

type CheckpointBuild = Record<string, Record<string, unknown>>;
const cpBuild = (s: Save3): CheckpointBuild => s.actions[0]!.payload.build as CheckpointBuild;

const CHECKPOINT_MUTATIONS: Mutation[] = [
  ['partsNet with an unknown key', (s) => (cpBuild(s).partsNet!.gear = 1)],
  ['partsNet with 1.5', (s) => (cpBuild(s).partsNet!.frame = 1.5)],
  ['partsNet missing a part id', (s) => delete cpBuild(s).partsNet!.coil],
  ['installedNet with an unknown key', (s) => (cpBuild(s).installedNet!['warp-core'] = 1)],
  ['installedNet with 1.5', (s) => (cpBuild(s).installedNet!['cargo-bay'] = 1.5)],
  ['buildingNet with an unknown key', (s) => (cpBuild(s).buildingNet!.repair = 1)],
  ['buildingNet with 1.5', (s) => (cpBuild(s).buildingNet!.frame = 1.5)],
  ['spentKg negative', (s) => (cpBuild(s).spentKg!.metal = -1)],
  ['spentKg with an unknown key', (s) => (cpBuild(s).spentKg!.gold = 1)],
  ['the build field with an unknown key', (s) => (cpBuild(s).extra = {})],
];

describe('save format 3 — every new field is a whitelist (unknown key, negative, 1.5: invalid)', () => {
  for (const [name, mutate] of SHIP_MUTATIONS) {
    it(`Given a valid format 3 save with ${name}, When migrated, Then invalid`, () => {
      const s = valid();
      mutate(s);
      expectInvalid(s);
    });
  }

  for (const [name, mutate] of ENTRY_MUTATIONS) {
    it(`Given a valid format 3 save whose build entry has ${name}, When migrated, Then invalid`, () => {
      const s = valid();
      mutate(s);
      expectInvalid(s);
    });
  }

  for (const [name, mutate] of CHECKPOINT_MUTATIONS) {
    it(`Given a format 3 save whose checkpoint build field has ${name}, When migrated, Then invalid`, () => {
      const s = withCheckpointBuild();
      mutate(s);
      expectInvalid(s);
    });
  }

  it('Given a format 3 save with remainingS 1.5 and playSeconds 1234.5 (seconds, not counts), Then it is accepted', () => {
    const s = valid();
    s.ship.builds = [{ recipe: 'frame', remainingS: 1.5 }];
    expectAccepted(s);
  });
});
