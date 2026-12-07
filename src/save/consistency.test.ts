/**
 * v5 sub-plan 1, Task 5 (phase A) — a save whose ship does not hang together
 * is refused (Review Focus 5; the server answers 400 invalid-save).
 *
 * `shipConsistencyIssues(ship)` (src/save/consistency.ts) lists what is wrong;
 * `SaveV3Schema`'s superRefine calls it, so `migrate` says `invalid`. The rules
 * (the brief, plus the notes from the Task 2 and Task 4 reviews):
 *   - installed ≤ the recipe's cap, per thing (1e305 included: ShipState has
 *     no upper bound of its own, so the schema is where it is capped);
 *   - an inherited drive ⇒ no jump drive installed;
 *   - builds.length ≤ shipStats(installed, inheritedDrive).printers;
 *   - each remainingS ≤ its recipe's seconds;
 *   - installed + in progress ≤ the cap, per thing.
 * It never asks how something was acquired (D43): a part, a thing or a build
 * nobody paid for in the log is not its business.
 *
 * Assumption (phase A, for the owner): an inherited drive and a JUMP DRIVE
 * build in progress is inconsistent too — printRules already treats the
 * inherited drive as the jump drive's cap reached.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { PRINT_IDS } from '@/ship/recipes';
import v2golden from './fixtures/v2-golden.json';
import { migrate } from './migrate';

type Ship3 = Record<string, unknown> & {
  installed: Record<string, number>;
  parts: Record<string, number>;
  inheritedDrive: boolean;
  knownRecipes: string[];
  builds: Array<{ recipe: string; remainingS: number }>;
};
interface Save3 {
  format: number;
  savedAt: Record<string, unknown>;
  ship: Ship3;
  [k: string]: unknown;
}

interface ConsistencyModule {
  shipConsistencyIssues?: (ship: unknown) => string[];
}

let mod: ConsistencyModule = {};

beforeAll(async () => {
  const path = './consistency';
  mod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as ConsistencyModule;
});

function issues(ship: unknown): string[] {
  if (!mod.shipConsistencyIssues) throw new Error('src/save/consistency.ts does not export shipConsistencyIssues yet');
  return mod.shipConsistencyIssues(ship);
}

/** The v2 golden save as format 3: nothing installed, an inherited drive, no parts, no builds. */
function v3(): Save3 {
  const s = structuredClone(v2golden) as unknown as Save3;
  s.format = 3;
  s.savedAt = { ...s.savedAt, playSeconds: 500 };
  s.ship = {
    ...s.ship,
    installed: { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 },
    inheritedDrive: true,
    parts: { frame: 0, circuit: 0, coil: 0 },
    knownRecipes: [...PRINT_IDS],
    builds: [],
  };
  return s;
}

type Case = [string, (s: Save3) => void];

const INCONSISTENT: Case[] = [
  ["installed['cargo-bay']: 3 (cap 2)", (s) => (s.ship.installed['cargo-bay'] = 3)],
  ["installed['printer']: 2 (cap 1)", (s) => (s.ship.installed.printer = 2)],
  ["installed['tank-section']: 1e305 (no bound but the cap)", (s) => (s.ship.installed['tank-section'] = 1e305)],
  ['an inherited drive and one built', (s) => (s.ship.installed['jump-drive'] = 1)],
  ['two builds with one printer', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: 10 }, { recipe: 'coil', remainingS: 10 }])],
  ['remainingS: 61 for a FRAME (60 s)', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: 61 }])],
  ['remainingS: 601 for a JUMP DRIVE (600 s)', (s) => {
    s.ship.inheritedDrive = false;
    s.ship.builds = [{ recipe: 'jump-drive', remainingS: 601 }];
  }],
  ['a drive installed and one in progress', (s) => {
    s.ship.inheritedDrive = false;
    s.ship.installed['jump-drive'] = 1;
    s.ship.builds = [{ recipe: 'jump-drive', remainingS: 100 }];
  }],
  ['two CARGO BAYs installed and one in progress', (s) => {
    s.ship.installed['cargo-bay'] = 2;
    s.ship.builds = [{ recipe: 'cargo-bay', remainingS: 100 }];
  }],
  ['one CARGO BAY installed and two in progress on two printers', (s) => {
    s.ship.installed['cargo-bay'] = 1;
    s.ship.installed.printer = 1;
    s.ship.builds = [{ recipe: 'cargo-bay', remainingS: 100 }, { recipe: 'cargo-bay', remainingS: 50 }];
  }],
  ['an inherited drive and a JUMP DRIVE in progress (assumption)', (s) => (s.ship.builds = [{ recipe: 'jump-drive', remainingS: 100 }])],
  ['three builds with two printers', (s) => {
    s.ship.installed.printer = 1;
    s.ship.builds = [
      { recipe: 'frame', remainingS: 1 },
      { recipe: 'frame', remainingS: 2 },
      { recipe: 'frame', remainingS: 3 },
    ];
  }],
];

const CONSISTENT: Case[] = [
  ['the lift defaults', () => undefined],
  ['two CARGO BAYs and two TANK SECTIONs (at their caps)', (s) => {
    s.ship.installed['cargo-bay'] = 2;
    s.ship.installed['tank-section'] = 2;
  }],
  ['no inherited drive and one built', (s) => {
    s.ship.inheritedDrive = false;
    s.ship.installed['jump-drive'] = 1;
  }],
  ['one build with one printer, remainingS exactly the recipe time', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: 60 }])],
  ['two builds with a PRINTER installed (2 printers)', (s) => {
    s.ship.installed.printer = 1;
    s.ship.builds = [{ recipe: 'frame', remainingS: 0 }, { recipe: 'circuit', remainingS: 90 }];
  }],
  ['one CARGO BAY installed and one in progress (2 = cap)', (s) => {
    s.ship.installed['cargo-bay'] = 1;
    s.ship.builds = [{ recipe: 'cargo-bay', remainingS: 180 }];
  }],
  ['parts and builds nobody paid for in the log (D43: not how it was acquired)', (s) => {
    s.ship.parts = { frame: 9, circuit: 4, coil: 4 };
    s.ship.builds = [{ recipe: 'printer', remainingS: 12.5 }];
    s.ship.knownRecipes = ['frame'];
  }],
];

describe('shipConsistencyIssues — what does not hang together (Review Focus 5)', () => {
  for (const [name, make] of INCONSISTENT) {
    it(`Given a ship with ${name}, When checked, Then there is at least one issue`, () => {
      const s = v3();
      make(s);
      expect(issues(s.ship).length).toBeGreaterThan(0);
    });
  }

  for (const [name, make] of CONSISTENT) {
    it(`Given a ship with ${name}, When checked, Then there are no issues`, () => {
      const s = v3();
      make(s);
      expect(issues(s.ship)).toEqual([]);
    });
  }

  it('Given a ship, When checked, Then the ship is not written to', () => {
    const s = v3();
    s.ship.installed['cargo-bay'] = 3;
    const before = structuredClone(s.ship);
    issues(Object.freeze(s.ship));
    expect(s.ship).toEqual(before);
  });
});

describe('migrate refuses a format 3 save that does not hang together (superRefine)', () => {
  for (const [name, make] of INCONSISTENT) {
    it(`Given a format 3 save with ${name}, When migrated, Then invalid`, () => {
      const s = v3();
      make(s);
      const r = migrate(s);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.reason, r.issues.join('; ')).toBe('invalid');
    });
  }

  for (const [name, make] of CONSISTENT) {
    it(`Given a format 3 save with ${name}, When migrated, Then accepted`, () => {
      const s = v3();
      make(s);
      const r = migrate(s);
      expect(r.ok, r.ok ? '' : `${r.reason}: ${r.issues.join('; ')}`).toBe(true);
    });
  }
});
