/** v5 sub-plan 4 — save format 6: the mine drones, the lift from format 5, what format 5 wrote in the WAL, two devices. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DroneRecord } from '@/ship/drone';
import { PRINT_IDS } from '@/ship/recipes';
import { mergeCritical } from './bootLoad';
import { resolveSameGame, shipDigest } from './conflict';
import v2golden from './fixtures/v2-golden.json';
import { migrate } from './migrate';
import { SaveV5Schema, SaveV6Schema, type ActionEntry, type Save } from './schema';
import { asCurrent } from './testing/currentSave';
import { createWal } from './wal';

type Loose = Record<string, unknown> & {
  format: number;
  ship: { parts: Record<string, number>; knownRecipes: string[] };
  world: Record<string, unknown>;
  actions: Array<Record<string, unknown>>;
};
const at = { wallMs: 1_762_894_800_000, orbitSeconds: 9_000 };
const OLD_PARTS = { frame: 2, circuit: 1, coil: 0, core: 0 };
const OLD_PRINT = PRINT_IDS.filter((id) => id !== 'drone');
const now = (): Save => asCurrent(v2golden);

const rec = (n: number, over: Partial<DroneRecord> = {}): DroneRecord => ({
  id: `drone:${n}`,
  system: { id: 'sys-fyss', seed: 7, name: 'Fyss' },
  field: 3,
  rock: 2,
  resource: 'rare',
  storeKg: 12.5,
  ...over,
});

/** The same game as sub-plan 3's build wrote it, with a wreck emptied and a compacted log. */
function format5(): Loose {
  const s = structuredClone(now()) as unknown as Loose;
  s.format = 5;
  delete s.world.drones;
  delete s.ship.parts.drone;
  s.ship.knownRecipes = OLD_PRINT.filter((id) => id !== 'core');
  s.actions.push({
    seq: 16,
    source: 'site',
    payload: { site: 'wreck:sys-fyss:0', mark: 'salvaged', partsIn: { ...OLD_PARTS }, teaches: null },
    ...at,
  });
  s.ship.parts = { ...OLD_PARTS };
  s.world.sites = [{ id: 'wreck:sys-fyss:0', marks: ['read', 'salvaged'] }];
  return s;
}

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('format 5 is lifted to format 6 (D9)', () => {
  it('Given a format 5 save, When migrated, Then it has no drone, may print one, and nothing else changed', () => {
    const raw = format5();
    expect(SaveV5Schema.safeParse(structuredClone(raw)).error?.issues, 'precondition: a real format 5 save').toBeUndefined();
    const r = migrate(structuredClone(raw));
    if (!r.ok) throw new Error(r.issues.join('; '));
    expect(r.migratedFrom).toBe(5);
    expect(r.save).toEqual({
      ...raw,
      format: 6,
      ship: { ...raw.ship, parts: { ...OLD_PARTS, drone: 0 }, knownRecipes: PRINT_IDS.filter((id) => id !== 'core') },
      world: { ...raw.world, drones: [] },
      actions: [
        ...raw.actions.slice(0, -1),
        { ...raw.actions.at(-1)!, payload: { ...(raw.actions.at(-1)!.payload as object), partsIn: { ...OLD_PARTS, drone: 0 } } },
      ],
    });
  });

  it('Given a format 5 save carrying what format 6 brought, Then it is refused: format 5 is frozen', () => {
    const make: Array<[string, (s: Loose) => void]> = [
      ['drones', (s) => (s.world.drones = [])],
      ['a drone part', (s) => (s.ship.parts.drone = 0)],
      ['the recipe known', (s) => s.ship.knownRecipes.push('drone')],
      ['a drone build', (s) => ((s.ship as unknown as { builds: unknown[] }).builds = [{ recipe: 'drone', remainingS: 5 }])],
      ['a drone entry', (s) => s.actions.push({ seq: 17, source: 'drone', payload: { act: 'work', drone: rec(1), mined: [], kg: 0 }, ...at })],
    ];
    for (const [name, mutate] of make) {
      const s = format5();
      mutate(s);
      expect(migrate(s).ok, name).toBe(false);
    }
  });

  it('Given a wreck emptied just before the update (its entry only in the WAL, as format 5 wrote it), When the new build reads the WAL, Then the parts are not lost', () => {
    const entry = { seq: 17, source: 'site', payload: { site: 'wreck:sys-fyss:0', mark: 'salvaged', partsIn: { ...OLD_PARTS }, teaches: null }, ...at };
    stored.set('onespace.wal.v1', JSON.stringify({ v: 1, critical: [{ e: entry, by: null, saveId: now().saveId }] }));
    const { critical, newer } = createWal(localStorage).readTagged();
    expect(newer).toBe(false);
    expect(critical).toHaveLength(1);
    expect(mergeCritical(now(), critical).ship.parts).toEqual({ ...OLD_PARTS, drone: 0 });
  });
});

describe('format 6 — the schema', () => {
  const full = (): Save => {
    const s = now();
    s.world.drones = [rec(1), rec(2, { resource: 'ice', storeKg: 24_000 }), rec(3), rec(4, { storeKg: 0 })];
    s.ship.parts.drone = 1;
    s.actions.push({ seq: 16, source: 'drone', payload: { act: 'haul', drone: rec(1), mined: [{ id: 'ast:sys-fyss:3:2', kg: 4.5 }], kg: 100 }, ...at } as ActionEntry);
    return s;
  };

  it('Given a save with four drones and their log, When it goes through JSON and migrate, Then it comes back unchanged', () => {
    const s = full();
    const r = migrate(JSON.parse(JSON.stringify(s)));
    expect(r.ok, r.ok ? '' : r.issues.join('; ')).toBe(true);
    expect(r.ok && r.save).toEqual(s);
  });

  it.each<[string, (d: DroneRecord[]) => void]>([
    ['the same drone twice', (d) => (d[1]!.id = 'drone:1')],
    ['a fifth drone', (d) => d.push({ ...rec(4), id: 'drone:5' })],
    ['a negative store', (d) => (d[0]!.storeKg = -1)],
    ['a field outside the belt', (d) => (d[0]!.field = 512)],
    ['an unknown resource', (d) => ((d[0] as { resource: string }).resource = 'gold')],
    ['an unknown field', (d) => ((d[0] as unknown as Record<string, unknown>).fuel = 1)],
  ])('Given %s, Then it is refused', (_n, mutate) => {
    const s = full();
    mutate(s.world.drones);
    expect(SaveV6Schema.safeParse(s).success).toBe(false);
  });
});

describe('two devices on the same game (the conflict)', () => {
  it('Given each device moved its own drone on, When one is chosen, Then its drones are kept whole and what either took from the rocks is gone', () => {
    const base = now();
    const side = (seq: number, d: DroneRecord, rock: string): Save => {
      const s = structuredClone(base);
      s.revision += 1;
      s.world.drones = [d];
      s.world.entries = [...s.world.entries, { id: rock, by: 'local', resource: d.resource, kg: 40, ...at, wallMs: at.wallMs + seq }];
      s.actions = [...s.actions, { seq, source: 'drone', payload: { act: 'work', drone: d, mined: [{ id: rock, kg: 40 }], kg: 0 }, ...at } as ActionEntry];
      return s;
    };
    const device = side(16, rec(1, { storeKg: 40 }), 'ast:sys-fyss:3:2');
    const cloud = side(17, rec(2, { storeKg: 40 }), 'ast:sys-fyss:3:5');
    const out = resolveSameGame(device, cloud, shipDigest(base));
    expect(out.world.drones).toEqual(device.world.drones);
    expect(out.world.entries.map((e) => e.id)).toEqual(expect.arrayContaining(['ast:sys-fyss:3:2', 'ast:sys-fyss:3:5']));
    expect(SaveV6Schema.safeParse(out).success).toBe(true);
  });
});
