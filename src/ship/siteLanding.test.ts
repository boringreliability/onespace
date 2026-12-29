/**
 * v5 sub-plan 2 (sites), S4 — `L` lands at a place, not just straight down.
 *
 * The REAL FlightModel flies each leg through the shared landing simulation.
 * The aim is a body-fixed direction, so the place turns with its world. The
 * bar is the spec's: at most 1 km from the site, and an undamaged (CLEAN,
 * < 2 m/s) touchdown.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import type { FlightModel } from './FlightModel';
import { EXHAUST_VELOCITY_KMS, OPENING_TANK_KG, PROBE_TANK_CAPACITY_KG, Propellant } from './propellant';
import { generateSystem } from '@/gen/system';
import { generateGalaxy, sampleSystemsNear } from '@/gen/galaxy';
import { sampleTerrain } from '@/gen/terrain';
import type { PlanetSpec } from '@/gen/types';
import { Rng } from '@/math/rng';
import { siteLandingEstimateKg } from '@/ui/propellantReadout';
import { MOON, REMIT, SPINNING, flyLeg, releaseLegListeners, type TestWorld } from './testing/landingSim';

afterEach(releaseLegListeners);

const START = new Vector3(-0.8, 0.35, -0.5).normalize();
/** Any direction square to the start: the site is swung from the start about it. */
const HINGE = new Vector3().crossVectors(START, new Vector3(0.2, 1, 0.1)).normalize();
const siteAt = (degrees: number): Vector3 => START.clone().applyAxisAngle(HINGE, (degrees * Math.PI) / 180);

const AIRLESS: readonly TestWorld[] = [
  MOON,
  SPINNING[2]!,
  { ...REMIT, name: 'big airless world', atmosphereTopKm: 0, pressure: 0 },
  { ...SPINNING[0]!, name: 'big airless world turning', atmosphereTopKm: 0, pressure: 0 },
];

describe('L with a site: the landing goes there', () => {
  for (const w of AIRLESS) {
    for (const degrees of [0, 5, 60, 120, 180]) {
      it(`Given ${w.name} and a site ${degrees}° round it, When L flies, Then it sets down CLEAN within 1 km of the site`, () => {
        let hull: FlightModel | null = null;
        const l = flyLeg(w, true, (fm) => {
          fm.attachPropellant(new Propellant(PROBE_TANK_CAPACITY_KG, OPENING_TANK_KG / PROBE_TANK_CAPACITY_KG), EXHAUST_VELOCITY_KMS);
          hull = fm;
        }, { site: siteAt(degrees), limitS: 1_800 });
        const used = OPENING_TANK_KG - hull!.propellant!.massKg;
        console.info(`[site] ${w.name} ${degrees}°: miss ${(l.missKm * 1000).toFixed(0)} m · ${used.toFixed(0)} kg`);
        expect(l.result).toBe('landed');
        expect(l.crashes).toBe(0);
        expect(l.missKm).toBeLessThanOrEqual(1);
        expect(l.touchdowns[0]!.vertical).toBeLessThan(0.002);
        expect(l.slipKmS).toBeLessThan(0.002);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// The game's own worlds, with their own terrain, spin and gravity
// ---------------------------------------------------------------------------

/** Airless, solid worlds of generated systems, spread over size: smallest to largest. */
function realAirless(count: number): PlanetSpec[] {
  const galaxy = generateGalaxy(1);
  const all: PlanetSpec[] = [];
  for (const stub of sampleSystemsNear(galaxy, [galaxy.radiusLy * 0.34, 0, 0], 260, 24)) {
    for (const p of generateSystem(galaxy, stub).planets) {
      for (const b of [p, ...p.moons]) if (!b.atmosphere && !b.bands) all.push(b);
    }
  }
  all.sort((a, b) => a.radius - b.radius);
  return Array.from({ length: count }, (_, i) => all[Math.round((i * (all.length - 1)) / (count - 1))]!);
}

function asTestWorld(b: PlanetSpec): TestWorld {
  return {
    name: b.name,
    radiusKm: b.radius,
    mu: b.gravity * 1e-3 * b.radius ** 2,
    atmosphereTopKm: 0,
    pressure: 0,
    scaleHeightKm: 1,
    plateauKm: 0,
    reliefKm: 0,
    wallTargetS: 0,
    rotationPeriodS: b.rotationPeriod,
    axialTilt: b.axialTilt,
    terrain: (d) => b.radius + sampleTerrain(b.terrain, b.seed, [d.x, d.y, d.z]),
  };
}

/** A structure 0.3 km from the pad, as gen/sites.ts places one. */
function outpostBy(pad: Vector3, radiusKm: number): Vector3 {
  const side = new Vector3(0, 1, 0).cross(pad).normalize();
  return pad.clone().addScaledVector(side, 0.3 / radiusKm).normalize();
}

describe('L with a site on the game\'s own airless worlds', () => {
  const rng = new Rng(20261228);
  const dir = (): Vector3 => new Vector3(rng.gaussian(0, 1), rng.gaussian(0, 1), rng.gaussian(0, 1)).normalize();
  for (const b of realAirless(8)) {
    for (const radii of [1.1, 1.6, 7.5]) {
      const site = dir();
      const from = dir();
      it(`Given ${b.name} (${b.radius.toFixed(0)} km), a random site and ${radii} radii out, When L flies, Then it sets down CLEAN within 1 km`, () => {
        let hull: FlightModel | null = null;
        let estimate = 0;
        const l = flyLeg(asTestWorld(b), true, (fm) => {
          fm.attachPropellant(new Propellant(PROBE_TANK_CAPACITY_KG, OPENING_TANK_KG / PROBE_TANK_CAPACITY_KG), EXHAUST_VELOCITY_KMS);
          hull = fm;
          fm.position.copy(from).multiplyScalar(b.radius * radii); // where flyLeg puts it, after this
          estimate = siteLandingEstimateKg(fm, b.radius, site.angleTo(from));
        }, { site, face: outpostBy(site, b.radius), from, radii, limitS: 1_800 });
        const used = OPENING_TANK_KG - hull!.propellant!.massKg;
        console.info(`[site] ${b.name} R ${b.radius.toFixed(0)} g ${b.gravity.toFixed(1)} amp ${b.terrain.amplitude.toFixed(1)} · ${radii} R · ${((site.angleTo(from) * 180) / Math.PI).toFixed(0)}°: miss ${(l.missKm * 1000).toFixed(0)} m · ${((l.touchdowns[0]?.vertical ?? NaN) * 1000).toFixed(2)} m/s · ${used.toFixed(0)} kg · nose ${l.faceErrorDeg?.toFixed(0)}° · wall ${l.wallSeconds.toFixed(0)} s`);
        expect(l.result).toBe('landed');
        expect(l.crashes).toBe(0);
        // What L checks the tank against covers the trip, without refusing one it could fly.
        expect(estimate).toBeGreaterThanOrEqual(used);
        expect(estimate).toBeLessThanOrEqual(2 * used);
        expect(l.touchdowns).toHaveLength(1);
        expect(l.missKm).toBeLessThanOrEqual(1);
        // The outpost is ahead of the ship when it stands, not behind it (B6).
        expect(l.faceErrorDeg).toBeLessThan(15);
        expect(l.touchdowns[0]!.vertical).toBeLessThan(0.002);
        expect(l.slipKmS).toBeLessThan(0.002);
      });
    }
  }
});
