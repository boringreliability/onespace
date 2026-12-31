/**
 * v5 sub-plan 2 — the wrecks and outposts of a system, as a pure function of
 * its seed (DESIGN-2-sites S1, S3, S7).
 *
 * They come in trails: a wreck in the belt, and the outpost it was in contact
 * with, on an airless world. The START system has exactly one trail, whole:
 * its wreck lies at the field nearest the place a new game wakes. Any other
 * system with a belt has none, one or two, more likely the more civilised it
 * is, and a wreck there may point nowhere.
 *
 * A wreck sits at a fixed offset in its field (as an asteroid). An outpost
 * sits at a BODY-FIXED direction on its world, on level ground: `dir` is the
 * structure, `padDir` the place beside it where `L` sets the ship down.
 * Seeds come only from `hashSeed(system.seed, 'site:…')`, so nothing that was
 * generated before moves.
 */

import { FIELD_RADIUS_KM, beltFor, fieldOrbits, fieldSpec, nearestFieldIndex, type BeltSpec, type Vec3Like } from './belt';
import { Rng, hashSeed } from '@/math/rng';
import { siteId } from './siteIds';
import { sampleTerrain } from './terrain';
import type { PlanetSpec, StarSystemSpec, Vec3 } from './types';
import type { PartId } from '@/ship/recipes';

export interface WreckSpec {
  readonly id: string;
  readonly seed: number;
  /** The belt field it lies in, and where in it (world axes, km from the centre). */
  readonly field: number;
  readonly offsetKm: Vec3;
  /** The outpost it was in contact with, or null. */
  readonly outpostId: string | null;
  /** What salvaging it gives, once. */
  readonly parts: Readonly<Record<PartId, number>>;
  /** Its logbook lines. */
  readonly story: readonly string[];
}

export interface OutpostSpec {
  readonly id: string;
  readonly seed: number;
  readonly bodyId: string;
  readonly bodyName: string;
  /** Unit, body-fixed: the structure. */
  readonly dir: Vec3;
  /** Unit, body-fixed: where a ship lands beside it. */
  readonly padDir: Vec3;
  readonly story: readonly string[];
}

export interface SystemSites {
  readonly wrecks: readonly WreckSpec[];
  readonly outposts: readonly OutpostSpec[];
}

/** The start of a new game: where it wakes at orbit time 0 (star frame, km), and at which world. */
export interface StartPlace {
  readonly world: Vec3Like;
  readonly bodyId: string | null;
}

/** The pad's distance from the structure, km. */
export const PAD_KM = 0.3;
/** A wreck's size for range and approach, km. */
export const WRECK_RADIUS_KM = 0.04;
/** What the first wreck gives (S2). */
export const START_WRECK_PARTS: Readonly<Record<PartId, number>> = Object.freeze({ frame: 2, circuit: 1, coil: 0, core: 0, drone: 0 });

/** Places tried for an outpost on its world; the most level one is taken. */
const PLACES = 48;
/** No outpost nearer a pole than this (sine of the latitude): it gets a day and a night. */
const MAX_SIN_LAT = 0.7;
/** Clear space kept between a wreck and any rock's surface, km. */
const WRECK_CLEAR_KM = 3;

export const NO_SITES: SystemSites = Object.freeze({ wrecks: Object.freeze([]), outposts: Object.freeze([]) });

/** A world an outpost can stand on: solid, no air, no sea. */
export function hostsOutpost(p: PlanetSpec): boolean {
  return p.bands === null && p.atmosphere === null && p.ocean === null;
}

export function sitesFor(sys: StarSystemSpec, start: StartPlace | null): SystemSites {
  const belt = beltFor(sys);
  if (!belt) return NO_SITES;
  const rng = new Rng(hashSeed(sys.seed, 'site:count'));
  const trails = start ? 1 : Math.min(2, Math.floor(sys.civilisation * 2 + rng.next()));
  const wrecks: WreckSpec[] = [];
  const outposts: OutpostSpec[] = [];
  const taken = new Set<string>();
  for (let n = 0; n < trails; n++) {
    const r = new Rng(hashSeed(sys.seed, `site:${n}`));
    const points = start !== null || r.next() < 0.6;
    const host = pickHost(sys, r, start?.bodyId ?? null, taken);
    const outpost = points && host ? placeOutpost(sys, host, n) : null;
    if (outpost) {
      taken.add(outpost.bodyId);
      outposts.push(outpost);
    }
    const field = start ? nearestFieldIndex(fieldOrbits(belt, sys.seed), start.world, 0) : r.int(0, belt.fieldCount - 1);
    wrecks.push(placeWreck(sys, belt, field, n, outpost?.id ?? null, start ? START_WRECK_PARTS : null));
  }
  return { wrecks, outposts };
}

/** The world for an outpost: a planet before a moon (the chart shows planets), not where the game wakes, if there is a choice. */
function pickHost(sys: StarSystemSpec, rng: Rng, wakesAt: string | null, taken: ReadonlySet<string>): PlanetSpec | null {
  const planets = sys.planets.filter(hostsOutpost);
  const moons = sys.planets.flatMap((p) => p.moons).filter(hostsOutpost);
  for (const pool of [planets, moons]) {
    const free = pool.filter((p) => p.id !== wakesAt && !taken.has(p.id));
    if (free.length > 0) return free[rng.int(0, free.length - 1)]!;
  }
  return [...planets, ...moons].find((p) => !taken.has(p.id)) ?? null;
}

function placeWreck(
  sys: StarSystemSpec,
  belt: BeltSpec,
  field: number,
  n: number,
  outpostId: string | null,
  fixed: Readonly<Record<PartId, number>> | null,
): WreckSpec {
  const seed = hashSeed(sys.seed, `site:wreck:${n}`);
  const rng = new Rng(seed);
  const rocks = fieldSpec(belt, sys.seed, field).asteroids;
  let at: Vec3 = [0, 0, 0];
  let best = -Infinity;
  // The first place clear of every rock; in a crowded field the clearest tried.
  for (let t = 0; t < 64 && best < WRECK_CLEAR_KM; t++) {
    const d = unit([rng.gaussian(), rng.gaussian() * 0.5, rng.gaussian()]);
    const r = rng.range(0.3, 0.8) * FIELD_RADIUS_KM;
    const p: Vec3 = [d[0] * r, d[1] * r, d[2] * r];
    let gap = Infinity;
    for (const a of rocks) {
      gap = Math.min(gap, Math.hypot(a.offsetKm[0] - p[0], a.offsetKm[1] - p[1], a.offsetKm[2] - p[2]) - a.radiusKm);
    }
    if (gap > best) {
      best = gap;
      at = p;
    }
  }
  const parts = fixed ?? { frame: rng.int(1, 2), circuit: rng.int(0, 1), coil: rng.int(0, 1), core: 0, drone: 0 };
  return { id: siteId('wreck', sys.id, n), seed, field, offsetKm: at, outpostId, parts, story: WRECK_STORY[seed % WRECK_STORY.length]! };
}

function placeOutpost(sys: StarSystemSpec, p: PlanetSpec, n: number): OutpostSpec {
  const seed = hashSeed(sys.seed, `site:outpost:${n}`);
  const rng = new Rng(seed);
  // The spin axis, as Universe turns the world (updateOrbits).
  const axis: Vec3 = [Math.sin(p.axialTilt), Math.cos(p.axialTilt), 0];
  let best: { dir: Vec3; pad: Vec3; cost: number } | null = null;
  for (let t = 0; t < PLACES; t++) {
    const dir = unit([rng.gaussian(), rng.gaussian(), rng.gaussian()]);
    if (Math.abs(dir[0] * axis[0] + dir[1] * axis[1]) > MAX_SIN_LAT) continue;
    const pad = offsetDir(dir, rng.range(0, Math.PI * 2), PAD_KM / p.radius);
    const cost = Math.max(roughness(p, dir, 0.08), roughness(p, pad, 0.05), roughness(p, dir, PAD_KM));
    if (!best || cost < best.cost) best = { dir, pad, cost };
  }
  // 48 draws all within 45° of a pole do not happen; the equator is still an answer.
  const dir = best?.dir ?? ([axis[1], -axis[0], 0] as Vec3);
  return {
    id: siteId('outpost', sys.id, n),
    seed,
    bodyId: p.id,
    bodyName: p.name,
    dir,
    padDir: best?.pad ?? offsetDir(dir, 0, PAD_KM / p.radius),
    story: OUTPOST_STORY[seed % OUTPOST_STORY.length]!,
  };
}

/** The steepest slope from `dir` to eight points `km` around it (rise over run). */
export function roughness(p: PlanetSpec, dir: Vec3, km: number): number {
  const h = sampleTerrain(p.terrain, p.seed, dir);
  let worst = 0;
  for (let i = 0; i < 8; i++) {
    const at = offsetDir(dir, (i * Math.PI) / 4, km / p.radius);
    worst = Math.max(worst, Math.abs(sampleTerrain(p.terrain, p.seed, at) - h) / km);
  }
  return worst;
}

/** `dir` moved `angle` radians over the sphere towards `heading` (any fixed zero). */
export function offsetDir(dir: Vec3, heading: number, angle: number): Vec3 {
  const ref: Vec3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e = unit(cross(ref, dir));
  const f = cross(dir, e);
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  return unit([
    dir[0] * ca + (e[0] * c + f[0] * s) * sa,
    dir[1] * ca + (e[1] * c + f[1] * s) * sa,
    dir[2] * ca + (e[2] * c + f[2] * s) * sa,
  ]);
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** At most 46 characters a line: the scan panel does not wrap, it cuts. */
const WRECK_STORY: readonly (readonly string[])[] = [
  ['a hull like this one. no crew spaces.', 'its last burn was towards the belt, not away.'],
  ['the tank was cut open from outside, neatly.', 'someone needed the metal more than the ship.'],
  ['every log is wiped but one bearing.', 'it was kept on purpose.'],
];

const OUTPOST_STORY: readonly (readonly string[])[] = [
  ['the lamps still run. nobody has come in years.', 'the printer in the hall fits our own patterns.'],
  ['one landing pad, one mast, one sealed store.', 'built by machines, for machines.'],
  ['the mast still calls. nothing answers.', 'the store was left unlocked.'],
];
