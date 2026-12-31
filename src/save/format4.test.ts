/**
 * v5 sub-plan 2 (DESIGN-2 S5, S8, B9) — save format 4: the CORE, the sites and
 * the drive's two prices.
 *
 *  - Formats 2 and 3 are lifted: a drive owned or in a printer is kept, a ship
 *    without one has no CORE and does not know it, and no site was visited.
 *  - A `build-start` of the JUMP DRIVE without `prices: 2` was paid at format
 *    3's price (4 CIRCUIT); with it, at today's (1 CORE) — in a replay and in a
 *    merge from the WAL alike.
 *  - A `site` entry in the WAL counts once: parts, mark and recipe.
 *  - Two branches of one game: what either did at a site is done, and a CORE
 *    either learned is known.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import { SITE_MARKS } from '@/gen/siteIds';
import { Cargo, CARGO_CAPACITY_KG, applyBuildAction } from '@/ship/cargo';
import { PRINT_IDS, type PartId } from '@/ship/recipes';
import { ActionJournal, compactEntries } from './actionJournal';
import { loadForBoot, mergeCritical } from './bootLoad';
import { resolveSameGame, shipDigest } from './conflict';
import v2golden from './fixtures/v2-golden.json';
import v2long from './fixtures/v2-long-checkpoint.json';
import { memoryStore } from './memoryStore';
import { migrate } from './migrate';
import { replay, zeroState } from './replay';
import { PRINT_IDS_V3, SaveV3Schema, SaveV6Schema, type ActionEntry, type Save } from './schema';
import { createWal } from './wal';
import { knownInFixture } from './testing/currentSave';

const WRECK = 'wreck:sys-fyss:0';
const OUTPOST = 'outpost:sys-fyss:0';
const NOTHING = { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 };
const NO_PARTS = { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 };
const NO_RES = { ice: 0, metal: 0, silicate: 0, rare: 0 };
const at = { wallMs: 1762894760000, orbitSeconds: 8995 };

class FakeStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
}

let storage: FakeStorage;
beforeEach(() => {
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
});
afterEach(() => {
  bus.clear();
  vi.unstubAllGlobals();
});

interface Raw3 {
  format: number;
  savedAt: Record<string, unknown>;
  ship: Record<string, unknown> & { parts: Record<string, number>; builds: Array<{ recipe: string; remainingS: number }>; inheritedDrive: boolean };
  world: Record<string, unknown>;
  actions: Array<Record<string, unknown> & { payload: Record<string, unknown> }>;
}

/** A save as a format 3 build wrote it: stranded (no drive), no CORE, no sites. */
function raw3(parts: Partial<Record<'frame' | 'circuit' | 'coil', number>> = {}, src: unknown = v2golden): Raw3 {
  const s = structuredClone(src) as Raw3;
  s.format = 3;
  s.savedAt = { ...s.savedAt, playSeconds: 2_000 };
  s.ship = {
    ...s.ship,
    installed: { ...NOTHING },
    inheritedDrive: false,
    parts: { frame: 0, circuit: 0, coil: 0, ...parts },
    knownRecipes: [...PRINT_IDS_V3],
    builds: [],
  };
  return s;
}

/** Lifted by migrate; the input is a real save of its own format (checked for format 3). */
function lift(raw: Raw3): Save {
  if (raw.format === 3) expect(SaveV3Schema.safeParse(structuredClone(raw)).error?.issues, 'precondition: a real format 3 save').toBeUndefined();
  const r = migrate(structuredClone(raw));
  if (!r.ok) throw new Error(`migrate refused: ${r.reason} ${r.issues.join('; ')}`);
  expect(r.migratedFrom).toBe(raw.format);
  return r.save;
}

/** A format 6 save of a stranded ship, as this build writes it. */
function save4(parts: Partial<Record<PartId, number>> = {}): Save {
  const s = lift(raw3());
  s.ship.parts = { ...NO_PARTS, ...parts };
  return s;
}

function expectValid(s: Save): void {
  const r = migrate(JSON.parse(JSON.stringify(s)));
  expect(r.ok, r.ok ? '' : `${r.reason}: ${r.issues.join('; ')}`).toBe(true);
  expect(r.ok && r.migratedFrom).toBe(6);
}

const OK = { ok: true, partsOut: 0, kgOut: 0 };
/** A JUMP DRIVE started: before format 4 (no stamp) or by this build. */
const driveStart = (seq: number, prices?: 2): ActionEntry => ({
  seq,
  source: 'build',
  payload: { action: { kind: 'build-start', recipe: 'jump-drive', ...(prices ? { prices } : {}) }, result: OK },
  ...at,
});
const siteEntry = (seq: number, p: Partial<Extract<ActionEntry, { source: 'site' }>['payload']>): ActionEntry => ({
  seq,
  source: 'site',
  payload: { site: WRECK, mark: 'read', partsIn: { ...NO_PARTS }, teaches: null, ...p },
  ...at,
});
const SALVAGED = (seq: number): ActionEntry => siteEntry(seq, { mark: 'salvaged', partsIn: { ...NO_PARTS, frame: 2, circuit: 1 } });
const LEARNED = (seq: number): ActionEntry => siteEntry(seq, { site: OUTPOST, mark: 'learned', teaches: 'core' });

/** The game booted from `stored`, with `entries` in the WAL. */
async function boot(stored: unknown, entries: ActionEntry[]): Promise<Save> {
  const wal = createWal(storage);
  const store = memoryStore();
  await store.save(stored as Save);
  for (const e of entries) expect(wal.appendCritical(e, (stored as Save).saveId)).toBe(true);
  const r = await loadForBoot(store, wal);
  if (!r.save) throw new Error(`no save was loaded: ${r.notice}`);
  return r.save;
}

describe('formats 2 and 3 are lifted to format 6 (S8, B9)', () => {
  it('Given the v2 golden save (a v4 ship), When lifted, Then it keeps its inherited drive, has no CORE, does not know it, and no site was visited', () => {
    const s = lift(structuredClone(v2golden) as unknown as Raw3);
    expect(s.format).toBe(6);
    expect(s.ship.inheritedDrive).toBe(true);
    expect(s.ship.parts).toEqual(NO_PARTS);
    expect(s.ship.knownRecipes).not.toContain('core');
    expect(s.world.sites).toEqual([]);
    expectValid(s);
  });

  it('Given a format 3 save without a drive, holding parts, When lifted, Then only the new fields differ: core 0, CORE not known, sites [], what its log remembers', () => {
    const raw = raw3({ frame: 6, circuit: 4, coil: 3 });
    const s = lift(raw);
    expect(s.ship.knownRecipes).toEqual(PRINT_IDS.filter((id) => id !== 'core'));
    expect(s).toEqual({
      ...raw,
      format: 6,
      player: { ...(raw as unknown as { player: object }).player, known: knownInFixture() },
      ship: { ...raw.ship, parts: { frame: 6, circuit: 4, coil: 3, core: 0, drone: 0 }, knownRecipes: PRINT_IDS.filter((id) => id !== 'core') },
      world: { ...raw.world, sites: [], drones: [] },
    });
  });

  it('Given a format 3 save with the JUMP DRIVE in the printer, When lifted, Then the build is kept with its remaining time', () => {
    const raw = raw3();
    raw.ship.builds = [{ recipe: 'jump-drive', remainingS: 321.5 }];
    const s = lift(raw);
    expect(s.ship.builds).toEqual([{ recipe: 'jump-drive', remainingS: 321.5 }]);
    expect(s.ship.inheritedDrive).toBe(false);
    expectValid(s);
  });

  it('Given a format 3 save whose checkpoint has a build field, When lifted, Then its nets get core 0 and drone 0 and nothing else in the log changes', () => {
    const raw = raw3({}, v2long);
    const build = {
      partsNet: { frame: -1, circuit: 0, coil: 2 },
      installedNet: { ...NOTHING, 'cargo-bay': 1 },
      buildingNet: { ...Object.fromEntries(PRINT_IDS_V3.map((id) => [id, 0])), frame: 1 },
      spentKg: { ...NO_RES, metal: 2_800, rare: 80 },
    };
    expect(raw.actions[0]!.source, 'precondition: a checkpoint leads the log').toBe('checkpoint');
    raw.actions[0]!.payload.build = build;
    const s = lift(raw);
    expect((s.actions[0]!.payload as Record<string, unknown>).build).toEqual({
      ...build,
      partsNet: { ...build.partsNet, core: 0, drone: 0 },
      buildingNet: { ...build.buildingNet, core: 0, drone: 0 },
    });
    expect(s.actions.slice(1)).toEqual(raw.actions.slice(1));
    expectValid(s);
  });

  it('Given a format 3 save carrying what format 4 brought, When migrated, Then it is refused, never lifted', () => {
    const make: Array<[string, (s: Raw3) => void]> = [
      ['a core count', (s) => (s.ship.parts.core = 1)],
      ['CORE known', (s) => (s.ship.knownRecipes = [...PRINT_IDS])],
      ['a CORE build', (s) => (s.ship.builds = [{ recipe: 'core', remainingS: 5 }])],
      ['sites', (s) => (s.world.sites = [])],
      ['a site entry', (s) => s.actions.push(LEARNED(16) as unknown as Raw3['actions'][number])],
      ['a stamped price', (s) => s.actions.push(driveStart(16, 2) as unknown as Raw3['actions'][number])],
    ];
    for (const [name, mutate] of make) {
      const s = raw3();
      mutate(s);
      expect(migrate(s).ok, name).toBe(false);
    }
  });
});

describe('a JUMP DRIVE is paid at the price of its day (S8)', () => {
  const HOLD = { frame: 6, circuit: 4, coil: 4, core: 1, drone: 0 };
  const cases = [
    ['without a stamp', undefined, { frame: 0, circuit: 0, coil: 0, core: 1, drone: 0 }],
    ['with prices: 2', 2, { frame: 0, circuit: 4, coil: 0, core: 0, drone: 0 }],
  ] as const;

  for (const [name, prices, left] of cases) {
    it(`Given 6 FRAME, 4 CIRCUIT, 4 COIL and 1 CORE, When a build-start ${name} is replayed, Then ${prices ? '1 CORE' : '4 CIRCUIT'} paid for it`, () => {
      const r = replay({ ...zeroState(), parts: { ...HOLD } }, [driveStart(1, prices)]);
      expect(r.parts).toEqual(left);
    });

    it(`Given the same hold in the save, When a build-start ${name} comes from the WAL at boot, Then the same is paid and the drive is in the printer`, async () => {
      const s = await boot(save4(HOLD), [driveStart(16, prices)]);
      expect(s.ship.parts).toEqual(left);
      expect(s.ship.builds).toEqual([{ recipe: 'jump-drive', remainingS: 600 }]);
      expectValid(s);
    });
  }

  it('Given a stored format 3 save and its unstamped build-start in the WAL (the game was updated in between), When booted, Then the former price is paid once and the drive is in the printer', async () => {
    const s = await boot(raw3({ frame: 7, circuit: 4, coil: 4 }), [driveStart(16)]);
    expect(s.ship.parts).toEqual({ frame: 1, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(s.ship.builds).toEqual([{ recipe: 'jump-drive', remainingS: 600 }]);
  });

  it('Given this build, When a JUMP DRIVE and a FRAME are started and a drive is refused, Then only the paid drive is stamped, and the replay is the live hold', () => {
    const cargo = new Cargo(CARGO_CAPACITY_KG);
    cargo.restore({ metal: 400 }, { frame: 6, coil: 4, core: 1 });
    const journal = new ActionJournal({ wallMs: () => 1, orbitSeconds: () => 0 });
    const heard: unknown[] = [];
    bus.on('build:action', (e) => heard.push(e.action));
    applyBuildAction(cargo, { kind: 'build-start', recipe: 'jump-drive' });
    applyBuildAction(cargo, { kind: 'build-start', recipe: 'frame' });
    expect(applyBuildAction(cargo, { kind: 'build-start', recipe: 'jump-drive' }).ok, 'precondition: the third is refused').toBe(false);
    expect(heard).toEqual([
      { kind: 'build-start', recipe: 'jump-drive', prices: 2 },
      { kind: 'build-start', recipe: 'frame' },
      { kind: 'build-start', recipe: 'jump-drive' },
    ]);
    const log = journal.drain();
    journal.dispose();
    const start = { ...zeroState(), cargo: { ...NO_RES, metal: 400 }, parts: { ...NO_PARTS, frame: 6, coil: 4, core: 1 } };
    const r = replay(start, log);
    expect(r.parts).toEqual({ ...cargo.partsSnapshot() });
    expect(r.cargo).toEqual({ ...cargo.snapshot() });
  });
});

describe('a site entry in the journal and the WAL', () => {
  it('Given a site:action, When the journal is drained, Then it holds one site entry with that payload', () => {
    const journal = new ActionJournal({ wallMs: () => 5, orbitSeconds: () => 6 });
    const payload = { site: WRECK, mark: 'salvaged', partsIn: { ...NO_PARTS, frame: 2, circuit: 1 }, teaches: null } as const;
    bus.emit('site:action', payload);
    const log = journal.drain();
    journal.dispose();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ source: 'site', payload, wallMs: 5, orbitSeconds: 6 });
  });

  it('Given a wreck emptied and an outpost read only in the WAL, When booted, Then the parts are aboard, the marks are set and CORE is known', async () => {
    const s = await boot(save4({ frame: 1 }), [SALVAGED(16), LEARNED(17)]);
    expect(s.ship.parts).toEqual({ frame: 3, circuit: 1, coil: 0, core: 0, drone: 0 });
    expect(s.world.sites).toEqual([
      { id: WRECK, marks: ['salvaged'] },
      { id: OUTPOST, marks: ['learned'] },
    ]);
    expect(s.ship.knownRecipes).toEqual([...PRINT_IDS]);
    expectValid(s);
  });

  it('Given that game saved before the WAL was cleared, When booted again, Then nothing is applied a second time', async () => {
    const entries = [SALVAGED(16), LEARNED(17)];
    const first = await boot(save4(), entries);
    const again = await boot({ ...first, revision: first.revision + 1 }, entries);
    expect(again.ship.parts).toEqual({ ...NO_PARTS, frame: 2, circuit: 1 });
    expect(again.world.sites).toEqual(first.world.sites);
    expect(again.actions).toEqual(first.actions);
  });

  it('Given a wreck already read in the save, When its salvage is merged, Then one record with both marks in SITE_MARKS order, and the save given is not written to', () => {
    const s = save4();
    s.world.sites = [{ id: WRECK, marks: ['read'] }];
    const before = structuredClone(s);
    const out = mergeCritical(s, [SALVAGED(16)]);
    expect(out.world.sites).toEqual([{ id: WRECK, marks: ['read', 'salvaged'] }]);
    expect(s).toEqual(before);
  });

  it('Given parts from a wreck and a drive paid at each price, When the log is compacted at every cut, Then its replay is that of the whole log', () => {
    const all = [SALVAGED(1), driveStart(2), driveStart(3, 2), LEARNED(4), SALVAGED(5)];
    const full = replay(zeroState(), all);
    expect(full.parts, 'precondition: both prices and both finds count').toEqual({ frame: 4 - 12, circuit: 2 - 4, coil: -8, core: -1, drone: 0 });
    for (let keep = 1; keep <= all.length; keep++) {
      expect(replay(zeroState(), compactEntries(all, keep)).parts, `keep ${keep}`).toEqual(full.parts);
    }
  });
});

describe('two branches of one game (resolveSameGame)', () => {
  function branch(revision: number, sites: Save['world']['sites'], core: boolean): Save {
    const s = save4();
    s.revision = revision;
    s.world.sites = sites;
    s.ship.knownRecipes = PRINT_IDS.filter((id) => core || id !== 'core');
    return s;
  }
  const base = () => shipDigest(save4());

  it('Given each branch did something else at the sites, When resolved, Then every mark is there, once and in order, and the inputs are not written to', () => {
    const chosen = branch(14, [{ id: WRECK, marks: ['salvaged'] }], false);
    const unchosen = branch(15, [{ id: WRECK, marks: ['read', 'salvaged'] }, { id: OUTPOST, marks: ['found'] }], false);
    const before = structuredClone([chosen, unchosen]);
    const out = resolveSameGame(chosen, unchosen, base());
    expect(out.world.sites).toEqual([
      { id: WRECK, marks: ['read', 'salvaged'] },
      { id: OUTPOST, marks: ['found'] },
    ]);
    expect([chosen, unchosen]).toEqual(before);
    expectValid(out);
  });

  it.each([
    ['only the unchosen', false, true, true],
    ['only the chosen', true, false, true],
    ['both', true, true, true],
    ['neither', false, false, false],
  ])('Given %s knows CORE, When resolved, Then it is known accordingly, in table order', (_who, chosenKnows, unchosenKnows, known) => {
    const out = resolveSameGame(branch(14, [], chosenKnows), branch(15, [], unchosenKnows), base());
    expect(out.ship.knownRecipes).toEqual(PRINT_IDS.filter((id) => known || id !== 'core'));
  });

  it('Given the unchosen knows a recipe other than CORE that the chosen does not, When resolved, Then the chosen’s other recipes are its own', () => {
    const chosen = branch(14, [], false);
    chosen.ship.knownRecipes = ['frame'];
    expect(resolveSameGame(chosen, branch(15, [], true), base()).ship.knownRecipes).toEqual(['frame', 'core']);
  });
});

describe('save format 4 — the schema', () => {
  /** Everything format 4 brought, at once. */
  function full(): Save {
    const s = save4({ circuit: 4, core: 1 });
    s.ship.knownRecipes = [...PRINT_IDS];
    s.ship.builds = [{ recipe: 'core', remainingS: 61.5 }];
    s.world.sites = [
      { id: WRECK, marks: [...SITE_MARKS] },
      { id: OUTPOST, marks: ['learned'] },
    ];
    s.actions.push(SALVAGED(16), LEARNED(17), driveStart(18, 2));
    return s;
  }

  it('Given a format 6 save with all of it, When it goes through JSON and migrate, Then it comes back unchanged, from format 6', () => {
    const s = full();
    const r = migrate(JSON.parse(JSON.stringify(s)));
    expect(r.ok, r.ok ? '' : r.issues.join('; ')).toBe(true);
    if (!r.ok) return;
    expect(r.migratedFrom).toBe(6);
    expect(r.save).toEqual(s);
  });

  type Loose = { ship: Record<string, Record<string, unknown>>; world: { sites: unknown[] }; actions: Array<{ payload: Record<string, unknown> }> };
  const HOSTILE_IDS = ['', '__proto__', 'wreck', 'wreck:sys-fyss', 'wreck:sys-fyss:x', 'wreck:sys-fyss:-1', 'wreck::0', 'wreck:sys fyss:0', 'wreck:a:b:0', 'station:sys-fyss:0', ' wreck:sys-fyss:0', 'wreck:sys-fyss:0\n', 7, null];

  const BAD: Array<[string, (s: Loose) => void]> = [
    ...HOSTILE_IDS.flatMap((id): Array<[string, (s: Loose) => void]> => [
      [`the site id ${JSON.stringify(id)}`, (s) => (s.world.sites = [{ id, marks: ['read'] }])],
      [`a site entry at ${JSON.stringify(id)}`, (s) => (s.actions.at(-3)!.payload.site = id)],
    ]),
    ['a site there twice', (s) => (s.world.sites = [{ id: WRECK, marks: ['read'] }, { id: WRECK, marks: ['salvaged'] }])],
    ['a mark there twice', (s) => (s.world.sites = [{ id: WRECK, marks: ['read', 'read'] }])],
    ['a site without marks', (s) => (s.world.sites = [{ id: WRECK, marks: [] }])],
    ['an unknown mark', (s) => (s.world.sites = [{ id: WRECK, marks: ['burnt'] }])],
    ['a site with an unknown key', (s) => (s.world.sites = [{ id: WRECK, marks: ['read'], loot: 9 }])],
    ['a site entry with an unknown mark', (s) => (s.actions.at(-3)!.payload.mark = 'burnt')],
    ['a site entry with a negative part', (s) => (s.actions.at(-3)!.payload.partsIn = { ...NO_PARTS, frame: -1 })],
    ['a site entry missing a part id', (s) => (s.actions.at(-3)!.payload.partsIn = { frame: 2, circuit: 1, coil: 0 })],
    ['a site entry teaching a hand recipe', (s) => (s.actions.at(-2)!.payload.teaches = 'refine')],
    ['a build at an unknown price', (s) => (s.actions.at(-1)!.payload.action = { kind: 'build-start', recipe: 'jump-drive', prices: 3 })],
    ['no core count', (s) => delete s.ship.parts!.core],
    ['half a CORE', (s) => (s.ship.parts!.core = 0.5)],
    ['two builds on one printer (consistency)', (s) => ((s.ship as Record<string, unknown>).builds = [{ recipe: 'core', remainingS: 1 }, { recipe: 'frame', remainingS: 1 }])],
    ['a CORE build above its 120 s (consistency)', (s) => ((s.ship as Record<string, unknown>).builds = [{ recipe: 'core', remainingS: 121 }])],
  ];

  it.each(BAD)('Given a format 6 save with %s, When migrated, Then invalid', (_name, mutate) => {
    const s = structuredClone(full()) as unknown as Loose;
    mutate(s);
    const r = migrate(s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason, r.issues.join('; ')).toBe('invalid');
    expect(SaveV6Schema.safeParse(s).success).toBe(false);
  });

  it('Given a format 6 save without sites, When migrated, Then invalid', () => {
    const s = full() as unknown as { world: Record<string, unknown> };
    delete s.world.sites;
    const r = migrate(s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('invalid');
  });
});
