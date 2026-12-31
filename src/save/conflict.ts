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
 * [v5] Mine drones (format 6): the chosen's are kept as they are, and so are its
 * parts; what either branch's drones took from the rocks is gone (the depletion
 * union).
 *
 * Formats: the rule takes and returns current-format saves (`Save`) and checks
 * its result with `SaveV6Schema`. It never lifts a save — that is `migrate`'s
 * job. Its only caller is the server's repo (`server/save/repo.ts`), which
 * lifts the head and the device save with `current()` (`migrate`) before it
 * resolves, so a row an older build stored as format 1 never reaches it raw.
 */

import type { Resource } from '@/gen/belt';
import { unionKnown } from '@/gen/knowledge';
import { SITE_MARKS } from '@/gen/siteIds';
import { PART_IDS, PRINT_IDS, partWeightKg } from '@/ship/recipes';

import { replay, zeroState } from './replay';
import { SaveV6Schema, type Save } from './schema';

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

/** A finite number, else null. */
const finiteOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Per resource, own keys only; null when any is missing or not a finite number. */
function perResourceOf(raw: unknown): Record<Resource, number> | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const own = (r: Resource): number | null => (Object.prototype.hasOwnProperty.call(o, r) ? finiteOrNull(o[r]) : null);
  const ice = own('ice');
  const metal = own('metal');
  const silicate = own('silicate');
  const rare = own('rare');
  if (ice === null || metal === null || silicate === null || rare === null) return null;
  return { ice, metal, silicate, rare };
}

const ZERO_SPENT: Readonly<Record<Resource, number>> = { ice: 0, metal: 0, silicate: 0, rare: 0 };

/**
 * A digest as `save_revisions` stores it, read through a whitelist: the
 * digest's own fields only, each a finite number. A row written before
 * format 3 has no `buildSpentKg`: that alone reads as zeros. Anything else
 * missing or not a finite number — or a `buildSpentKg` that is there but
 * malformed — is no digest: null, read by the caller as no base.
 */
export function readDigest(raw: unknown): ShipDigest | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const own = (k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const tankKg = finiteOrNull(own('tankKg'));
  const capacityLossFrac = finiteOrNull(own('capacityLossFrac'));
  const emergencyTimesUsed = finiteOrNull(own('emergencyTimesUsed'));
  const cargo = perResourceOf(own('cargo'));
  const spentRaw = own('buildSpentKg');
  const buildSpentKg = spentRaw === undefined ? { ...ZERO_SPENT } : perResourceOf(spentRaw);
  if (tankKg === null || capacityLossFrac === null || emergencyTimesUsed === null || cargo === null || buildSpentKg === null) {
    return null;
  }
  return { tankKg, capacityLossFrac, cargo, emergencyTimesUsed, buildSpentKg };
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

  // v5 sub-plan 2: what either branch did at a site has been done (as depletion:
  // a wreck is emptied once), and what either learned there is known.
  const sites = new Map(chosen.world.sites.map((x) => [x.id, new Set(x.marks)]));
  for (const x of unchosen.world.sites) {
    const have = sites.get(x.id) ?? new Set();
    for (const m of x.marks) have.add(m);
    sites.set(x.id, have);
  }
  out.world.sites = [...sites].map(([id, m]) => ({ id, marks: SITE_MARKS.filter((k) => m.has(k)) }));
  if (unchosen.ship.knownRecipes.includes('core') && !out.ship.knownRecipes.includes('core')) {
    out.ship.knownRecipes = PRINT_IDS.filter((id) => id === 'core' || out.ship.knownRecipes.includes(id));
  }

  // v5 sub-plan 3: what either branch has seen is seen.
  out.player.known = unionKnown(chosen.player.known, unchosen.player.known);

  // Zod: a bad result throws a ZodError (the server answers it with 400 invalid-save).
  return SaveV6Schema.parse(out);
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
