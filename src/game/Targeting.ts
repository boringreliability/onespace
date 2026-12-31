/**
 * Targeting — owns the ONE current nav target.
 *
 * `Hud.setTarget()` was built in full (bracket, range, edge clamp) and only
 * ever called by review shots; `Tab` was bound to `cycleTarget` and nothing
 * read it; a selection on the local chart only cleared the glass (GAMEPLAY
 * B2). This module closes all three:
 *
 *  - `Tab` cycles bodies and vessels, ordered by angle from the nose.
 *  - A chart selection (`target:changed` from SystemMap) sets the same target.
 *  - Every frame the target is projected and handed to the HUD with range,
 *    closing speed and ETA.
 *
 * Contract shared with the other modules: body ids are `body:<spec.name>`,
 * vessel ids are the blueprint id, and every change is announced on the
 * existing `target:changed`. The cruise drive reads that to steer.
 *
 * It also places the distant-world dots, because "brighter when targeted" is
 * the one thing the dots need to know and this is where it is known.
 */

import { Vector3 } from 'three';

import type { EngineContext, GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { config } from '@/core/Config';
import { shotOwnsScene } from '@/game/Shots';
import type { Traffic } from '@/game/Traffic';
import type { Universe, UniverseBody } from '@/game/Universe';
import { projectToScreen, type ScreenPoint } from '@/game/flightAids';
import { MAX_CONTACT_BRACKETS, selectContacts, type ContactIn } from '@/game/contacts';
import { WorldPointMarker } from '@/game/worldMarker';
import {
  TargetSelection,
  bodyTargetId,
  closingSpeed,
  targetEtaSeconds,
  nextTargetId,
  orderByNoseAngle,
  targetRangeKm,
  type NamedBody,
  type TargetCandidate,
} from '@/game/targets';
import { beltTargetName, type Belt } from '@/game/Belt';
import { FIELD_RADIUS_KM } from '@/gen/belt';
import { isSiteId } from '@/gen/siteIds';
import { isDroneId } from '@/ship/drone';
import type { Places } from '@/game/places';
import { UNSCANNED, type KnowledgeSource } from '@/game/Knowledge';
import { BodyDotsRenderer, registerBodyDotsShots } from '@/render/BodyDots';
import { MutableViewState } from '@/render/ViewState';
import type { Hud, HudContact, HudTarget } from '@/ui/Hud';

/** Slots in the dot renderer. Generated systems stay well under this. */
const DOT_CAPACITY = 96;
/** Dot brightness, 0..1: dim for the sky, full for the nav target. */
const DOT_DIM = 0.22;
const DOT_TARGET = 1;

export interface TargetingOptions {
  readonly universe: Universe;
  readonly traffic?: Traffic | null;
  readonly hud?: Hud | null;
  /** [v4-mining] Field and asteroid targets resolve through it. Absent: v3 behaviour. */
  readonly belt?: Pick<
    Belt,
    'nearestField' | 'fieldWorld' | 'fieldVelocity' | 'asteroidWorld' | 'asteroidVelocity' | 'asteroidsNearSurface' | 'asteroidSpec'
  > | null;
  /** [v5] Sub-plan 2: the wrecks and outposts the player knows of. */
  readonly sites?: Pick<Places, 'targets' | 'newContact' | 'known' | 'siteWorld' | 'siteVelocity' | 'siteRadius' | 'siteName' | 'siteKind'> | null;
  /** [v5] Sub-plan 3: a world's class is told once it is known. Absent: always. */
  readonly knowledge?: KnowledgeSource | null;
}

/** [v4-mining] Asteroids whose surface is within this range of the ship join the Tab cycle. */
export const TAB_ASTEROID_RANGE_KM = 150;

type MutableHudTarget = { -readonly [K in keyof HudTarget]: HudTarget[K] };
type MutableContact = { -readonly [K in keyof ContactIn]: ContactIn[K] };

/** Seconds between refreshes of the contact id cache (Traffic.contactAt allocates). */
const CONTACT_REFRESH_S = 1;

export class Targeting implements GameModule {
  readonly name = 'targeting';

  readonly dots = new BodyDotsRenderer({ capacity: DOT_CAPACITY }, config.quality);

  private readonly universe: Universe;
  private readonly traffic: Traffic | null;
  private readonly hud: Hud | null;
  private readonly belt: NonNullable<TargetingOptions['belt']> | null;
  private readonly sites: NonNullable<TargetingOptions['sites']> | null;
  /** [v5] A new contact Tab has already offered: it is offered first once, then in its turn. */
  private offered: string | null = null;
  private readonly selection = new TargetSelection();
  private offs: Array<() => void> = [];

  /** Resolved each frame: the targeted body, or null for a vessel / nothing. */
  private body: UniverseBody | null = null;
  /** [v4-mining] Radius the range is measured to for a field or asteroid target, km. */
  private beltRadius = 0;
  private targetName = '';
  private targetKind = '';
  private readonly knowledge: KnowledgeSource | null;
  /** The knowledge `targetKind` was written from: a scan of the target changes it. */
  private kindAt = 0;
  /** The targeted body's name, cached at selection so resolving never slices. */
  private bodyName: string | null = null;

  // Preallocated (ARCHITECTURE §5).
  private readonly shipWorld = new Vector3();
  private readonly shipVel = new Vector3();
  private readonly tgtWorld = new Vector3();
  private readonly tgtVel = new Vector3();
  private readonly prevVesselWorld = new Vector3();
  private hasPrevVessel = false;
  private readonly rel = new Vector3();
  private readonly relVel = new Vector3();
  private readonly render = new Vector3();
  private readonly screen: ScreenPoint = { x: 0, y: 0, behind: false };
  private readonly view = new MutableViewState();
  /** v3 A8: the bracket's direction is damped in world space, not on screen. */
  private readonly tgtMarker = new WorldPointMarker();
  private readonly marked = new Vector3();
  private hadTarget = false;

  // --- v3: contact brackets ------------------------------------------------
  private contactIds: string[] = [];
  private contactRefresh = 0;
  private contactCountSeen = -1;
  private readonly contactIn: MutableContact[] = [];
  private readonly contactWorld: Vector3[] = [];
  private readonly contactMarkers: WorldPointMarker[] = [];
  private readonly contactPick: number[] = [];
  private readonly hudContacts: HudContact[] = [];
  private readonly hudTarget: MutableHudTarget = {
    id: '',
    name: '',
    x: 0,
    y: 0,
    behind: false,
    distanceKm: 0,
    kind: '',
    closingKmS: 0,
    etaS: null,
  };

  constructor(opts: TargetingOptions) {
    this.universe = opts.universe;
    this.traffic = opts.traffic ?? null;
    this.hud = opts.hud ?? null;
    this.belt = opts.belt ?? null;
    this.sites = opts.sites ?? null;
    this.knowledge = opts.knowledge ?? null;
    for (let i = 0; i < MAX_CONTACT_BRACKETS; i++) {
      this.contactPick.push(0);
      this.hudContacts.push({ x: 0, y: 0, behind: false });
    }
  }

  /** The current target id, or null. Read-only view for other modules. */
  get targetId(): string | null {
    return this.selection.id;
  }

  init(ctx: EngineContext): void {
    ctx.scene.add(this.dots.object3d);
    registerBodyDotsShots(this.dots);

    this.offs.push(
      bus.on('target:changed', ({ id }) => {
        // Our own announcements come back through here too; `apply` reports
        // no change for them, which is what stops the echo.
        if (!this.selection.apply(id, this.namedBodies())) return;
        this.onSelectionChanged();
        // Re-announce only when the id had to be canonicalised, so listeners
        // never act on a form the contract does not define.
        if (this.selection.id !== id) this.announce();
      }),
      bus.on('system:entered', () => this.dots.setCount(0)),
      // [v5] A wreck read or emptied is called something else.
      bus.on('site:action', ({ site }) => {
        if (site === this.selection.id) this.onSelectionChanged();
      }),
    );
  }

  update(dt: number, ctx: EngineContext): void {
    if (shotOwnsScene()) {
      // A shot may be judging the dots themselves; keep them easing, but
      // never place them or touch the HUD bracket the shot set.
      this.dots.update(dt, ctx, this.view);
      return;
    }
    if (this.universe.paused) {
      this.dots.object3d.visible = false;
      return;
    }
    this.dots.object3d.visible = true;

    const flight = this.universe.flight;
    // [v4-mining] The ship on the orbit clock (state + velocity × substep
    // carry): bodies and belt rocks are placed on that clock, and at a
    // field's ~30 km/s the carry alone is up to ~0.25 km of range.
    this.shipWorld.copy(flight.renderWorldPosition);
    // The ship's world velocity: its parent-relative velocity plus the frame's.
    this.shipVel.copy(flight.velocity);
    const parent = this.universe.shipParent;
    if (parent) this.shipVel.add(parent.worldVelocity);

    if (ctx.input.pressed('cycleTarget')) this.cycle(flight.forward);

    const found = this.resolve(dt);
    if (!found && this.selection.id !== null) {
      // The body left with its system, or the vessel was released.
      this.selection.apply(null, []);
      this.onSelectionChanged();
      this.announce();
    }

    this.placeDots(ctx);
    this.dots.update(dt, ctx, this.view);

    if (!this.hud) return;
    this.publishContacts(dt, ctx);
    if (!found) {
      this.hud.setTarget(null);
      this.hadTarget = false;
      return;
    }
    this.publish(dt, ctx);
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.dots.object3d.removeFromParent();
    this.dots.dispose();
  }

  // -------------------------------------------------------------------------

  private cycle(nose: Vector3): void {
    // Allocates: runs once per key press, never per frame.
    const cands: TargetCandidate[] = [];
    for (const b of this.universe.allBodies()) {
      cands.push({
        id: bodyTargetId(b.spec.name),
        name: b.spec.name,
        rel: new Vector3().subVectors(b.world, this.shipWorld),
      });
    }
    const t = this.traffic;
    if (t) {
      for (let i = 0; i < t.contactCount; i++) {
        const c = t.contactAt(i);
        if (c) cands.push({ id: c.id, name: c.name, rel: new Vector3().subVectors(c.world, this.shipWorld) });
      }
    }
    const belt = this.belt;
    if (belt) {
      // [v4-mining] Asteroids near the ship, and the nearest field from outside it.
      const ids: string[] = [];
      belt.asteroidsNearSurface(this.shipWorld, TAB_ASTEROID_RANGE_KM, ids);
      for (const id of ids) {
        const w = new Vector3();
        if (belt.asteroidWorld(id, w)) cands.push({ id, name: beltTargetName(id) ?? id, rel: w.sub(this.shipWorld) });
      }
      const f = belt.nearestField();
      const w = new Vector3();
      if (f && belt.fieldWorld(f.id, w) && w.distanceTo(this.shipWorld) > f.radiusKm) {
        cands.push({ id: f.id, name: beltTargetName(f.id, this.universe.system?.name) ?? f.id, rel: w.sub(this.shipWorld) });
      }
    }
    const sites = this.sites;
    if (sites) {
      for (const id of sites.targets()) {
        const w = new Vector3();
        if (sites.siteWorld(id, w)) cands.push({ id, name: sites.siteName(id), rel: w.sub(this.shipWorld) });
      }
    }
    const ordered = orderByNoseAngle(cands, nose).map((c) => c.id);
    const contact = sites?.newContact() ?? null;
    const first = contact !== null && contact !== this.offered && contact !== this.selection.id;
    if (first) this.offered = contact;
    const next = first ? contact : nextTargetId(ordered, this.selection.id);
    if (next === null) {
      bus.emit('log', { text: 'NO CONTACTS TO TARGET', tone: 'warn' });
      return;
    }
    if (this.selection.apply(next, [])) {
      this.onSelectionChanged();
      this.announce();
    }
  }

  /**
   * Find the target's world position and velocity this frame. Allocation-free:
   * bodies by name, vessels through Traffic's copy-out accessor.
   */
  private resolve(dt: number): boolean {
    const id = this.selection.id;
    this.body = null;
    this.beltRadius = 0;
    if (id === null) return false;

    // [v4-mining] Asteroids and fields, through the Belt (allocation-free).
    const belt = this.belt;
    if (belt && id.startsWith('ast:')) {
      const a = belt.asteroidSpec(id);
      if (!a || !belt.asteroidWorld(id, this.tgtWorld) || !belt.asteroidVelocity(id, this.tgtVel)) return false;
      this.beltRadius = a.radiusKm;
      return true;
    }
    if (belt && id.startsWith('field:')) {
      if (!belt.fieldWorld(id, this.tgtWorld) || !belt.fieldVelocity(id, this.tgtVel)) return false;
      // To the edge, so the cruise drive drops out ahead of the field.
      this.beltRadius = FIELD_RADIUS_KM;
      return true;
    }

    if (this.sites && (isSiteId(id) || isDroneId(id))) {
      if (!this.sites.known(id) || !this.sites.siteWorld(id, this.tgtWorld) || !this.sites.siteVelocity(id, this.tgtVel)) return false;
      this.beltRadius = this.sites.siteRadius(id);
      return true;
    }

    const name = this.bodyName;
    if (name !== null) {
      for (const b of this.universe.allBodies()) {
        if (b.spec.name === name) {
          this.body = b;
          this.tgtWorld.copy(b.world);
          this.tgtVel.copy(b.worldVelocity);
          return true;
        }
      }
      return false;
    }

    if (!this.traffic || !this.traffic.vesselWorld(id, this.tgtWorld)) return false;
    // Traffic keeps no velocity; difference the position. Exact enough for a
    // closing-speed readout and costs nothing.
    if (this.hasPrevVessel && dt > 0) {
      this.tgtVel.subVectors(this.tgtWorld, this.prevVesselWorld).divideScalar(dt);
    } else {
      this.tgtVel.copy(this.shipVel); // first frame: assume station-keeping
    }
    this.prevVesselWorld.copy(this.tgtWorld);
    this.hasPrevVessel = true;
    return true;
  }

  private publish(dt: number, ctx: EngineContext): void {
    if (this.body && this.knowledge && this.knowledge.version !== this.kindAt) this.onSelectionChanged();
    const h = this.hudTarget;
    this.rel.subVectors(this.tgtWorld, this.shipWorld);
    this.relVel.subVectors(this.tgtVel, this.shipVel);
    const closing = closingSpeed(this.rel, this.relVel);
    const range = targetRangeKm(this.rel.length(), this.body ? this.body.spec.radius : this.beltRadius);

    // Damped in world space from the ship, held at the exact range, then
    // projected through this frame's camera: glued to the target under any
    // camera rotation, lag or shake. A newly selected target slews across in
    // world space; the first target after none starts on it.
    if (!this.hadTarget) this.tgtMarker.reset();
    this.hadTarget = true;
    this.tgtMarker.step(this.shipWorld, this.tgtWorld, dt);
    this.tgtMarker.point(this.shipWorld, this.marked);
    ctx.origin.toRender(this.marked, this.render);
    projectToScreen(this.render.x, this.render.y, this.render.z, 1, ctx.camera, ctx.width, ctx.height, this.screen);

    h.id = this.selection.id ?? '';
    h.name = this.targetName;
    h.kind = this.targetKind;
    h.x = this.screen.x;
    h.y = this.screen.y;
    h.behind = this.screen.behind;
    h.distanceKm = range;
    h.closingKmS = closing;
    h.etaS = targetEtaSeconds(range, closing, this.universe.flight.cruising);
    this.hud!.setTarget(h);
  }

  /**
   * v3 F: faint brackets on vessels within range, no Tab needed. Ids are cached
   * (Traffic.contactAt allocates) and refreshed when the fleet changes and once
   * a second; positions come through the copy-out `vesselWorld` every frame.
   */
  private publishContacts(dt: number, ctx: EngineContext): void {
    const t = this.traffic;
    if (!t) {
      this.hud!.setContacts(this.hudContacts, 0);
      return;
    }
    this.contactRefresh -= dt;
    if (t.contactCount !== this.contactCountSeen || this.contactRefresh <= 0) this.refreshContactIds(t);

    const ids = this.contactIds;
    for (let i = 0; i < ids.length; i++) {
      const c = this.contactIn[i]!;
      const w = this.contactWorld[i]!;
      if (t.vesselWorld(ids[i]!, w)) {
        c.dx = w.x - this.shipWorld.x;
        c.dy = w.y - this.shipWorld.y;
        c.dz = w.z - this.shipWorld.z;
        // Every contact's marker runs, bracketed or not, so one that comes
        // into range starts where it is rather than slewing from stale history.
        this.contactMarkers[i]!.step(this.shipWorld, w, dt);
      } else {
        c.dx = Number.NaN;
      }
    }
    const n = selectContacts(this.contactIn, this.selection.id, this.contactPick);
    for (let k = 0; k < n; k++) {
      const i = this.contactPick[k]!;
      this.contactMarkers[i]!.point(this.shipWorld, this.marked);
      ctx.origin.toRender(this.marked, this.render);
      projectToScreen(this.render.x, this.render.y, this.render.z, 1, ctx.camera, ctx.width, ctx.height, this.screen);
      const hc = this.hudContacts[k]!;
      hc.x = this.screen.x;
      hc.y = this.screen.y;
      hc.behind = this.screen.behind;
    }
    this.hud!.setContacts(this.hudContacts, n);
  }

  /** Allocates: on fleet changes and once a second, never per frame. */
  private refreshContactIds(t: Traffic): void {
    this.contactRefresh = CONTACT_REFRESH_S;
    this.contactCountSeen = t.contactCount;
    const ids: string[] = [];
    for (let i = 0; i < t.contactCount; i++) {
      const c = t.contactAt(i);
      if (c) ids.push(c.id);
    }
    const same = ids.length === this.contactIds.length && ids.every((id, i) => id === this.contactIds[i]);
    if (same) return;
    this.contactIds = ids;
    while (this.contactWorld.length < ids.length) {
      this.contactWorld.push(new Vector3());
      this.contactMarkers.push(new WorldPointMarker());
    }
    this.contactIn.length = 0;
    for (let i = 0; i < ids.length; i++) {
      this.contactIn.push({ id: ids[i]!, dx: 0, dy: 0, dz: 0 });
      this.contactMarkers[i]!.reset();
    }
  }

  /** Dots for every body that has no visible disc of its own. */
  private placeDots(ctx: EngineContext): void {
    const bodies = this.universe.allBodies();
    const n = Math.min(bodies.length, this.dots.capacity);
    this.dots.setCount(n);
    for (let i = 0; i < n; i++) {
      const b = bodies[i]!;
      // A streamed-in world stays hidden while its shaders compile; the dot
      // covers that gap and fades as the disc arrives.
      const disc = b.planet !== null && b.planet.object3d.visible;
      ctx.origin.toRender(b.world, this.render);
      const bright = disc ? 0 : b === this.body ? DOT_TARGET : DOT_DIM;
      this.dots.setDot(i, this.render.x, this.render.y, this.render.z, bright);
    }
  }

  private onSelectionChanged(): void {
    this.hasPrevVessel = false;
    this.kindAt = this.knowledge?.version ?? 0;
    const id = this.selection.id;
    this.bodyName = id !== null && id.startsWith('body:') ? id.slice(5) : null;
    if (id === null) {
      this.targetName = '';
      this.targetKind = '';
      return;
    }
    if (id.startsWith('body:')) {
      const name = id.slice(5);
      const b = this.universe.allBodies().find((x) => x.spec.name === name);
      this.targetName = name;
      const cls = b && (this.knowledge?.knowsBody(b.spec.id) ?? true) ? b.spec.type : UNSCANNED;
      this.targetKind = b ? (b.spec.isMoon ? `moon · ${cls}` : cls) : '';
      return;
    }
    if (id.startsWith('ast:') || id.startsWith('field:')) {
      this.targetName = beltTargetName(id, this.universe.system?.name) ?? id;
      this.targetKind = id.startsWith('ast:') ? 'asteroid' : 'field';
      return;
    }
    if (this.sites && (isSiteId(id) || isDroneId(id))) {
      this.targetName = this.sites.siteName(id);
      this.targetKind = this.sites.siteKind(id);
      return;
    }
    const t = this.traffic;
    let name = id;
    if (t) {
      for (let i = 0; i < t.contactCount; i++) {
        const c = t.contactAt(i);
        if (c && c.id === id) name = c.name;
      }
    }
    this.targetName = name;
    this.targetKind = 'vessel';
  }

  private announce(): void {
    bus.emit('target:changed', { id: this.selection.id, name: this.selection.id ? this.targetName : null });
  }

  private namedBodies(): NamedBody[] {
    return this.universe.allBodies().map((b) => ({ id: b.spec.id, name: b.spec.name }));
  }
}
