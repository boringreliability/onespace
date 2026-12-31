/**
 * A save from the running game, and back (v4 sub-plan 3, Task 3).
 *
 * `buildSave` reads the live world into a Save (the current format) and changes nothing in it
 * but the journal (drained once the save is built). `applySave` puts one back.
 *
 *  - Player and world are separate (P2); both clocks ride on everything (P5).
 *  - Cruise is saved as having dropped out at the nearest stable point
 *    (§5.2): a circular orbit at the ship's current radius about the DEEPEST
 *    body whose SOI holds it — moon, else its planet, else the star (R23) —
 *    PROGRADE: in the sense of that body's own children, else of its own
 *    orbit (R24). The live ship keeps cruising — a save reads, it does not act.
 *  - The books (R7): Cruise's pending leg is announced first, then the
 *    interval's unannounced thrust is booked, so the tank always balances.
 *  - The log is read with `exportState()` NOW (the sink's last write can be
 *    stale: mission time moves without writing).
 *  - Mined world entries are saved aggregated per (asteroid, resource) (R25 I4b).
 *  - [v5] The fit, parts, known recipes and builds go through whitelists
 *    (consistency.ts `consistentFit`), so a save this client writes always
 *    passes its own consistency check; applySave puts them back in the order
 *    play clock → fit + known recipes → tank → hold (parts first) → printer.
 *  - applySave restores the Universe FIRST and imports the log AFTER (R6):
 *    the restore's `system:entered` logs an extra ARRIVED visit, which the
 *    import then overwrites. `grounded` is honoured only with a parent; a hull
 *    without a tank skips the tank.
 */

import { Vector3 } from 'three';

import type { Drones } from '@/game/Drones';
import type { Knowledge } from '@/game/Knowledge';
import type { ShipLog } from '@/game/Log';
import type { SavedBuild } from '@/game/Printer';
import type { Universe } from '@/game/Universe';
import type { WorldState } from '@/game/worldState';
import { circularOrbitState, progradeAttitude, starRadiusKm } from '@/game/recovery';
import type { Resource } from '@/gen/belt';
import { knownFromLog } from '@/gen/knowledge';
import { OPENING_TANK_KG } from '@/ship/propellant';
import { PART_IDS, PRINT_IDS, type PartId, type PrintId } from '@/ship/recipes';
import { wholeCount } from '@/ship/shipStats';
import { compactEntries, MAX_ACTIONS, type ActionJournal } from './actionJournal';
import { consistentFit } from './consistency';
import { CURRENT_FORMAT, ResourceSchema, type Save } from './schema';

/** The minimal surface a save needs of the running game. */
export interface SaveWorld {
  readonly universe: Universe;
  readonly worldState: WorldState;
  readonly shipLog: ShipLog;
  readonly emergency: { timesUsed: number };
  readonly journal: ActionJournal;
  /**
   * Cruise: its pending leg is announced before the tank is counted (R7);
   * a load resets it (R9).
   */
  readonly cruise?: { flushLeg(): void; reset?(): void };
  /** The pilot's lever: a load sets it to 0 (R9). */
  readonly input?: { setThrottle(v: number): void };
  /**
   * The resource the mining beam takes, saved as `ship.beamResource` (format
   * 2). Plan 6 Task 2 feeds it from Mining. Absent: the previous save's
   * choice, else DEFAULT_BEAM_RESOURCE.
   */
  readonly beamResource?: () => Resource;
  /**
   * Plan 6 Task 2: the way back — applySave hands the save's
   * `ship.beamResource` to it on every load (ice included, so a lifted format 1
   * save resets a choice the replaced game had). Absent: a world without a
   * beam (a showroom, older tests) loads as before.
   */
  readonly setBeamResource?: (r: Resource) => void;
  /**
   * [v5] The printer (format 3): its builds are saved as `ship.builds` and
   * put back on every load (an empty list included, so builds of the
   * replaced game never survive). Absent: the previous save's builds are kept
   * (a showroom, older tests).
   */
  readonly printer?: { snapshot(): SavedBuild[]; restore(b: readonly SavedBuild[]): void };
  /**
   * [v5] What the drone has seen (format 5): saved as `player.known`, put back
   * on every load. Absent: the previous save's, else what the log remembers
   * (older tests).
   */
  readonly knowledge?: Pick<Knowledge, 'snapshot' | 'restore'>;
  /**
   * [v5] The mine drones at work (format 6): `book` puts what they have mined
   * in the journal before it is read; saved as `world.drones`, put back on
   * every load. Absent: the previous save's (older tests).
   */
  readonly drones?: Pick<Drones, 'book' | 'count' | 'snapshot' | 'restore'>;
}

/** The beam's resource when nothing has chosen one (a new game; format 1's lift says the same). */
export const DEFAULT_BEAM_RESOURCE: Resource = 'ice';

/**
 * Whitelist (review finding M3): SaveGame writes without checking the schema,
 * so a value outside the four resources would make every later save invalid
 * at the next boot. Anything else falls back to the previous save's choice,
 * else DEFAULT_BEAM_RESOURCE.
 */
function beamResourceOf(fromSeam: unknown, prev: Save | null | undefined): Resource {
  const r = ResourceSchema.safeParse(fromSeam);
  return r.success ? r.data : (prev?.ship.beamResource ?? DEFAULT_BEAM_RESOURCE);
}

type Vec3 = [number, number, number];
type Flight = Save['player']['flight'];

const tuple = (v: Vector3): Vec3 => [v.x, v.y, v.z];

type Body = ReturnType<Universe['allBodies']>[number];

/**
 * A circular orbit at the ship's current radius about a centre (§5.2),
 * turning the same way as `sense` (an angular momentum; zero: either way).
 */
function circularAt(
  fm: Universe['flight'],
  centre: Vector3,
  radiusKm: number,
  mu: number,
  parentId: string | null,
  sense: Vector3,
): { parentId: string | null; flight: Flight } {
  // R21: the ship at the stamped clock, not the substep carry behind it.
  const radial = new Vector3().subVectors(fm.renderWorldPosition, centre);
  const r = radial.length();
  const state = circularOrbitState(radial, radiusKm, mu, radiusKm > 0 && r > 0 ? r / radiusKm - 1 : undefined);
  // R24: prograde. circularOrbitState turns about +Y (UP × r̂); against the
  // system's sense, turn it round — the nose (roof still radial) with it.
  let q = state.orientation;
  if (new Vector3().crossVectors(state.position, state.velocity).dot(sense) < 0) {
    state.velocity.negate();
    q = progradeAttitude(state.velocity, state.position.clone().normalize());
  }
  return {
    parentId,
    flight: {
      position: tuple(state.position),
      velocity: tuple(state.velocity),
      orientation: [q.x, q.y, q.z, q.w],
      grounded: false,
      flightAssist: fm.flightAssist,
    },
  };
}

const ORIGIN = new Vector3();

/** Σ r × v of `bodies` about a centre at `centre` moving at `centreVel`. */
function angularMomentum(bodies: readonly Body[], centre: Vector3, centreVel: Vector3): Vector3 {
  const sum = new Vector3();
  const r = new Vector3();
  const v = new Vector3();
  for (const b of bodies) {
    r.subVectors(b.world, centre);
    v.subVectors(b.worldVelocity, centreVel);
    sum.add(new Vector3().crossVectors(r, v));
  }
  return sum;
}

/**
 * R24: the sense an orbit about `body` (null: the star) turns — its own
 * children's (the planets' for the star, a planet's moons'), else, without
 * children, the body's own orbit about its parent.
 */
function senseAbout(u: Universe, body: Body | null): Vector3 {
  const kids = u.allBodies().filter((b) => b.parent === body);
  if (body === null) return angularMomentum(kids, ORIGIN, ORIGIN);
  if (kids.length > 0) return angularMomentum(kids, body.world, body.worldVelocity);
  const p = body.parent;
  return angularMomentum([body], p ? p.world : ORIGIN, p ? p.worldVelocity : ORIGIN);
}

/**
 * R23: the deepest body whose SOI holds `at` (world, km): from the star down
 * to the child that holds it, and on — or null (the star). A strict
 * `< soiRadius` agrees with the Universe's hysteresis (enter < 0.98, leave
 * > 1.02): a ship restored there is neither entered into a child nor lifted
 * out on its first SOI check.
 */
function deepestSoi(u: Universe, at: Vector3): Body | null {
  const all = u.allBodies();
  let body: Body | null = null;
  for (;;) {
    const next = all.find((b) => b.parent === body && b.soiRadius > 0 && at.distanceTo(b.world) < b.soiRadius);
    if (!next) return body;
    body = next;
  }
}

/** Where the player is: parent-relative, or — cruising — a circular orbit. */
function playerPlace(u: Universe): { parentId: string | null; flight: Flight } {
  const fm = u.flight;
  if (fm.cruising) {
    // R23: about the deepest body whose SOI holds the ship at the stamped
    // clock. An orbit outside a body's SOI is not that body's to keep (M-4),
    // and the nearest body is not always the one that holds the ship (a moon
    // can be nearer than its planet). Else about the star.
    const body = deepestSoi(u, fm.renderWorldPosition);
    if (body) {
      return circularAt(fm, body.world, body.spec.radius, body.frame.mu, body.spec.id, senseAbout(u, body));
    }
    const star = u.system.stars[0];
    return circularAt(fm, ORIGIN, star ? starRadiusKm(star) : 0, u.starMu, null, senseAbout(u, null));
  }
  const parentId = u.shipParent ? u.shipParent.spec.id : null;
  const grounded = parentId !== null && fm.grounded;
  // R21/R22: the integrated state trails the clock by `timeBehindS`; the save
  // is stamped with the clock, so the ship goes in where the clock has it
  // (position, and orientation by its spin). A grounded ship is not
  // extrapolated: it rides the ground, its velocity is surface-relative.
  const at = grounded ? fm.position : fm.renderPosition;
  const q = grounded ? fm.orientation : fm.renderOrientation;
  return {
    parentId,
    flight: {
      position: tuple(at),
      velocity: tuple(fm.velocity),
      orientation: [q.x, q.y, q.z, q.w],
      grounded,
      flightAssist: fm.flightAssist,
    },
  };
}

type MinedEntry = Save['world']['entries'][number];

/**
 * R25 I4b: one entry per (asteroid, resource) — kg summed, the newest mine's
 * clocks, in first-seen order. The depletion a load rebuilds is the same
 * (WorldState.restore sums per id and resource); the action log still holds
 * every single mine.
 */
function aggregateMined(entries: readonly MinedEntry[]): MinedEntry[] {
  const out: MinedEntry[] = [];
  const byId = new Map<string, Partial<Record<MinedEntry['resource'], MinedEntry>>>();
  for (const e of entries) {
    let perRes = byId.get(e.id);
    if (!perRes) {
      perRes = {};
      byId.set(e.id, perRes);
    }
    const a = perRes[e.resource];
    if (!a) {
      const copy = { ...e };
      perRes[e.resource] = copy;
      out.push(copy);
      continue;
    }
    a.kg += e.kg;
    if (e.wallMs >= a.wallMs) {
      a.wallMs = e.wallMs;
      a.orbitSeconds = e.orbitSeconds;
    }
  }
  return out;
}

/** The parts in the hold: the known ids, whole counts (a whitelist). */
function partsOf(src: Readonly<Record<string, unknown>>): Record<PartId, number> {
  const out = {} as Record<PartId, number>;
  for (const p of PART_IDS) out[p] = Object.prototype.hasOwnProperty.call(src, p) ? wholeCount(src[p]) : 0;
  return out;
}

/** The known recipes: print ids only, each once, in table order (a whitelist). */
function knownOf(src: readonly unknown[]): PrintId[] {
  return PRINT_IDS.filter((id) => src.includes(id));
}

/** The play clock as a save keeps it: finite and ≥ 0, else 0. */
function playSecondsOf(s: number): number {
  return Number.isFinite(s) && s >= 0 ? s : 0;
}

export function buildSave(w: SaveWorld, prev: Save | null): Save {
  const u = w.universe;
  const tank = u.flight.propellant;

  // The books: announce cruise's pending leg, then book what is left as thrust.
  w.cruise?.flushLeg();
  w.drones?.book();
  w.journal.settleThrust(tank ? tank.massKg : null, tank ? OPENING_TANK_KG : 0);
  // Final review I1: read the pending entries without removing them; the
  // journal is drained only once the save exists, so a throw below keeps them
  // for the next attempt (SaveGame retries) instead of losing them.
  const actions = compactEntries([...(prev?.actions ?? []), ...w.journal.peek()], MAX_ACTIONS);

  const universeId = `${u.galaxy.id}:v1`;
  const sys = u.system;
  const { parentId, flight } = playerPlace(u);
  const log = w.shipLog.exportState();
  // [v5] The fit and the builds through the consistency rules' whitelist: a
  // save this client writes always passes its own check (consistency.ts).
  const fit = consistentFit({
    installed: u.ship.installed,
    inheritedDrive: u.ship.inheritedDrive,
    builds: w.printer ? w.printer.snapshot() : (prev?.ship.builds ?? []),
  });

  const save: Save = {
    format: CURRENT_FORMAT,
    saveId: prev?.saveId ?? crypto.randomUUID(),
    universeId,
    revision: (prev?.revision ?? 0) + 1,
    savedAt: { wallMs: Date.now(), orbitSeconds: u.orbitSeconds, playSeconds: playSecondsOf(u.playSeconds) },
    player: {
      system: { id: sys.id, seed: sys.seed, name: sys.name, positionLy: [sys.position[0], sys.position[1], sys.position[2]] },
      parentId,
      flight,
      known: w.knowledge?.snapshot() ?? prev?.player.known ?? knownFromLog(log.entries, sys.id),
    },
    ship: {
      propellant: tank ? tank.snapshot() : { massKg: 0, capacityLossFrac: 0 },
      cargo: { ...u.cargo.snapshot() },
      emergencyTimesUsed: w.emergency.timesUsed,
      beamResource: beamResourceOf(w.beamResource?.(), prev),
      installed: { ...fit.installed },
      inheritedDrive: u.ship.inheritedDrive === true,
      parts: partsOf(u.cargo.partsSnapshot()),
      knownRecipes: knownOf(u.ship.known),
      builds: fit.builds,
    },
    log: { time: log.time, entries: log.entries.map((e) => ({ ...e, body: [...e.body] })) },
    world: { universeId, entries: aggregateMined(w.worldState.entries()), sites: w.worldState.siteRecords().map((s) => ({ id: s.id, marks: [...s.marks] })), drones: w.drones?.snapshot() ?? structuredClone(prev?.world.drones ?? []) },
    actions,
  };
  // Last step: the save is built, so what it holds leaves the journal now.
  w.journal.drain();
  return save;
}

export interface ApplyOptions {
  /**
   * R25 M1: the boot already built the Universe in this save's place
   * (universeOptionsFor → `restore`), so the ship is not placed — nor the
   * system entered — a second time.
   */
  readonly universeRestored?: boolean;
}

/**
 * Put a save back into the running game. False — and nothing changed — when
 * its system (or parent body) cannot be found.
 */
export function applySave(w: SaveWorld, s: Save, opts: ApplyOptions = {}): boolean {
  const u = w.universe;
  const p = s.player;
  const ok = opts.universeRestored === true || u.restoreState({
    system: p.system,
    orbitSeconds: s.savedAt.orbitSeconds,
    parentId: p.parentId,
    flight: {
      position: p.flight.position,
      velocity: p.flight.velocity,
      orientation: p.flight.orientation,
      // A grounded ship needs ground: without a parent it would hang frozen.
      grounded: p.parentId !== null && p.flight.grounded,
    },
    flightAssist: p.flight.flightAssist,
  });
  if (!ok) return false;

  // R9: whatever the replaced timeline had running stops, silently — the
  // drive (no leg announced, no spool refunded) and the engine (lever and
  // spool), so the loaded ship burns nothing it does not log.
  w.cruise?.reset?.();
  u.flight.cutThrottle();
  w.input?.setThrottle(0);

  // [v5] The play clock first (a build is counted from it), then the fit —
  // it sizes the hold and the tank — so a bigger hold or tank comes back
  // unclipped and a ship with more printers gets all its builds back.
  u.setPlaySeconds(s.savedAt.playSeconds);
  u.ship.restore({ installed: s.ship.installed, inheritedDrive: s.ship.inheritedDrive });
  u.ship.restoreKnown(s.ship.knownRecipes);
  const tank = u.flight.propellant;
  if (tank) tank.restore(s.ship.propellant);
  u.cargo.restore(s.ship.cargo, s.ship.parts);
  w.printer?.restore(s.ship.builds);
  w.emergency.timesUsed = s.ship.emergencyTimesUsed;
  w.setBeamResource?.(s.ship.beamResource);
  w.worldState.restore(s.world.entries, s.world.sites);
  w.drones?.restore(s.world.drones);
  w.knowledge?.restore(p.known);
  // R6: after the Universe restore, so its ARRIVED visit is overwritten.
  w.shipLog.importState(s.log);
  w.journal.restore(s.actions);
  w.journal.setBaseline(tank ? tank.massKg : null);
  return true;
}
