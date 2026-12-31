/**
 * v5 sub-plan 1, Task 5 (phase A) — format 1 and 2 are lifted to format 3
 * (Review Focus 1: a v4 save with a half-full hold and a damaged tank goes on
 * exactly as before).
 *
 * `UPGRADES[2]` sets `format: 3`, `savedAt.playSeconds: 0`, every thing
 * installed 0, `inheritedDrive: true`, every part 0, `knownRecipes` = the
 * eight printable recipes in table order, `builds: []` — and changes nothing
 * else. It is a pure function of the old save (D54e): no wall clock, nothing
 * random. Every format 1 and format 2 save in src/save/fixtures/ is lifted.
 *
 * The two format 2 fixtures are new (this task): `v2-golden.json` (a half-full
 * hold, capacity loss > 0, a `jettison` entry, beam on metal) and
 * `v2-long-checkpoint.json` (a long log led by a checkpoint). The first
 * describe locks them as valid format 2 saves (passes today, must keep
 * passing); everything after it fails until format 3 exists.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { migrate } from './migrate';
import { PRINT_IDS_V3, SaveV1Schema, SaveV2Schema } from './schema';
import { asCurrent, knownInFixture } from './testing/currentSave';

type Loose = Record<string, unknown> & {
  format: number;
  revision: number;
  savedAt: Record<string, unknown>;
  ship: Record<string, unknown> & {
    propellant: { massKg: number; capacityLossFrac: number };
    cargo: Record<string, number>;
  };
  actions: Array<{ seq: number; source: string; payload: Record<string, unknown> }>;
  world: unknown;
  log: unknown;
  player: unknown;
};

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** Every fixture file that is a save claiming format 1 or 2 (the legacy logbook has no `format`). */
function oldFixtures(): Array<{ name: string; raw: Loose }> {
  return readdirSync(FIXTURE_DIR)
    .filter((n) => n.endsWith('.json'))
    .map((n) => ({ name: n, raw: JSON.parse(readFileSync(join(FIXTURE_DIR, n), 'utf8')) as Loose }))
    .filter((f) => f.raw.format === 1 || f.raw.format === 2);
}

const fixture = (name: string): Loose => oldFixtures().find((f) => f.name === name)!.raw;

/** The input as its own format's schema reads it: what the lift must keep (format 1 with beam 'ice'). */
function ownParse(raw: Loose): Loose {
  if (raw.format === 1) {
    const v1 = SaveV1Schema.parse(structuredClone(raw)) as unknown as Loose;
    return { ...v1, format: 2, ship: { ...v1.ship, beamResource: 'ice' } };
  }
  return SaveV2Schema.parse(structuredClone(raw)) as unknown as Loose;
}

const NEW_SHIP_KEYS = ['installed', 'inheritedDrive', 'parts', 'knownRecipes', 'builds'] as const;

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

function lifted(raw: unknown): Loose {
  const r = migrate(structuredClone(raw));
  if (!r.ok) throw new Error(`migrate refused: ${r.reason} ${r.issues.join('; ')}`);
  return r.save as unknown as Loose;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the format 2 fixtures (lock: valid format 2 saves today, the precondition of the lift tests)', () => {
  it('Given the fixtures folder, Then it holds v2-golden.json and v2-long-checkpoint.json, both claiming format 2 and valid as SaveV2Schema', () => {
    const names = oldFixtures().map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['v1-golden.json', 'v1-long-checkpoint.json', 'v2-golden.json', 'v2-long-checkpoint.json']));
    for (const n of ['v2-golden.json', 'v2-long-checkpoint.json']) {
      const raw = fixture(n);
      expect(raw.format, n).toBe(2);
      const p = SaveV2Schema.safeParse(structuredClone(raw));
      expect(p.success, `${n}: ${JSON.stringify(p.error?.issues ?? [])}`).toBe(true);
    }
  });

  it('Given v2-golden.json, Then its hold is half full (between 40 % and 60 % of 8 000 kg), its capacity loss is above 0, it holds a jettison entry and its beam is on metal', () => {
    const g = fixture('v2-golden.json');
    const total = Object.values(g.ship.cargo).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(3_200);
    expect(total).toBeLessThanOrEqual(4_800);
    expect(g.ship.propellant.capacityLossFrac).toBeGreaterThan(0);
    expect(g.actions.some((e) => e.source === 'cargo' && (e.payload.action as { kind: string }).kind === 'jettison')).toBe(true);
    expect(g.ship.beamResource).toBe('metal');
  });

  it('Given v2-long-checkpoint.json, Then its log is long (≥ 200 entries) and led by a checkpoint', () => {
    const l = fixture('v2-long-checkpoint.json');
    expect(l.actions.length).toBeGreaterThanOrEqual(200);
    expect(l.actions[0]!.source).toBe('checkpoint');
  });

  it('Given asCurrent (src/save/testing/currentSave.ts), When it is given the v2 golden save, Then it returns what migrate returns, and it throws on a save migrate refuses', () => {
    const g = fixture('v2-golden.json');
    const m = migrate(structuredClone(g));
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(asCurrent(g)).toEqual(m.save);
    expect(() => asCurrent({ format: 2, ship: 'gone' })).toThrow();
    expect(() => asCurrent({ ...g, format: 99 })).toThrow();
  });
});

describe('migrate — formats 1 and 2 are lifted to format 6 (Review Focus 1)', () => {
  it('Given the fixtures, Then there is at least one format 1 and one format 2 save to lift (precondition)', () => {
    const formats = oldFixtures().map((f) => f.raw.format);
    expect(formats).toContain(1);
    expect(formats).toContain(2);
  });

  for (const f of oldFixtures()) {
    describe(f.name, () => {
      it(`Given ${f.name} (format ${f.raw.format}), When migrated, Then it is format 6, migratedFrom ${f.raw.format}, with the defaults: playSeconds 0, nothing installed, an inherited drive, no parts, the eight recipes in table order (never CORE), no builds, no sites`, () => {
        const r = migrate(structuredClone(f.raw));
        expect(r.ok, r.ok ? '' : r.issues.join('; ')).toBe(true);
        if (!r.ok) return;
        expect(r.migratedFrom).toBe(f.raw.format);
        const out = r.save as unknown as Loose;
        expect(out.format).toBe(6);
        expect(out.savedAt.playSeconds).toBe(0);
        expect(out.ship.installed).toEqual({ 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 });
        expect(out.ship.inheritedDrive).toBe(true);
        expect(out.ship.parts).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
        expect(out.ship.knownRecipes).toEqual(['frame', 'circuit', 'coil', 'drone', 'cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive']);
        expect(out.ship.builds).toEqual([]);
        expect((out.world as { sites: unknown }).sites).toEqual([]);
      });

      it(`Given ${f.name}, When lifted to format 6, Then nothing else changed: hold, tank, capacity loss, emergency count, beam, player, world, log and actions are as its own format read them`, () => {
        const before = ownParse(f.raw);
        const out = structuredClone(lifted(f.raw));
        // Format 4's one new world field, checked above; the rest of the world is as it was.
        delete (out.world as Record<string, unknown>).sites;
        // Format 6's.
        expect((out.world as Record<string, unknown>).drones).toEqual([]);
        delete (out.world as Record<string, unknown>).drones;
        // Format 5's one new field: what the logbook remembers.
        expect((out.player as Record<string, unknown>).known).toEqual(knownInFixture());
        delete (out.player as Record<string, unknown>).known;
        expect(out.format, 'the save was lifted to format 6').toBe(6);
        expect(out.ship.cargo).toEqual(before.ship.cargo);
        expect(out.ship.propellant).toEqual(before.ship.propellant);
        expect(out.ship.emergencyTimesUsed).toBe(before.ship.emergencyTimesUsed);
        expect(out.ship.beamResource).toBe(before.ship.beamResource);
        expect(out.player).toEqual(before.player);
        expect(out.world).toEqual(before.world);
        expect(out.log).toEqual(before.log);
        expect(out.actions).toEqual(before.actions);
        // The whole save: only the new fields and the format differ.
        for (const k of NEW_SHIP_KEYS) delete out.ship[k];
        delete out.savedAt.playSeconds;
        out.format = 2;
        expect(out).toEqual(before);
      });

      it(`Given ${f.name} deep-frozen, When migrated, Then migrate neither throws nor writes into its input, and the input still equals the file`, () => {
        const pristine = structuredClone(f.raw);
        const frozen = deepFreeze(structuredClone(f.raw));
        let r: ReturnType<typeof migrate> | undefined;
        expect(() => (r = migrate(frozen))).not.toThrow();
        expect(r!.ok, r!.ok ? '' : r!.issues.join('; ')).toBe(true);
        expect(r!.ok && (r!.save as unknown as Loose).format, 'the save was lifted to format 6').toBe(6);
        expect(frozen).toEqual(pristine);
        expect('playSeconds' in frozen.savedAt).toBe(false);
        for (const k of NEW_SHIP_KEYS) expect(k in frozen.ship, k).toBe(false);
      });

      it(`Given ${f.name}, When it is lifted twice with Date.now, Math.random and crypto.randomUUID throwing, Then both lifts succeed and are identical bit for bit (the upgrade is a pure function of the save)`, () => {
        vi.spyOn(Date, 'now').mockImplementation(() => {
          throw new Error('the upgrade read the wall clock');
        });
        vi.spyOn(Math, 'random').mockImplementation(() => {
          throw new Error('the upgrade drew a random number');
        });
        vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => {
          throw new Error('the upgrade drew a random id');
        });
        const a = migrate(structuredClone(f.raw));
        const b = migrate(structuredClone(f.raw));
        expect(a.ok, a.ok ? '' : a.issues.join('; ')).toBe(true);
        expect(b.ok).toBe(true);
        if (!a.ok || !b.ok) return;
        expect((a.save as unknown as Loose).format, 'the save was lifted to format 6').toBe(6);
        expect(JSON.stringify(b.save)).toBe(JSON.stringify(a.save));
      });

      it(`Given ${f.name} lifted to format 6, When the result goes through JSON and migrate again, Then it is a fixed point (same save, migratedFrom 6)`, () => {
        const once = lifted(f.raw);
        expect(once.format, 'the save was lifted to format 6').toBe(6);
        const r2 = migrate(JSON.parse(JSON.stringify(once)));
        expect(r2.ok, r2.ok ? '' : r2.issues.join('; ')).toBe(true);
        if (!r2.ok) return;
        expect(r2.migratedFrom).toBe(6);
        expect(r2.save).toEqual(once);
        expect(JSON.stringify(r2.save)).toBe(JSON.stringify(once));
      });
    });
  }

  it('Given the long format 2 fixture, When lifted, Then its checkpoint is carried over unchanged (no `build` field added) and still leads the log', () => {
    const raw = fixture('v2-long-checkpoint.json');
    const out = lifted(raw);
    expect(out.format, 'the save was lifted to format 6').toBe(6);
    expect(out.actions[0]).toEqual(SaveV2Schema.parse(structuredClone(raw)).actions[0]);
    expect(out.actions[0]!.source).toBe('checkpoint');
    expect('build' in out.actions[0]!.payload).toBe(false);
  });

  it('Given asCurrent of the v1 golden save, Then it is a format 6 save (the helper follows CURRENT_FORMAT)', () => {
    expect((asCurrent(fixture('v1-golden.json')) as unknown as Loose).format).toBe(6);
  });
});
