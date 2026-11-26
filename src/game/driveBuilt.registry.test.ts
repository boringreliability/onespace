/**
 * v5 sub-plan 1, Task 6 (phase A) — the first jump drive goes in the logbook.
 *
 * registry.ts, on `build:finished` for `jump-drive`, writes (with `upsert`):
 *   { key: 'drive:built', kind: 'note', title: 'JUMP DRIVE BUILT',
 *     body: ['built in <system> · range <n> ly'] }
 *
 * registry.ts is the async boot and does not run in node, so the wiring is
 * read as text (as Printer.registry.test.ts, bootSync.test.ts and
 * continueGame.round1.test.ts do). What the logbook does with that entry is
 * run on a real ShipLog: two `build:finished` events still give one entry
 * (a lock on `upsert`, which for a key outside `scan:ast:` is `record`).
 * That the ship has a jump drive after the build is locked by
 * Printer.test.ts:435 and Printer.universe.test.ts:133 (Task 4).
 *
 * Also (source): registry passes `universe.ship` to `pilot.attachJump`.
 *
 * Assumption for the owner: the entry is written on every `build:finished`
 * for `jump-drive`, without asking whether the ship already had an inherited
 * drive (the printer refuses that build with `cap`, Printer.test.ts:234, so
 * the case does not arise; if it did, `upsert` would still keep one entry).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import { ShipLog } from './Log';

const src = readFileSync(fileURLToPath(new URL('./registry.ts', import.meta.url)), 'utf8');

/** The `bus.on('build:finished', …)` call in registry.ts, parentheses balanced. */
function buildFinishedHandler(): string {
  const at = src.search(/bus\.on\(\s*'build:finished'/);
  if (at < 0) return '';
  let depth = 0;
  for (let i = src.indexOf('(', at); i < src.length; i++) {
    const c = src[i];
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return src.slice(at, i + 1);
  }
  return src.slice(at);
}

describe('registry.ts logs the first jump drive (source)', () => {
  const h = buildFinishedHandler();

  it("Given registry.ts, Then it listens to 'build:finished'", () => {
    expect(h).not.toBe('');
  });

  it("Given that listener, Then it acts on recipe 'jump-drive' and writes with shipLog.upsert", () => {
    expect(h).toMatch(/'jump-drive'/);
    expect(h).toMatch(/shipLog\.upsert\(/);
  });

  it("Given that listener, Then the entry is key 'drive:built', kind 'note', title 'JUMP DRIVE BUILT'", () => {
    expect(h).toMatch(/key:\s*'drive:built'/);
    expect(h).toMatch(/kind:\s*'note'/);
    expect(h).toMatch(/title:\s*'JUMP DRIVE BUILT'/);
  });

  it('Given that listener, Then the body is one line `built in <system> · range <n> ly`, n read from the ship (jumpRangeLy)', () => {
    expect(h).toMatch(/body:\s*\[\s*`built in \$\{[^`]+\} · range \$\{[^`]*jumpRangeLy[^`]*\} ly`\s*\]/);
  });
});

describe('registry.ts hands J the ship (source)', () => {
  it("Given registry.ts, Then pilot.attachJump gets the universe's ship as its third argument, so J asks the real fit", () => {
    expect(src).toMatch(/pilot\.attachJump\(\s*map\.ui\s*,\s*warp\s*,\s*universe\.ship\s*\)/);
  });
});

// -----------------------------------------------------------------------------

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

const lines: string[] = [];
const offs: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  lines.length = 0;
  offs.push(bus.on('log', (e) => lines.push(e.text)));
});
afterEach(() => {
  while (offs.length) offs.pop()!();
  vi.unstubAllGlobals();
});

const ENTRY = {
  key: 'drive:built',
  kind: 'note' as const,
  system: 'Fyss',
  title: 'JUMP DRIVE BUILT',
  body: ['built in Fyss · range 15 ly'],
};

describe('the logbook keeps one drive:built entry (real ShipLog — lock)', () => {
  it('Given the entry upserted once, Then the log holds it once, as a note, and announces it once', () => {
    const log = new ShipLog();
    log.upsert(ENTRY);
    const e = log.all().filter((x) => x.key === 'drive:built');
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: 'note', title: 'JUMP DRIVE BUILT', body: ['built in Fyss · range 15 ly'] });
    expect(lines).toEqual(['LOGGED — JUMP DRIVE BUILT']);
  });

  it('Given two build:finished events for the drive (the entry upserted twice), Then there is still one entry and one announcement', () => {
    const log = new ShipLog();
    log.upsert(ENTRY);
    log.upsert(ENTRY);
    expect(log.all().filter((x) => x.key === 'drive:built')).toHaveLength(1);
    expect(lines.filter((t) => t === 'LOGGED — JUMP DRIVE BUILT')).toHaveLength(1);
  });
});
