/**
 * v5 sub-plan 1, Task 5 (phase A) — the WAL and the boot with builds
 * (Review Focus 2) and with a WAL from a newer build (Review Focus 8).
 *
 * Review Focus 2 — a build started just before a crash: the price is taken
 * once and the result comes once. `mergeCritical` starts its replay from the
 * save's `parts` / `installed` / `builds` and writes them back: a WAL
 * `build-start` adds a build with `remainingS = recipe.seconds`; a
 * `build-finish` removes that recipe's build with the least time left and
 * puts the part in the hold or the thing in `installed`. An entry the save
 * already covers (dedup on seq) is not applied again.
 *
 * Review Focus 8 — `readTagged()` gains `newer: boolean`: the snapshot's
 * format is above CURRENT_FORMAT, or an entry has a `source` or a
 * `payload.action.kind` this build does not know. Such a snapshot is never
 * overwritten or removed (`writeSnapshot` → false; `clear` and `reset` leave
 * it); such an entry is never tagged as covered, never cleared, never
 * applied. The boot says SAVE_NEWER_TEXT. Other invalid entries are dropped as
 * today.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRINT_IDS, type PrintId } from '@/ship/recipes';
import { JUMP_DRIVE_RANGE_LY } from '@/ship/shipStats';
import { loadForBoot, mergeCritical, SAVE_NEWER_TEXT } from './bootLoad';
import v2golden from './fixtures/v2-golden.json';
import { memoryStore } from './memoryStore';
import { migrate } from './migrate';
import type { ActionEntry, Save } from './schema';
import { WAL_KEY, WAL_SNAPSHOT_KEY, WAL_SNAPSHOT_REV_KEY, createWal, type Wal } from './wal';
import { knownInFixture } from './testing/currentSave';

const WALL = 1_800_000_000_000;

class FakeStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(k: string): string | null {
    return this.m.has(k) ? this.m.get(k)! : null;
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
let wal: Wal;

beforeEach(() => {
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
  wal = createWal(storage);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(WALL);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Ship3 {
  cargo: Record<string, number>;
  installed: Record<string, number>;
  parts: Record<string, number>;
  inheritedDrive: boolean;
  knownRecipes: string[];
  builds: Array<{ recipe: PrintId; remainingS: number }>;
  [k: string]: unknown;
}
type Save3 = Omit<Save, 'ship'> & { ship: Save['ship'] & Ship3; savedAt: Save['savedAt'] & { playSeconds?: number } };

/** The v2 golden save (rev 12, seq ≤ 15, 1 810.5 kg metal) as format 6, the current one. */
function s3(o: { revision?: number; parts?: Record<string, number>; installed?: Record<string, number>; builds?: Ship3['builds'] } = {}): Save3 {
  const s = structuredClone(v2golden) as unknown as Save3;
  (s as { format: number }).format = 6;
  s.player = { ...s.player, known: knownInFixture() };
  s.revision = o.revision ?? 12;
  s.savedAt = { ...s.savedAt, playSeconds: 2_000 };
  s.ship = {
    ...s.ship,
    installed: { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0, ...o.installed },
    inheritedDrive: true,
    parts: { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0, ...o.parts },
    knownRecipes: [...PRINT_IDS],
    builds: o.builds ?? [],
  };
  s.world = { ...s.world, sites: [], drones: [] };
  return s;
}

const asSave = (s: Save3): Save => s as unknown as Save;
const at = { wallMs: 1762894760000, orbitSeconds: 8995 };

function build(seq: number, action: Record<string, unknown>, result: Record<string, unknown> = {}): ActionEntry {
  return { seq, source: 'build', payload: { action, result: { ok: true, partsOut: 0, kgOut: 0, ...result } }, ...at } as unknown as ActionEntry;
}
const start = (seq: number, recipe: string): ActionEntry => build(seq, { kind: 'build-start', recipe });
const finish = (seq: number, recipe: string): ActionEntry => build(seq, { kind: 'build-finish', recipe });

const jettison = (seq: number, kg: number): ActionEntry =>
  ({
    seq,
    source: 'cargo',
    payload: { action: { kind: 'jettison', resource: 'metal', kg }, result: { ok: true, kgIn: 0, kgOut: kg, fuelKg: 0, restoredFrac: 0 } },
    ...at,
  }) as unknown as ActionEntry;

const thrust = (seq: number): ActionEntry => ({ seq, source: 'thrust', payload: { kg: 1 }, ...at }) as ActionEntry;

async function storeWith(...slots: unknown[]): Promise<ReturnType<typeof memoryStore>> {
  const s = memoryStore();
  for (const x of slots) await s.save(x as Save);
  return s;
}

const ship3 = (s: Save | null): Ship3 => {
  if (!s) throw new Error('no save was loaded');
  return s.ship as unknown as Ship3;
};

function expectValid(s: Save | null): void {
  const r = migrate(JSON.parse(JSON.stringify(s)));
  expect(r.ok, r.ok ? '' : `${r.reason}: ${r.issues.join('; ')}`).toBe(true);
  expect(r.ok && r.migratedFrom).toBe(6);
}

// -----------------------------------------------------------------------------

describe('mergeCritical / loadForBoot — a build in the WAL (Review Focus 2)', () => {
  it('Given a build started after the last save (onPaid wrote it to the WAL) and no save since, When the game boots, Then the price is taken once and there is one build with the recipe’s full time', async () => {
    const s = s3();
    expect(wal.appendCritical(start(16, 'frame'), s.saveId)).toBe(true);
    const r = await loadForBoot(await storeWith(s), wal);
    const ship = ship3(r.save);
    expect(ship.cargo.metal).toBe(1_810.5 - 400);
    expect(ship.builds).toEqual([{ recipe: 'frame', remainingS: 60 }]);
    expect(r.save!.actions.at(-1)!.seq).toBe(16);
    expect(r.walApplied).toBe(true);
    expectValid(r.save);
  });

  it('Given the same start both in the WAL and in the save (the save already holds seq 16), When the game boots, Then still one build and the price once', async () => {
    const s = s3({ builds: [{ recipe: 'frame', remainingS: 45 }] });
    s.ship.cargo.metal -= 400;
    s.actions.push(start(16, 'frame'));
    expect(wal.appendCritical(start(16, 'frame'), s.saveId)).toBe(true);
    const r = await loadForBoot(await storeWith(s), wal);
    const ship = ship3(r.save);
    expect(ship.cargo.metal).toBe(1_810.5 - 400);
    expect(ship.builds).toEqual([{ recipe: 'frame', remainingS: 45 }]);
    expect(r.save!.actions.filter((e) => e.seq === 16)).toHaveLength(1);
  });

  it('Given a start and its finish in the WAL, When the game boots, Then 1 FRAME in the hold, no build, the price once', async () => {
    const s = s3();
    wal.appendCritical(start(16, 'frame'), s.saveId);
    wal.appendCritical(finish(17, 'frame'), s.saveId);
    const r = await loadForBoot(await storeWith(s), wal);
    const ship = ship3(r.save);
    expect(ship.parts).toEqual({ frame: 1, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(ship.builds).toEqual([]);
    expect(ship.cargo.metal).toBe(1_810.5 - 400);
    expectValid(r.save);
  });

  it('Given a CARGO BAY started and finished in the WAL on a ship holding 3 FRAMEs, When merged, Then the FRAMEs are spent, the CARGO BAY is installed and there is no build', () => {
    const s = s3({ parts: { frame: 3 } });
    const out = mergeCritical(asSave(s), [start(16, 'cargo-bay'), finish(17, 'cargo-bay')]);
    const ship = ship3(out);
    expect(ship.parts).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(ship.installed['cargo-bay']).toBe(1);
    expect(ship.builds).toEqual([]);
    expectValid(out);
  });

  it('Given two printers, a saved FRAME build with 50 s left, and a WAL start + finish of FRAME, When merged, Then the finish takes the build with the least time left: one FRAME build with 60 s remains and 1 FRAME is in the hold', () => {
    const s = s3({ installed: { printer: 1 }, builds: [{ recipe: 'frame', remainingS: 50 }] });
    const out = mergeCritical(asSave(s), [start(16, 'frame'), finish(17, 'frame')]);
    const ship = ship3(out);
    expect(ship.builds).toEqual([{ recipe: 'frame', remainingS: 60 }]);
    expect(ship.parts.frame).toBe(1);
    expect(ship.cargo.metal).toBe(1_810.5 - 400);
  });

  it('Given 2 FRAMEs in the save and a WAL jettison-part of one, When merged, Then 1 FRAME is left', () => {
    const s = s3({ parts: { frame: 2 } });
    const out = mergeCritical(asSave(s), [build(16, { kind: 'jettison-part', part: 'frame', count: 1 }, { partsOut: 1, kgOut: 400 })]);
    expect(ship3(out).parts.frame).toBe(1);
  });

  it('Given no WAL entry the save does not cover, When merged, Then mergeCritical returns the very same object (lock)', () => {
    const s = asSave(s3({ parts: { frame: 1 }, builds: [{ recipe: 'coil', remainingS: 10 }] }));
    expect(mergeCritical(s, [])).toBe(s);
    expect(mergeCritical(s, [start(15, 'frame'), thrust(3)])).toBe(s);
  });

  it('Given a WAL start, When merged, Then neither the save nor the entries are written to', () => {
    const s = asSave(s3());
    const entries = [start(16, 'frame')];
    const [s0, e0] = [structuredClone(s), structuredClone(entries)];
    mergeCritical(s, entries);
    expect(s).toEqual(s0);
    expect(entries).toEqual(e0);
  });
});

// -----------------------------------------------------------------------------
// v5 sub-plan 1, final review fix round (phase A) — M2: the live path writes the
// logbook note `drive:built` on `build:finished` of the JUMP DRIVE (registry.ts:
// key 'drive:built', kind 'note', the system's name, title 'JUMP DRIVE BUILT',
// body `built in <system> · range <round(jumpRangeLy)> ly`). A finish that
// comes back only through the WAL (onPaid copied it before the tab died) must
// recreate it in mergeCritical, as the beacon's note is — once, never a second.
// Assumption: on the merged save the note names `player.system.name` and the
// merged ship's range (a stranded ship's built drive: JUMP_DRIVE_RANGE_LY).
// -----------------------------------------------------------------------------

describe('mergeCritical — a JUMP DRIVE finished in the WAL gets its logbook note (final review M2)', () => {
  /** A stranded ship (no inherited drive) with the JUMP DRIVE's parts in the hold. */
  function stranded(): Save3 {
    const s = s3({ parts: { frame: 6, coil: 4, circuit: 4 } });
    s.ship.inheritedDrive = false;
    return s;
  }
  const notes = (s: Save, key: string) => s.log.entries.filter((e) => e.key === key);
  const NOTE_BODY = (system: string): string[] => [`built in ${system} · range ${Math.round(JUMP_DRIVE_RANGE_LY)} ly`];

  it('Given a stranded ship and a JUMP DRIVE start + finish only in the WAL, When the game boots, Then the drive is installed and the logbook holds one drive:built note as the live path writes it', async () => {
    const s = stranded();
    expect(notes(asSave(s), 'drive:built'), 'precondition: no note yet').toHaveLength(0);
    wal.appendCritical(start(16, 'jump-drive'), s.saveId);
    wal.appendCritical(finish(17, 'jump-drive'), s.saveId);
    const r = await loadForBoot(await storeWith(s), wal);
    expect(ship3(r.save).installed['jump-drive']).toBe(1);
    const got = notes(r.save!, 'drive:built');
    expect(got).toHaveLength(1);
    const system = r.save!.player.system.name;
    expect(got[0]).toMatchObject({ key: 'drive:built', kind: 'note', system, title: 'JUMP DRIVE BUILT', body: NOTE_BODY(system) });
    expectValid(r.save);
  });

  it('Given a save that already holds a drive:built note, When a WAL JUMP DRIVE finish is merged, Then there is still exactly one drive:built note', () => {
    const s = stranded();
    s.ship.parts = { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 };
    s.ship.builds = [{ recipe: 'jump-drive', remainingS: 30 }];
    const system = s.player.system.name;
    s.log.entries.push({ key: 'drive:built', kind: 'note', at: s.log.time, system, title: 'JUMP DRIVE BUILT', body: NOTE_BODY(system), visits: 1 } as Save['log']['entries'][number]);
    const out = mergeCritical(asSave(s), [finish(17, 'jump-drive')]);
    expect(ship3(out).installed['jump-drive'], 'precondition: the finish was applied').toBe(1);
    expect(notes(out, 'drive:built')).toHaveLength(1);
  });

  it('Given a FRAME start + finish in the WAL, When merged, Then no drive:built note is written — lock', () => {
    const out = mergeCritical(asSave(s3()), [start(16, 'frame'), finish(17, 'frame')]);
    expect(notes(out, 'drive:built')).toHaveLength(0);
  });
});

// -----------------------------------------------------------------------------

type Tagged = { snapshot: unknown; critical: Array<{ e: ActionEntry; by: number | null }>; newer?: unknown };
const readTagged = (w: Wal): Tagged => w.readTagged() as unknown as Tagged;

function newerOf(w: Wal): boolean {
  const n = readTagged(w).newer;
  if (typeof n !== 'boolean') throw new Error('Wal.readTagged() has no `newer` yet');
  return n;
}

/** A snapshot written by a build that knows format 7. */
function plantNewerSnapshot(): string {
  const future = { ...s3({ revision: 20 }), format: 7, hull: { paint: 'red' } };
  storage.setItem(WAL_SNAPSHOT_KEY, JSON.stringify(future));
  storage.setItem(WAL_SNAPSHOT_REV_KEY, '20');
  return storage.getItem(WAL_SNAPSHOT_KEY)!;
}

/** Entries as a newer build wrote them: raw, past appendCritical's check. */
function plantEntries(items: Array<{ e: unknown; by: number | null; saveId: string | null }>): void {
  storage.setItem(WAL_KEY, JSON.stringify({ v: 1, critical: items }));
}

const SAVE_ID = (v2golden as { saveId: string }).saveId;
const PROBE = { seq: 20, source: 'probe', payload: { orbit: 3 }, ...at };
const WELD = {
  seq: 20,
  source: 'cargo',
  payload: { action: { kind: 'weld' }, result: { ok: true, kgIn: 0, kgOut: 0, fuelKg: 0, restoredFrac: 0 } },
  ...at,
};
const BUILD_WELD = { seq: 20, source: 'build', payload: { action: { kind: 'weld', recipe: 'frame' }, result: { ok: true, partsOut: 0, kgOut: 0 } }, ...at };

/** A save that covers seq ≤ 30 (so a careless markCovered would tag the seq-20 entry). */
function covering(revision = 12): Save {
  const s = s3({ revision });
  s.actions.push(thrust(30));
  return asSave(s);
}

describe('wal — a snapshot from a newer build (Review Focus 8)', () => {
  it('Given a WAL snapshot claiming format 7, When read, Then newer is true and there is no snapshot to load', () => {
    plantNewerSnapshot();
    expect(newerOf(wal)).toBe(true);
    expect(readTagged(wal).snapshot).toBeNull();
  });

  it('Given a format 7 snapshot at revision 20, When a save of revision 999 is written, Then writeSnapshot answers false and the key’s bytes are unchanged', () => {
    const bytes = plantNewerSnapshot();
    expect(wal.writeSnapshot(covering(999))).toBe(false);
    expect(storage.getItem(WAL_SNAPSHOT_KEY)).toBe(bytes);
  });

  it('Given a format 7 snapshot, When clear(999) and then reset(), Then the snapshot key’s bytes are unchanged after each', () => {
    const bytes = plantNewerSnapshot();
    wal.clear(999);
    expect(storage.getItem(WAL_SNAPSHOT_KEY)).toBe(bytes);
    wal.reset();
    expect(storage.getItem(WAL_SNAPSHOT_KEY)).toBe(bytes);
    expect(newerOf(wal)).toBe(true);
  });

  it('Given a format 7 WAL snapshot and a valid save in the store, When the game boots, Then the stored save is continued and the notice is SAVE_NEWER_TEXT', async () => {
    plantNewerSnapshot();
    const r = await loadForBoot(await storeWith(s3()), wal);
    expect(r.save?.revision).toBe(12);
    expect(r.notice).toBe(SAVE_NEWER_TEXT);
  });

  it('Given a valid format 6 WAL snapshot and only known entries, When read, Then newer is false', () => {
    expect(wal.writeSnapshot(asSave(s3()))).toBe(true);
    expect(wal.appendCritical(start(16, 'frame'), SAVE_ID)).toBe(true);
    expect(newerOf(wal)).toBe(false);
  });
});

describe('wal — an entry of a kind this build does not know (Review Focus 8)', () => {
  for (const [name, e] of [
    ["source 'probe'", PROBE],
    ["payload.action.kind 'weld' (cargo)", WELD],
    ["payload.action.kind 'weld' (build)", BUILD_WELD],
  ] as const) {
    it(`Given a WAL entry with ${name}, When read, Then newer is true and the entry is not handed out`, () => {
      plantEntries([{ e, by: null, saveId: SAVE_ID }]);
      expect(newerOf(wal)).toBe(true);
      expect(readTagged(wal).critical).toEqual([]);
    });

    it(`Given a WAL entry with ${name}, When a save covering its seq is marked and then cleared, Then the entries key’s bytes are unchanged`, () => {
      plantEntries([{ e, by: null, saveId: SAVE_ID }]);
      const bytes = storage.getItem(WAL_KEY);
      wal.markCovered(covering(12));
      expect(storage.getItem(WAL_KEY)).toBe(bytes);
      wal.clear(999);
      expect(storage.getItem(WAL_KEY)).toBe(bytes);
      expect(wal.writeSnapshot(covering(13))).toBe(true);
      expect(storage.getItem(WAL_KEY)).toBe(bytes);
    });

    it(`Given a WAL entry with ${name} and a store save of its game, When the game boots, Then it is not applied and the notice is SAVE_NEWER_TEXT`, async () => {
      plantEntries([{ e, by: null, saveId: SAVE_ID }]);
      const r = await loadForBoot(await storeWith(s3()), wal);
      expect(r.notice).toBe(SAVE_NEWER_TEXT);
      expect(r.save?.actions.some((a) => a.seq === 20)).toBe(false);
      expect(r.walApplied).toBe(false);
    });
  }

  it('Given an unknown entry beside a valid jettison (seq 21), When booted, Then the jettison is applied as today (250 kg metal less) and the unknown one is not', async () => {
    plantEntries([
      { e: PROBE, by: null, saveId: SAVE_ID },
      { e: jettison(21, 250), by: null, saveId: SAVE_ID },
    ]);
    const r = await loadForBoot(await storeWith(s3()), wal);
    expect(r.notice).toBe(SAVE_NEWER_TEXT);
    expect(ship3(r.save).cargo.metal).toBe(1_810.5 - 250);
    expect(r.save!.actions.map((a) => a.seq)).toContain(21);
    expect(r.save!.actions.map((a) => a.seq)).not.toContain(20);
  });

  it('Given an unknown entry beside a valid one, When a covering save is marked and cleared, Then the valid one is tagged and cleared as today and the unknown one stays exactly as it was', () => {
    plantEntries([
      { e: PROBE, by: null, saveId: SAVE_ID },
      { e: thrust(21), by: null, saveId: SAVE_ID },
    ]);
    const unknownItem = JSON.parse(storage.getItem(WAL_KEY)!).critical[0];
    expect(wal.markCovered(covering(12))).toBe(true);
    const tagged = JSON.parse(storage.getItem(WAL_KEY)!).critical as Array<{ e: { seq: number; source: string }; by: number | null }>;
    expect(tagged.find((c) => c.e.source === 'thrust')!.by).toBe(12);
    expect(tagged.find((c) => c.e.source === 'probe')).toEqual(unknownItem);
    wal.clear(12);
    const left = JSON.parse(storage.getItem(WAL_KEY)!).critical;
    expect(left).toEqual([unknownItem]);
  });

  it('Given a WAL entry of a known source with a bad value (a mine of -5 kg), When read, Then it is dropped as today and newer is false', () => {
    const bad = {
      seq: 22,
      source: 'cargo',
      payload: { action: { kind: 'mine', asteroidId: 'ast:gx-a:0:0', resource: 'ice', kg: -5 }, result: { ok: true, kgIn: -5, kgOut: 0, fuelKg: 0, restoredFrac: 0 } },
      ...at,
    };
    plantEntries([{ e: bad, by: null, saveId: SAVE_ID }]);
    expect(readTagged(wal).critical).toEqual([]);
    expect(newerOf(wal)).toBe(false);
  });
});
