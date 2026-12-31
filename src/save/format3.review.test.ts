/**
 * v5 sub-plan 1, Task 5 — three things its review found (fix round 1).
 *
 *   I1  A crash after the beacon (jettison-all) or a cargo cannibalization,
 *       before the next save: the boot merges the WAL and empties the raw
 *       cargo — and must empty the parts with it. The merge wrote the parts
 *       back only when a build entry was merged, so the save's FRAMEs came
 *       back: parts doubled, and the cannibalization's fuel paid out as well.
 *   M1  A WAL snapshot from a newer build stops this build from writing its
 *       own snapshot — but must not stop it from tagging its own entries as
 *       covered once a save holds them. Untagged, they are never cleared and
 *       the WAL key grows towards the storage quota.
 *   M2  readDigest gives zeros only for a missing `buildSpentKg` (a row from
 *       before format 3). A stored digest whose older fields are missing or
 *       not numbers is not read as zeros — that would charge the chosen save
 *       the unchosen's whole loss and every emergency use. It reads as null:
 *       no base, as when no row is found.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRINT_IDS } from '@/ship/recipes';
import { mergeCritical } from './bootLoad';
import * as conflictModule from './conflict';
import v2golden from './fixtures/v2-golden.json';
import { migrate } from './migrate';
import type { ActionEntry, Save } from './schema';
import { WAL_KEY, WAL_SNAPSHOT_KEY, WAL_SNAPSHOT_REV_KEY, createWal, type Wal } from './wal';

const WALL = 1_800_000_000_000;
const at = { wallMs: 1762894760000, orbitSeconds: 8995 };
const SAVE_ID = (v2golden as { saveId: string }).saveId;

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
  propellant: { massKg: number; capacityLossFrac: number };
  cargo: Record<string, number>;
  installed: Record<string, number>;
  parts: Record<string, number>;
  inheritedDrive: boolean;
  knownRecipes: string[];
  builds: Array<{ recipe: string; remainingS: number }>;
  [k: string]: unknown;
}

/** The v2 golden save (rev 12, seq ≤ 15, raw cargo 4 000 kg) as format 6, the current one, with parts. */
function s3(parts: Record<string, number> = {}, revision = 12): Save {
  const s = structuredClone(v2golden) as unknown as { format: number; revision: number; savedAt: Record<string, number>; ship: Ship3; world: object; actions: ActionEntry[] };
  s.format = 6;
  s.revision = revision;
  s.savedAt = { ...s.savedAt, playSeconds: 2_000 };
  s.ship = {
    ...s.ship,
    installed: { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 },
    inheritedDrive: true,
    parts: { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0, ...parts },
    knownRecipes: [...PRINT_IDS],
    builds: [],
  };
  s.world = { ...s.world, sites: [], drones: [] };
  const p = s as unknown as { player: object };
  p.player = { ...p.player, known: { systems: [], scanned: [], landed: [] } };
  return s as unknown as Save;
}

const ship3 = (s: Save): Ship3 => s.ship as unknown as Ship3;
const RAW_KG = 1_570 + 1_810.5 + 595 + 24.5;

function cargoEntry(seq: number, kind: 'jettison-all' | 'cannibalize-cargo', kgOut: number, fuelKg: number): ActionEntry {
  return {
    seq,
    source: 'cargo',
    payload: { action: { kind }, result: { ok: true, kgIn: 0, kgOut, fuelKg, restoredFrac: 0 } },
    ...at,
  } as unknown as ActionEntry;
}
const thrust = (seq: number): ActionEntry => ({ seq, source: 'thrust', payload: { kg: 1 }, ...at }) as ActionEntry;

function expectValidV4(s: Save): void {
  const r = migrate(JSON.parse(JSON.stringify(s)));
  expect(r.ok, r.ok ? '' : `${r.reason}: ${r.issues.join('; ')}`).toBe(true);
}

// -----------------------------------------------------------------------------

describe('mergeCritical — the hold emptied in the WAL empties the parts too (I1)', () => {
  it('Given a save with 2 FRAMEs and the beacon’s jettison-all in the WAL (no build entry), When merged, Then no raw cargo and no parts', () => {
    const out = mergeCritical(s3({ frame: 2 }), [cargoEntry(16, 'jettison-all', RAW_KG + 800, 0)]);
    expect(ship3(out).cargo).toEqual({ ice: 0, metal: 0, silicate: 0, rare: 0 });
    expect(ship3(out).parts).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
    expectValidV4(out);
  });

  it('Given a save with 2 FRAMEs and a COIL and a cargo cannibalization in the WAL (no build entry), When merged, Then no raw cargo and no parts, and the fuel is paid once', () => {
    const s = s3({ frame: 2, coil: 1 });
    const tankBefore = ship3(s).propellant.massKg;
    const out = mergeCritical(s, [cargoEntry(16, 'cannibalize-cargo', RAW_KG + 1_140, 600)]);
    expect(ship3(out).cargo).toEqual({ ice: 0, metal: 0, silicate: 0, rare: 0 });
    expect(ship3(out).parts).toEqual({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(ship3(out).propellant.massKg).toBe(tankBefore + 600);
    expectValidV4(out);
  });

  it('Given a save with 2 FRAMEs and only a thrust entry in the WAL, When merged, Then the FRAMEs are still there (lock)', () => {
    const out = mergeCritical(s3({ frame: 2 }), [thrust(16)]);
    expect(ship3(out).parts).toEqual({ frame: 2, circuit: 0, coil: 0, core: 0, drone: 0 });
  });
});

// -----------------------------------------------------------------------------

/** A snapshot written by a build that knows format 7, at revision 20. */
function plantNewerSnapshot(): string {
  const future = { ...(s3({}, 20) as unknown as Record<string, unknown>), format: 7, hull: { paint: 'red' } };
  storage.setItem(WAL_SNAPSHOT_KEY, JSON.stringify(future));
  storage.setItem(WAL_SNAPSHOT_REV_KEY, '20');
  return storage.getItem(WAL_SNAPSHOT_KEY)!;
}

/** A save of this build at `revision` that holds every entry up to seq 30. */
function covering(revision: number): Save {
  const s = s3({}, revision);
  s.actions.push(thrust(30));
  return s;
}

const PROBE = { seq: 25, source: 'probe', payload: { orbit: 3 }, ...at };

function entriesInWal(): Array<{ e: { seq: number; source: string }; by: number | null }> {
  const raw = storage.getItem(WAL_KEY);
  if (raw === null) return [];
  return (JSON.parse(raw) as { critical: Array<{ e: { seq: number; source: string }; by: number | null }> }).critical;
}

describe('wal — this build’s own entries are cleared beside a newer build’s snapshot (M1)', () => {
  it('Given a format 7 snapshot at revision 20 and this build’s entry at seq 16, When a save of revision 14 holding it is written (writeSnapshot refuses, markCovered, clear(14)), Then the entry is gone and the snapshot’s bytes are unchanged', () => {
    const bytes = plantNewerSnapshot();
    expect(wal.appendCritical(thrust(16), SAVE_ID)).toBe(true);
    const save = covering(14);
    expect(wal.writeSnapshot(save)).toBe(false);
    expect(wal.markCovered(save)).toBe(true);
    wal.clear(14);
    expect(entriesInWal().map((c) => c.e.seq)).toEqual([]);
    expect(storage.getItem(WAL_SNAPSHOT_KEY)).toBe(bytes);
  });

  it('Given the same and a newer build’s entry (source drone) beside it, When the save is written and cleared, Then only the newer build’s entry is left, untagged', () => {
    plantNewerSnapshot();
    storage.setItem(WAL_KEY, JSON.stringify({ v: 1, critical: [{ e: PROBE, by: null, saveId: SAVE_ID }] }));
    expect(wal.appendCritical(thrust(16), SAVE_ID)).toBe(true);
    const save = covering(14);
    wal.writeSnapshot(save);
    wal.markCovered(save);
    wal.clear(14);
    const left = entriesInWal();
    expect(left.map((c) => c.e.source)).toEqual(['probe']);
    expect(left[0]!.by).toBeNull();
  });

  it('Given a format 7 snapshot and this build’s entry at seq 16, When writeSnapshot refuses and nothing else is done, Then the entry is still there (nothing is cleared without a save holding it — lock)', () => {
    plantNewerSnapshot();
    wal.appendCritical(thrust(16), SAVE_ID);
    wal.clear(14);
    expect(entriesInWal().map((c) => c.e.seq)).toEqual([16]);
  });
});

// -----------------------------------------------------------------------------

type Digest = {
  tankKg: number;
  capacityLossFrac: number;
  cargo: Record<string, number>;
  emergencyTimesUsed: number;
  buildSpentKg: Record<string, number>;
};
const readDigest = (raw: unknown): Digest | null => (conflictModule as unknown as { readDigest: (r: unknown) => Digest | null }).readDigest(raw);

const OLD: Omit<Digest, 'buildSpentKg'> = {
  tankKg: 14_250.5,
  capacityLossFrac: 0.1,
  cargo: { ice: 1_570, metal: 1_810.5, silicate: 595, rare: 24.5 },
  emergencyTimesUsed: 1,
};

describe('readDigest — only buildSpentKg may be missing (M2)', () => {
  for (const [name, raw] of [
    ['an empty object', {}],
    ['null', null],
    ['a string', 'digest'],
    ['no tankKg', { ...OLD, tankKg: undefined }],
    ['capacityLossFrac as a string', { ...OLD, capacityLossFrac: '0.1' }],
    ['no cargo', { ...OLD, cargo: undefined }],
    ['cargo without metal', { ...OLD, cargo: { ice: 1_570, silicate: 595, rare: 24.5 } }],
    ['emergencyTimesUsed NaN', { ...OLD, emergencyTimesUsed: Number.NaN }],
  ] as ReadonlyArray<[string, unknown]>) {
    it(`Given a stored digest with ${name}, When read, Then it is null (no base), not zeros`, () => {
      expect(readDigest(raw)).toBeNull();
    });
  }

  it('Given a stored digest from before format 3 (every older field, no buildSpentKg), When read, Then buildSpentKg is zeros and the rest is kept (lock)', () => {
    expect(readDigest(structuredClone(OLD))).toEqual({ ...OLD, buildSpentKg: { ice: 0, metal: 0, silicate: 0, rare: 0 } });
  });
});
