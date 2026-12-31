/**
 * v5 sub-plan 1, Task 5 (phase A) — the conflict rule with building
 * (Review Focus 6: the unchosen device started or finished a build; the chosen
 * device's hold, parts and things are untouched by it).
 *
 *  - `ShipDigest` gains `buildSpentKg: Record<Resource, number>` — the raw
 *    resources the save's own log paid for builds (a replay of
 *    `save.actions`, a checkpoint's `build.spentKg` included).
 *  - `resolveSameGame`: the loss per resource is
 *      max(0, (base.cargo[r] − u.cargo[r]) − max(0, u.buildSpentKg[r] − base.buildSpentKg[r]))
 *    — what the unchosen paid into a build is not a loss the chosen must
 *    carry (the build is the unchosen's, and it is not kept). The chosen's
 *    `parts`, `installed`, `builds` and `knownRecipes` are untouched; the rest
 *    as today; the result is checked with SaveV6Schema.
 *  - `readDigest(raw)`: a digest as stored in `save_revisions` (a row from
 *    before format 3 has no `buildSpentKg`) — a missing field reads as zeros.
 *  - `cardSummary.cargoKg` counts the parts (FRAME 400, CIRCUIT 320, COIL 340).
 *
 * A jettison-all or cargo cannibalization's kgOut is the whole hold's kg,
 * parts included; the loss arithmetic reads the hold, never that kgOut.
 */

import { describe, expect, it } from 'vitest';

import { PRINT_IDS } from '@/ship/recipes';
import * as conflictModule from './conflict';
import { cardSummary, resolveSameGame, shipDigest, type ShipDigest } from './conflict';
import v2golden from './fixtures/v2-golden.json';
import type { ActionEntry, Save } from './schema';
import { knownInFixture } from './testing/currentSave';

type Res = 'ice' | 'metal' | 'silicate' | 'rare';
const ZERO_RES = { ice: 0, metal: 0, silicate: 0, rare: 0 };

interface Ship3 {
  cargo: Record<Res, number>;
  installed: Record<string, number>;
  parts: Record<string, number>;
  inheritedDrive: boolean;
  knownRecipes: string[];
  builds: Array<{ recipe: string; remainingS: number }>;
  [k: string]: unknown;
}
type Digest3 = ShipDigest & { buildSpentKg?: Record<Res, number> };

const ship3 = (s: Save): Ship3 => s.ship as unknown as Ship3;
const at = { wallMs: 1762894760000, orbitSeconds: 8995 };

/** The shared base: the v2 golden save as format 6 (the current one), metal 2 000, empty otherwise; its own log only. */
function base(): Save {
  const s = structuredClone(v2golden) as unknown as Record<string, unknown> & { savedAt: object; ship: Record<string, unknown>; world: object };
  s.format = 6;
  s.player = { ...(s.player as object), known: knownInFixture() };
  s.revision = 5;
  s.savedAt = { ...s.savedAt, playSeconds: 2_000 };
  s.ship = {
    ...s.ship,
    cargo: { ...ZERO_RES, metal: 2_000 },
    installed: { 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 },
    inheritedDrive: true,
    parts: { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 },
    knownRecipes: [...PRINT_IDS],
    builds: [],
  };
  s.world = { ...s.world, sites: [], drones: [] };
  return s as unknown as Save;
}

let seq = 100;
function entry(source: string, payload: unknown): ActionEntry {
  seq += 1;
  return { seq, source, payload, ...at } as unknown as ActionEntry;
}
const buildStart = (recipe: string) => entry('build', { action: { kind: 'build-start', recipe }, result: { ok: true, partsOut: 0, kgOut: 0 } });
const buildFinish = (recipe: string) => entry('build', { action: { kind: 'build-finish', recipe }, result: { ok: true, partsOut: 0, kgOut: 0 } });
const jettison = (resource: Res, kg: number) =>
  entry('cargo', { action: { kind: 'jettison', resource, kg }, result: { ok: true, kgIn: 0, kgOut: kg, fuelKg: 0, restoredFrac: 0 } });

/** A device's save: the base moved on by `revision`, with `then` done on it. */
function branch(revision: number, then: (s: Save, ship: Ship3) => void): Save {
  const s = base();
  s.revision = revision;
  then(s, ship3(s));
  return s;
}

function digestOf(s: Save): Digest3 {
  const d = shipDigest(s) as Digest3;
  if (d.buildSpentKg === undefined) throw new Error('ShipDigest has no buildSpentKg yet');
  return d;
}

/** The unchosen started a FRAME (400 metal) and it is still running. */
const unchosenBuilding = (): Save =>
  branch(7, (s, sh) => {
    sh.cargo.metal -= 400;
    sh.builds = [{ recipe: 'frame', remainingS: 30 }];
    s.actions.push(buildStart('frame'));
  });

/** The unchosen started a FRAME (400 metal) and it finished: 1 FRAME in its hold. */
const unchosenBuilt = (): Save =>
  branch(7, (s, sh) => {
    sh.cargo.metal -= 400;
    sh.parts.frame = 1;
    s.actions.push(buildStart('frame'), buildFinish('frame'));
  });

/** The chosen: the base moved on without building. */
const chosenPlain = (): Save => branch(6, () => undefined);

describe('shipDigest and readDigest — buildSpentKg', () => {
  it('Given a save whose log started a FRAME and a CIRCUIT, When digested, Then buildSpentKg is their raw price (400 metal; 300 silicate + 20 rare)', () => {
    const s = branch(6, (sv) => sv.actions.push(buildStart('frame'), buildStart('circuit')));
    expect(digestOf(s).buildSpentKg).toEqual({ ice: 0, metal: 400, silicate: 300, rare: 20 });
  });

  it('Given a save with no build in its log, When digested, Then buildSpentKg is all zeros and the rest is as today', () => {
    const d = digestOf(base());
    expect(d.buildSpentKg).toEqual(ZERO_RES);
    expect(d.cargo).toEqual({ ...ZERO_RES, metal: 2_000 });
  });

  it('Given a stored digest from before format 3 (no buildSpentKg), When read with readDigest, Then buildSpentKg is zeros and every other field is kept', () => {
    const readDigest = (conflictModule as unknown as { readDigest?: (raw: unknown) => Digest3 }).readDigest;
    if (!readDigest) throw new Error('src/save/conflict.ts does not export readDigest yet');
    const old = { tankKg: 12_000, capacityLossFrac: 0.1, cargo: { ice: 1, metal: 2, silicate: 3, rare: 4 }, emergencyTimesUsed: 2 };
    expect(readDigest(structuredClone(old))).toEqual({ ...old, buildSpentKg: ZERO_RES });
    const now = { ...old, buildSpentKg: { ice: 0, metal: 400, silicate: 0, rare: 0 } };
    expect(readDigest(structuredClone(now))).toEqual(now);
  });
});

describe('resolveSameGame — the unchosen device built (Review Focus 6)', () => {
  for (const [name, unchosen] of [
    ['a FRAME still in progress', unchosenBuilding],
    ['a FRAME finished', unchosenBuilt],
  ] as const) {
    it(`Given the unchosen paid 400 metal for ${name}, When resolved, Then the chosen’s metal, parts, things, builds and known recipes are unchanged`, () => {
      const chosen = chosenPlain();
      const before = structuredClone(ship3(chosen));
      const out = resolveSameGame(chosen, unchosen(), digestOf(base()));
      const sh = ship3(out);
      expect(sh.cargo).toEqual(before.cargo);
      expect(sh.parts).toEqual(before.parts);
      expect(sh.installed).toEqual(before.installed);
      expect(sh.builds).toEqual(before.builds);
      expect(sh.knownRecipes).toEqual(before.knownRecipes);
      expect(sh.inheritedDrive).toBe(before.inheritedDrive);
    });
  }

  it('Given the unchosen paid 400 metal for a FRAME and jettisoned 250 metal, When resolved, Then the chosen loses 250 metal (only the jettison)', () => {
    const unchosen = branch(7, (s, sh) => {
      sh.cargo.metal -= 650;
      sh.builds = [{ recipe: 'frame', remainingS: 30 }];
      s.actions.push(buildStart('frame'), jettison('metal', 250));
    });
    const out = resolveSameGame(chosenPlain(), unchosen, digestOf(base()));
    expect(ship3(out).cargo.metal).toBe(2_000 - 250);
  });

  it('Given the chosen device has its own build running and parts in its hold, When resolved against an unchosen that built, Then the chosen keeps its build and parts', () => {
    const chosen = branch(6, (s, sh) => {
      sh.cargo.metal -= 800;
      sh.parts.frame = 1;
      sh.builds = [{ recipe: 'frame', remainingS: 20 }];
      s.actions.push(buildStart('frame'), buildFinish('frame'), buildStart('frame'));
    });
    const out = resolveSameGame(chosen, unchosenBuilt(), digestOf(base()));
    const sh = ship3(out);
    expect(sh.builds).toEqual([{ recipe: 'frame', remainingS: 20 }]);
    expect(sh.parts.frame).toBe(1);
    expect(sh.cargo.metal).toBe(1_200);
  });

  it('Given the unchosen built AND used the beacon and cannibalized the tank, When resolved, Then the emergency count and the capacity loss and tank fall are carried over as today', () => {
    const unchosen = branch(7, (s, sh) => {
      sh.cargo.metal -= 400;
      sh.builds = [{ recipe: 'frame', remainingS: 30 }];
      sh.emergencyTimesUsed = (sh.emergencyTimesUsed as number) + 2;
      (sh.propellant as { massKg: number; capacityLossFrac: number }).massKg -= 3_000;
      (sh.propellant as { massKg: number; capacityLossFrac: number }).capacityLossFrac += 0.06;
      s.actions.push(buildStart('frame'));
    });
    const chosen = chosenPlain();
    const c0 = structuredClone(chosen.ship);
    const out = resolveSameGame(chosen, unchosen, digestOf(base()));
    expect(out.ship.emergencyTimesUsed).toBe(c0.emergencyTimesUsed + 2);
    expect(out.ship.propellant.massKg).toBe(c0.propellant.massKg - 3_000);
    expect(out.ship.propellant.capacityLossFrac).toBeCloseTo(c0.propellant.capacityLossFrac + 0.06, 12);
    expect(ship3(out).cargo.metal).toBe(2_000);
  });

  it('Given the unchosen cannibalized a hold of 2 FRAMEs and 500 metal (kgOut 1 300, parts included), When resolved, Then the chosen loses exactly the 500 metal its hold-digest fell — never the parts’ kg — and keeps its own parts', () => {
    const chosen = branch(6, (_s, sh) => {
      sh.parts.frame = 2;
    });
    const unchosen = branch(7, (s, sh) => {
      sh.cargo.metal = 1_500;
      sh.emergencyTimesUsed = (sh.emergencyTimesUsed as number) + 1;
      s.actions.push(
        entry('cargo', { action: { kind: 'cannibalize-cargo' }, result: { ok: true, kgIn: 0, kgOut: 1_300, fuelKg: 600, restoredFrac: 0 } }),
        entry('emergency', { kind: 'cannibalize-cargo' }),
      );
    });
    const b = digestOf(base());
    const out = resolveSameGame(chosen, unchosen, b);
    expect(ship3(out).cargo.metal).toBe(1_500);
    expect(ship3(out).parts.frame).toBe(2);
    expect(out.ship.emergencyTimesUsed).toBe(chosen.ship.emergencyTimesUsed + 1);
  });

  it('Given a base digest read from a row without buildSpentKg (zeros) and an unchosen whose log paid 400 for a FRAME, When resolved, Then the chosen’s metal is unchanged', () => {
    const old = digestOf(base()) as Partial<Digest3>;
    delete old.buildSpentKg;
    const readDigest = (conflictModule as unknown as { readDigest?: (raw: unknown) => ShipDigest }).readDigest;
    if (!readDigest) throw new Error('src/save/conflict.ts does not export readDigest yet');
    const out = resolveSameGame(chosenPlain(), unchosenBuilding(), readDigest(old));
    expect(ship3(out).cargo.metal).toBe(2_000);
  });

  it('Given any resolved result with builds on both sides, Then it is a valid format 6 save (SaveV6Schema)', async () => {
    const schema = (await import('./schema')) as unknown as Record<string, { safeParse(x: unknown): { success: boolean } } | undefined>;
    const v4 = schema.SaveV6Schema;
    if (!v4) throw new Error('src/save/schema.ts does not export SaveV6Schema yet');
    const chosen = branch(6, (s, sh) => {
      sh.cargo.metal -= 400;
      sh.builds = [{ recipe: 'frame', remainingS: 20 }];
      s.actions.push(buildStart('frame'));
    });
    const out = resolveSameGame(chosen, unchosenBuilt(), digestOf(base()));
    expect(v4.safeParse(out).success).toBe(true);
  });
});

describe('cardSummary — the hold counts its parts', () => {
  it('Given 1 000 kg of raw resources and 2 FRAMEs, 1 CIRCUIT and 1 COIL in the hold, When summarised, Then cargoKg is 1 000 + 800 + 320 + 340 = 2 460', () => {
    const s = branch(6, (_s, sh) => {
      sh.cargo = { ice: 250, metal: 500, silicate: 200, rare: 50 };
      sh.parts = { frame: 2, circuit: 1, coil: 1, core: 0, drone: 0 };
    });
    expect(cardSummary(s, 20_000).cargoKg).toBe(2_460);
  });

  it('Given a hold of parts only, When summarised, Then cargoKg is their weight, not 0', () => {
    const s = branch(6, (_s, sh) => {
      sh.cargo = { ...ZERO_RES };
      sh.parts = { frame: 2, circuit: 0, coil: 0, core: 0, drone: 0 };
    });
    expect(cardSummary(s, 20_000).cargoKg).toBe(800);
  });
});
