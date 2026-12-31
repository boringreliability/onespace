/**
 * v5 sub-plan 4 — the wrecks and outposts (Sites) and the mine drones (Drones)
 * as one: everything that is a target, a mark on the chart or a place to park,
 * by id. What asks here need not know which kind it is.
 */

import type { Belt, MutableVec3Like } from '@/game/Belt';
import { DRONE_RADIUS_KM, droneName, type Drones } from '@/game/Drones';
import { formatKg } from '@/game/miningRules';
import type { SiteScan, Sites } from '@/game/Sites';
import { siteScan } from '@/gen/scan';
import { DRONE_STORE_KG, isDroneId, type DroneStatus } from '@/ship/drone';

type Shared = 'targets' | 'known' | 'siteWorld' | 'siteVelocity' | 'siteRadius' | 'siteName' | 'siteKind' | 'cruiseTarget' | 'scan' | 'isWreck';
type SitesOnly = 'newContact' | 'suspects' | 'padDir' | 'outpostDir' | 'lead';
export type Places = Pick<Sites, Shared | SitesOnly>;

/** A drone's state as every screen words it. */
export const DRONE_STATUS_TEXT: Readonly<Record<DroneStatus, string>> = { mining: 'MINING', full: 'FULL', empty: 'FIELD EMPTY' };

export function places(
  sites: Places,
  drones: Pick<Drones, 'targets' | 'has' | 'siteWorld' | 'siteVelocity' | 'siteKind' | 'fieldOf' | 'list'>,
): Places {
  return {
    targets: () => [...sites.targets(), ...drones.targets()],
    known: (id) => (isDroneId(id) ? drones.has(id) : sites.known(id)),
    siteWorld: (id, out) => (isDroneId(id) ? drones.siteWorld(id, out) : sites.siteWorld(id, out)),
    siteVelocity: (id, out) => (isDroneId(id) ? drones.siteVelocity(id, out) : sites.siteVelocity(id, out)),
    siteRadius: (id) => (isDroneId(id) ? DRONE_RADIUS_KM : sites.siteRadius(id)),
    siteName: (id) => (isDroneId(id) ? droneName(id) : sites.siteName(id)),
    siteKind: (id) => (isDroneId(id) ? drones.siteKind(id) : sites.siteKind(id)),
    cruiseTarget: (id) => (isDroneId(id) ? drones.fieldOf(id) : sites.cruiseTarget(id)),
    scan: (id) => (isDroneId(id) ? droneScan(drones, id) : sites.scan(id)),
    // It floats in a field: L parks beside it.
    isWreck: (id) => (isDroneId(id) ? drones.has(id) : sites.isWreck(id)),
    newContact: () => sites.newContact(),
    suspects: () => sites.suspects(),
    padDir: (id, out) => sites.padDir(id, out),
    outpostDir: (id, out) => sites.outpostDir(id, out),
    lead: () => sites.lead(),
  };
}

/** T on a drone: it answers from any range, it is ours. */
function droneScan(drones: Pick<Drones, 'list'>, id: string): SiteScan {
  const d = drones.list().find((x) => x.id === id && x.here);
  if (!d) return null;
  return {
    scan: siteScan(id, `Mining drone ${id.slice(id.indexOf(':') + 1)}`, [
      ['resource', d.resource],
      ['store', `${formatKg(d.storeKg)} / ${formatKg(DRONE_STORE_KG)} kg`],
      ['state', DRONE_STATUS_TEXT[d.status].toLowerCase()],
    ], []),
  };
}

/** What a ship can park at, or a beam be drawn at: rocks, wrecks, and a mine drone's rock. */
export function rocksAndPlaces(
  rocks: {
    asteroidWorld(id: string, out: MutableVec3Like): boolean;
    asteroidVelocity(id: string, out: MutableVec3Like): boolean;
    asteroidSpec(id: string): { readonly radiusKm: number } | null;
  },
  drones: Pick<Drones, 'has' | 'rockWorld' | 'rockRadiusKm' | 'siteVelocity'>,
): Pick<Belt, 'asteroidWorld' | 'asteroidVelocity'> & { asteroidSpec(id: string): { readonly radiusKm: number } | null } {
  return {
    asteroidWorld: (id, out) => (isDroneId(id) ? drones.rockWorld(id, out) : rocks.asteroidWorld(id, out)),
    asteroidVelocity: (id, out) => (isDroneId(id) ? drones.siteVelocity(id, out) : rocks.asteroidVelocity(id, out)),
    asteroidSpec: (id) => (isDroneId(id) ? (drones.has(id) ? { radiusKm: drones.rockRadiusKm(id) } : null) : rocks.asteroidSpec(id)),
  };
}
