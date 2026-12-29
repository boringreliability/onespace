/**
 * v5 sub-plan 2 — the wrecks and outposts in the game (DESIGN-2-sites).
 *
 * gen/sites.ts says what there is; WorldState remembers what has happened at
 * each (the marks); this module says where they are NOW, which of them the
 * player may target, and what a scan or a salvage does there.
 *
 *  - Inside any belt field, out of cruise, the system's wrecks are picked up
 *    (`seen`) and are targets from then on: `UNKNOWN CONTACT` until scanned.
 *  - T on a wreck reads it: it names its outpost's world.
 *  - T on that world, once its wreck is read, finds the outpost.
 *  - T landed within LEARN_KM of a found outpost teaches CORE.
 *  - B on a wreck salvages it (Mining owns the key and the time; `salvage`
 *    does it, all or nothing).
 *
 * Everything that happens is one `site:action` on the bus, which the journal
 * keeps and a save answers. Nothing here is per system but the generated spec:
 * the marks of every system stay in WorldState.
 */

import { Quaternion, Vector3 } from 'three';

import type { EngineContext, GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import type { Belt, MutableVec3Like } from '@/game/Belt';
import { FIELD_FRAME_KM } from '@/game/fieldFrame';
import { ASTEROID_SCAN_RANGE_KM } from '@/game/scanChoice';
import { bodyTargetId } from '@/game/targets';
import type { WorldState } from '@/game/worldState';
import { siteScan } from '@/gen/scan';
import { isSiteId, type SiteMark } from '@/gen/siteIds';
import { NO_SITES, WRECK_RADIUS_KM, sitesFor, type OutpostSpec, type StartPlace, type SystemSites, type WreckSpec } from '@/gen/sites';
import { sampleTerrain } from '@/gen/terrain';
import type { PlanetSpec, ScanResult, StarSystemSpec, Vec3 } from '@/gen/types';
import { partsKg, stowParts, type Cargo } from '@/ship/cargo';
import { PART_IDS, type PartId, type PrintId } from '@/ship/recipes';
import { groundVelocity, spinAngularVelocity } from '@/ship/surfaceSpin';

/** Landed this close to an outpost, straight line, it can be read (S5), km. */
export const LEARN_KM = 5;
/** What an outpost teaches. */
export const TAUGHT: PrintId = 'core';

export const CONTACT_LOG = 'UNKNOWN CONTACT — TAB TO TARGET';

interface SiteBody {
  readonly spec: PlanetSpec;
  readonly world: Vector3;
  readonly worldVelocity: Vector3;
  readonly spin: Quaternion;
}

/** What Sites reads of the universe. `Universe` satisfies it. */
export interface SitesWorld {
  readonly system: StarSystemSpec | null | undefined;
  readonly orbitSeconds: number;
  readonly paused: boolean;
  readonly frozen: boolean;
  startPlace(): StartPlace | null;
  allBodies(): readonly SiteBody[];
  readonly shipParent: SiteBody | null;
  readonly cargo: Cargo;
  readonly ship: { knows(id: PrintId): boolean; learn(id: PrintId): boolean; readonly stats: { readonly hasJumpDrive: boolean } };
  readonly flight: { readonly worldPosition: Vector3; readonly grounded: boolean; readonly cruising: boolean };
}

export interface SitesOptions {
  readonly universe: SitesWorld;
  readonly belt: Pick<Belt, 'nearestField' | 'fieldWorld' | 'fieldVelocity'>;
  readonly worldState: Pick<WorldState, 'siteHas' | 'markSite'>;
  /** After every action, when the journal has it: SaveGame's `criticalActions`, so a reload never empties a wreck twice. */
  readonly onAct?: () => void;
}

/** The next step towards CORE (S6), or null: known, or nowhere to be found here. */
export type Lead = { readonly step: 'belt' | 'contact' } | { readonly step: 'world' | 'outpost'; readonly world: string };

/** What T does about a site: nothing to do with one (null), a scan, or a refusal to log. */
export type SiteScan = { readonly scan: ScanResult } | { readonly refuse: string } | null;

const NOTHING: Readonly<Record<PartId, number>> = Object.freeze(
  Object.fromEntries(PART_IDS.map((p) => [p, 0])) as Record<PartId, number>,
);

export class Sites implements GameModule {
  readonly name = 'sites';

  private readonly o: SitesOptions;
  private system: StarSystemSpec | null = null;
  private spec: SystemSites = NO_SITES;
  private readonly offs: Array<() => void> = [];
  private readonly ground = new Vector3();
  private readonly omega = new Vector3();
  private readonly turn = new Vector3();
  /** The nav target now: a sweep takes a moment, and the pilot may pick another meanwhile. */
  private target: string | null = null;
  /** Structure heights over the world's centre, km (the terrain does not change). */
  private readonly radii = new Map<string, number>();
  private readonly at = new Vector3();
  private readonly dir = new Vector3();

  constructor(opts: SitesOptions) {
    this.o = opts;
  }

  /** The current system's sites, whatever is known of them (the renderer draws them all). */
  get all(): SystemSites {
    this.sync();
    return this.spec;
  }

  init(): void {
    this.offs.push(bus.on('scan:complete', (s) => this.onScan(s)));
    this.offs.push(bus.on('target:changed', (e) => (this.target = e.id)));
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
  }

  update(_dt: number, _ctx: EngineContext): void {
    this.sync();
    const { universe: u, belt } = this.o;
    if (u.paused || u.frozen || u.flight.cruising || this.spec.wrecks.length === 0) return;
    if (this.spec.wrecks.every((w) => this.has(w.id, 'seen'))) return;
    const f = belt.nearestField();
    if (!f || !belt.fieldWorld(f.id, this.at) || !(this.at.distanceTo(u.flight.worldPosition) <= FIELD_FRAME_KM)) return;
    for (const w of this.spec.wrecks) this.act(w.id, 'seen');
    bus.emit('log', { text: CONTACT_LOG, tone: 'good' });
  }

  // --- where ----------------------------------------------------------------

  /** World position now; false for an id that is not a site here. */
  siteWorld(id: string, out: MutableVec3Like): boolean {
    const w = this.wreck(id);
    if (w) {
      if (!this.o.belt.fieldWorld(this.fieldId(w), out)) return false;
      out.x += w.offsetKm[0];
      out.y += w.offsetKm[1];
      out.z += w.offsetKm[2];
      return true;
    }
    const o = this.outpost(id);
    const b = o && this.bodyOf(o);
    if (!o || !b) return false;
    this.onGround(id, o.dir, b, out);
    return true;
  }

  /** The pad's place on the ground now (the renderer's lamps). */
  padWorld(id: string, out: MutableVec3Like): boolean {
    const o = this.outpost(id);
    const b = o && this.bodyOf(o);
    if (!o || !b) return false;
    this.onGround(`${id}:pad`, o.padDir, b, out);
    return true;
  }

  /** A body-fixed direction on the ground of `b`, as its world stands now. */
  private onGround(key: string, dir: Vec3, b: SiteBody, out: MutableVec3Like): void {
    let r = this.radii.get(key);
    if (r === undefined) this.radii.set(key, (r = b.spec.radius + sampleTerrain(b.spec.terrain, b.spec.seed, dir)));
    this.dir.set(dir[0], dir[1], dir[2]).applyQuaternion(b.spin).multiplyScalar(r);
    out.x = b.world.x + this.dir.x;
    out.y = b.world.y + this.dir.y;
    out.z = b.world.z + this.dir.z;
  }

  /** World velocity now, km/s (an outpost: the ground's under it, which turns with its world). */
  siteVelocity(id: string, out: MutableVec3Like): boolean {
    const w = this.wreck(id);
    if (w) return this.o.belt.fieldVelocity(this.fieldId(w), out);
    const o = this.outpost(id);
    const b = o && this.bodyOf(o);
    if (!o || !b || !this.siteWorld(id, this.ground)) return false;
    spinAngularVelocity(b.spec.rotationPeriod, b.spec.axialTilt, this.omega);
    groundVelocity(this.omega, this.ground.sub(b.world), this.turn);
    // A grounded ship's velocity is told against the surface, so the ground is at rest to it.
    if (this.o.universe.flight.grounded) this.turn.set(0, 0, 0);
    out.x = b.worldVelocity.x + this.turn.x;
    out.y = b.worldVelocity.y + this.turn.y;
    out.z = b.worldVelocity.z + this.turn.z;
    return true;
  }

  /** Radius a range is measured to, km. */
  siteRadius(id: string): number {
    return this.wreck(id) ? WRECK_RADIUS_KM : 0;
  }

  /** The pad beside outpost `id` as the ground stands now: a unit direction from the centre of the ship's world. False unless it stands there. */
  padDir(id: string | null, out: Vector3): boolean {
    return this.turned(id, 'padDir', out);
  }

  /** The outpost itself, as `padDir`: what the ship turns its nose to. */
  outpostDir(id: string | null, out: Vector3): boolean {
    return this.turned(id, 'dir', out);
  }

  private turned(id: string | null, what: 'dir' | 'padDir', out: Vector3): boolean {
    const o = this.outpost(id);
    const b = this.o.universe.shipParent;
    if (!o || !b || b.spec.id !== o.bodyId) return false;
    const d = o[what];
    out.set(d[0], d[1], d[2]).applyQuaternion(b.spin);
    return true;
  }

  /** What the cruise drive flies to for target `id`: a wreck's field, an outpost's world; any other id is itself. */
  cruiseTarget(id: string | null): string | null {
    const w = this.wreck(id);
    if (w) return this.fieldId(w);
    const o = this.outpost(id);
    return o ? bodyTargetId(o.bodyName) : id;
  }

  // --- what the player knows --------------------------------------------------

  /** May the player target it: a wreck seen, an outpost found. */
  known(id: string): boolean {
    if (this.wreck(id)) return this.has(id, 'seen');
    return this.outpost(id) !== null && this.has(id, 'found');
  }

  /** The ids the player may target. Allocates: for a key press or an open chart. */
  targets(): string[] {
    this.sync();
    return [...this.spec.wrecks, ...this.spec.outposts].map((s) => s.id).filter((id) => this.known(id));
  }

  /** Seen, not read: what Tab offers first. */
  newContact(): string | null {
    this.sync();
    return this.spec.wrecks.find((w) => this.has(w.id, 'seen') && !this.has(w.id, 'read'))?.id ?? null;
  }

  siteName(id: string): string {
    if (this.wreck(id)) return this.has(id, 'read') || this.has(id, 'salvaged') ? 'WRECK' : 'UNKNOWN CONTACT';
    const o = this.outpost(id);
    return o ? `OUTPOST · ${o.bodyName}` : id;
  }

  siteKind(id: string): string {
    if (!this.wreck(id)) return 'outpost';
    return this.has(id, 'salvaged') ? 'wreck · emptied' : this.has(id, 'read') ? 'wreck' : 'no transponder';
  }

  /** The outposts a read wreck points to and that are not found: their worlds, for the chart. */
  suspects(): OutpostSpec[] {
    this.sync();
    return this.spec.outposts.filter((o) => this.pointedTo(o) && !this.has(o.id, 'found'));
  }

  /** What to do next to learn CORE (S6). */
  lead(): Lead | null {
    this.sync();
    if (this.o.universe.ship.knows(TAUGHT)) return null;
    for (const o of this.spec.outposts) {
      if (this.has(o.id, 'found')) return { step: 'outpost', world: o.bodyName };
      if (this.pointedTo(o)) return { step: 'world', world: o.bodyName };
    }
    const w = this.spec.wrecks.find((x) => x.outpostId !== null);
    if (!w) return null;
    return { step: this.has(w.id, 'seen') ? 'contact' : 'belt' };
  }

  // --- T ----------------------------------------------------------------------

  /** T with `targetId` as the nav target: a site's scan, why not, or null (none of ours). */
  scan(targetId: string | null): SiteScan {
    this.sync();
    const ship = this.o.universe.flight.worldPosition;
    const w = this.wreck(targetId);
    if (w) {
      if (!this.siteWorld(w.id, this.at) || !(this.at.distanceTo(ship) - WRECK_RADIUS_KM <= ASTEROID_SCAN_RANGE_KM)) {
        return { refuse: `${this.siteName(w.id)} BEYOND ARRAY RANGE` };
      }
      return { scan: this.wreckScan(w) };
    }
    // Landed beside a found outpost T reads it, with it, its world or nothing as the target.
    const near = this.outpostHere();
    if (near && (targetId === null || targetId === near.id || targetId === bodyTargetId(near.bodyName))) {
      return { scan: this.outpostScan(near) };
    }
    return this.outpost(targetId) ? { refuse: `LAND WITHIN ${LEARN_KM} KM TO READ THE OUTPOST` } : null;
  }

  /** The found outpost the ship stands within LEARN_KM of, or null. */
  outpostHere(): OutpostSpec | null {
    const u = this.o.universe;
    if (!u.flight.grounded || !u.shipParent) return null;
    for (const o of this.spec.outposts) {
      if (o.bodyId !== u.shipParent.spec.id || !this.has(o.id, 'found')) continue;
      if (this.siteWorld(o.id, this.at) && this.at.distanceTo(u.flight.worldPosition) <= LEARN_KM) return o;
    }
    return null;
  }

  private onScan(s: ScanResult): void {
    this.sync();
    const w = this.wreck(s.targetId);
    if (w) {
      const o = this.spec.outposts.find((x) => x.id === w.outpostId);
      if (this.act(w.id, 'read') && o) bus.emit('log', { text: `LAST CONTACT — ${o.bodyName.toUpperCase()} · SCAN THAT WORLD`, tone: 'good' });
      return;
    }
    const at = this.outpost(s.targetId);
    if (at) {
      if (!this.has(at.id, 'learned')) {
        const teaches = this.o.universe.ship.learn(TAUGHT) ? TAUGHT : null;
        this.act(at.id, 'learned', NOTHING, teaches);
        if (teaches) bus.emit('log', { text: 'LEARNED — CORE · THE PRINTER CAN BUILD IT', tone: 'good' });
      }
      return;
    }
    for (const o of this.spec.outposts) {
      if (o.bodyId !== s.targetId || !this.pointedTo(o) || !this.act(o.id, 'found')) continue;
      const name = this.siteName(o.id);
      // The world or nothing is the target: now the place on it is, so L goes there.
      const take = this.target === null || this.target === bodyTargetId(o.bodyName);
      bus.emit('log', { text: `OUTPOST FOUND — ${o.bodyName.toUpperCase()} · ${take ? 'L TO LAND THERE' : 'TAB TO TARGET'}`, tone: 'good' });
      if (take) bus.emit('target:changed', { id: o.id, name });
    }
  }

  private wreckScan(w: WreckSpec): ScanResult {
    const o = this.spec.outposts.find((x) => x.id === w.outpostId);
    const aboard = PART_IDS.filter((p) => w.parts[p] > 0).map((p) => `${w.parts[p]} ${p}`).join(' · ');
    return siteScan(w.id, `Wreck — ${this.system?.name ?? ''} belt`, [
      ['class', 'wreck, no power'],
      ['salvage', this.has(w.id, 'salvaged') ? 'emptied' : aboard],
      ['last contact', o ? o.bodyName : 'none on record'],
    ], w.story);
  }

  private outpostScan(o: OutpostSpec): ScanResult {
    return siteScan(o.id, `Outpost — ${o.bodyName}`, [
      ['class', 'outpost, automatic'],
      ['crew', 'none'],
      ['pattern', 'core · 4 circuit'],
    ], o.story);
  }

  // --- B ----------------------------------------------------------------------

  isWreck(id: string | null): boolean {
    return this.wreck(id) !== null;
  }

  /** Why the wreck may not be salvaged now, or null. */
  salvageRefusal(id: string): 'salvaged' | 'hold-full' | null {
    const w = this.wreck(id);
    if (!w || this.has(id, 'salvaged')) return 'salvaged';
    return this.o.universe.cargo.freeKg < partsKg(w.parts) ? 'hold-full' : null;
  }

  /** Empty the wreck into the hold: all of it, once. False (nothing changed) when refused. */
  salvage(id: string): boolean {
    const w = this.wreck(id);
    if (!w || this.salvageRefusal(id) !== null || !stowParts(this.o.universe.cargo, w.parts)) return false;
    this.act(id, 'salvaged', w.parts);
    return true;
  }

  // --------------------------------------------------------------------------

  private has(id: string, mark: SiteMark): boolean {
    return this.o.worldState.siteHas(id, mark);
  }

  private pointedTo(o: OutpostSpec): boolean {
    return this.spec.wrecks.some((w) => w.outpostId === o.id && this.has(w.id, 'read'));
  }

  /** Mark it and say so, once. */
  private act(site: string, mark: SiteMark, partsIn: Readonly<Record<PartId, number>> = NOTHING, teaches: PrintId | null = null): boolean {
    if (!this.o.worldState.markSite(site, mark)) return false;
    bus.emit('site:action', { site, mark, partsIn, teaches });
    this.o.onAct?.();
    return true;
  }

  private sync(): void {
    const sys = this.o.universe.system ?? null;
    if (sys === this.system) return;
    this.system = sys;
    this.spec = sys ? sitesFor(sys, this.o.universe.startPlace()) : NO_SITES;
    this.radii.clear();
  }

  private wreck(id: string | null): WreckSpec | null {
    if (!isSiteId(id)) return null;
    this.sync();
    for (const w of this.spec.wrecks) if (w.id === id) return w;
    return null;
  }

  private outpost(id: string | null): OutpostSpec | null {
    if (!isSiteId(id)) return null;
    this.sync();
    for (const o of this.spec.outposts) if (o.id === id) return o;
    return null;
  }

  private bodyOf(o: OutpostSpec): SiteBody | null {
    for (const b of this.o.universe.allBodies()) if (b.spec.id === o.bodyId) return b;
    return null;
  }

  private fieldId(w: WreckSpec): string {
    return `field:${this.system?.id ?? ''}:${w.field}`;
  }
}

/**
 * The rocks and the wrecks as one: what parks a ship at a thing, or draws a
 * beam to it, asks here and need not know which it is.
 */
export function rocksAndWrecks(
  belt: Pick<Belt, 'asteroidWorld' | 'asteroidVelocity' | 'asteroidSpec'>,
  sites: Pick<Sites, 'isWreck' | 'siteWorld' | 'siteVelocity' | 'siteRadius'>,
): {
  asteroidWorld(id: string, out: MutableVec3Like): boolean;
  asteroidVelocity(id: string, out: MutableVec3Like): boolean;
  asteroidSpec(id: string): { readonly radiusKm: number } | null;
} {
  return {
    asteroidWorld: (id, out) => (sites.isWreck(id) ? sites.siteWorld(id, out) : belt.asteroidWorld(id, out)),
    asteroidVelocity: (id, out) => (sites.isWreck(id) ? sites.siteVelocity(id, out) : belt.asteroidVelocity(id, out)),
    asteroidSpec: (id) => (sites.isWreck(id) ? { radiusKm: sites.siteRadius(id) } : belt.asteroidSpec(id)),
  };
}
