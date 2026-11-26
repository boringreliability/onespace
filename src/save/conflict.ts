/**
 * The conflict rule for two diverged saves of the SAME game (v4 sub-plan 4,
 * Task 3; DESIGN-4 §5.3). Pure and shared by client and server: no `three`,
 * no DOM or storage globals.
 *
 * The chosen snapshot is kept (position, log, actions). The unchosen branch's
 * net change is `shipDigest(unchosen) - base` (base = digest of the shared
 * starting point); only its UNFAVOURABLE direction is folded into the chosen:
 * a net fall in tank or any resource is subtracted, a net rise in capacity
 * loss is added, gains are ignored. Emergency counters add, depletion is the
 * union. Tank and hold clamp to >= 0, capacity loss to <= 1. So an emergency
 * or fuel spent on one device cannot be undone by choosing the other.
 *
 * [v5] Building (format 3): what the unchosen paid into builds is not a loss
 * the chosen carries — the build is the unchosen's and is not kept. So the
 * hold's fall per resource is reduced by the rise in raw kg its log paid into
 * builds (`buildSpentKg`, a replay of `save.actions`). The chosen's parts,
 * installed things, builds and known recipes are never touched. A stored
 * digest is read through `readDigest` (a row from before format 3 has no
 * `buildSpentKg`: zeros).
 *
 * Formats: the rule takes and returns current-format saves (`Save`) and checks
 * its result with `SaveV3Schema`. It never lifts a save — that is `migrate`'s
 * job. Its only caller is the server's repo (`server/save/repo.ts`), which
 * lifts the head and the device save with `current()` (`migrate`) before it
 * resolves, so a row an older build stored as format 1 never reaches it raw.
 */

import type { Resource } from '@/gen/belt';
import { PART_IDS, partWeightKg } from '@/ship/recipes';

import { replay, zeroState } from './replay';
import { SaveV3Schema, type Save } from './schema';

const RESOURCES: readonly Resource[] = ['ice', 'metal', 'silicate', 'rare'];

export interface ShipDigest {
  tankKg: number;
  capacityLossFrac: number;
  cargo: Record<Resource, number>;
  emergencyTimesUsed: number;
  /** [v5] Raw kg the save's own log paid into builds, per resource. */
  buildSpentKg: Record<Resource, number>;
}

export function shipDigest(s: Save): ShipDigest {
  const { propellant, cargo, emergencyTimesUsed } = s.ship;
  const spent = replay(zeroState(), s.actions).buildSpentKg;
  return {
    tankKg: propellant.massKg,
    capacityLossFrac: propellant.capacityLossFrac,
    cargo: { ice: cargo.ice, metal: cargo.metal, silicate: cargo.silicate, rare: cargo.rare },
    emergencyTimesUsed,
    buildSpentKg: { ice: spent.ice, metal: spent.metal, silicate: spent.silicate, rare: spent.rare },
  };
}

/** A finite number, else 0. */
const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Per resource, own keys only; anything missing or not a finite number is 0. */
function perResourceOf(raw: unknown): Record<Resource, number> {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const own = (r: Resource): unknown => (Object.prototype.hasOwnProperty.call(o, r) ? o[r] : 0);
  return { ice: finite(own('ice')), metal: finite(own('metal')), silicate: finite(own('silicate')), rare: finite(own('rare')) };
}

/**
 * A digest as `save_revisions` stores it, read through a whitelist: the
 * digest's own fields only, each a finite number (else 0). A row written
 * before format 3 has no `buildSpentKg`: it reads as zeros.
 */
export function readDigest(raw: unknown): ShipDigest {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    tankKg: finite(o.tankKg),
    capacityLossFrac: finite(o.capacityLossFrac),
    cargo: perResourceOf(o.cargo),
    emergencyTimesUsed: finite(o.emergencyTimesUsed),
    buildSpentKg: perResourceOf(o.buildSpentKg),
  };
}

export function sameGame(a: Save, b: Save): boolean {
  return a.saveId === b.saveId;
}

type MinedEntry = Save['world']['entries'][number];

/**
 * Depletion union (plan-3 C6): one entry per (id, resource), the larger kg
 * (both branches started from the same base, so summing would double-count),
 * the newest clocks, first-occurrence order (chosen first).
 */
function unionEntries(chosen: readonly MinedEntry[], unchosen: readonly MinedEntry[]): MinedEntry[] {
  const out = new Map<string, MinedEntry>();
  for (const e of [...chosen, ...unchosen]) {
    const key = `${e.id}\u0000${e.resource}`;
    const have = out.get(key);
    if (!have) {
      out.set(key, { ...e });
      continue;
    }
    have.kg = Math.max(have.kg, e.kg);
    if (e.wallMs > have.wallMs) {
      have.wallMs = e.wallMs;
      have.orbitSeconds = e.orbitSeconds;
    }
  }
  return [...out.values()];
}

export function resolveSameGame(chosen: Save, unchosen: Save, base: ShipDigest): Save {
  if (!sameGame(chosen, unchosen)) {
    throw new Error(`resolveSameGame: different games (saveId ${chosen.saveId} vs ${unchosen.saveId})`);
  }
  const out = structuredClone(chosen);
  const u = shipDigest(unchosen);

  out.revision = Math.max(chosen.revision, unchosen.revision) + 1;

  const prop = out.ship.propellant;
  prop.massKg = Math.max(0, prop.massKg - Math.max(0, base.tankKg - u.tankKg));
  prop.capacityLossFrac = Math.min(1, prop.capacityLossFrac + Math.max(0, u.capacityLossFrac - base.capacityLossFrac));

  for (const r of RESOURCES) {
    // [v5] What the unchosen paid into builds is not a loss (its build is not kept).
    const paid = Math.max(0, u.buildSpentKg[r] - base.buildSpentKg[r]);
    const loss = Math.max(0, base.cargo[r] - u.cargo[r] - paid);
    out.ship.cargo[r] = Math.max(0, out.ship.cargo[r] - loss);
  }
  out.ship.emergencyTimesUsed += Math.max(0, u.emergencyTimesUsed - base.emergencyTimesUsed);

  out.world.entries = unionEntries(chosen.world.entries, unchosen.world.entries);

  // Zod: a bad result throws a ZodError (the server answers it with 400 invalid-save).
  return SaveV3Schema.parse(out);
}

export interface CardSummary {
  systemName: string;
  place: string;
  tankFrac: number;
  cargoKg: number;
  savedAtWallMs: number;
}

/** R18: `bodyName` is injected by the UI (the galaxy generator), which keeps this module pure. */
export function cardSummary(s: Save, capacityKg: number, bodyName?: (id: string) => string | null): CardSummary {
  const parentId = s.player.parentId;
  let place = 'deep space';
  if (parentId !== null) {
    const name = bodyName?.(parentId) ?? parentId;
    place = `${s.player.flight.grounded ? 'landed' : 'orbit'} ${name}`;
  }
  const { cargo, propellant, parts } = s.ship;
  let partsKg = 0;
  for (const p of PART_IDS) partsKg += parts[p] * partWeightKg(p);
  return {
    systemName: s.player.system.name,
    place,
    tankFrac: capacityKg > 0 ? propellant.massKg / capacityKg : 0,
    cargoKg: RESOURCES.reduce((sum, r) => sum + cargo[r], 0) + partsKg,
    savedAtWallMs: s.savedAt.wallMs,
  };
}
