/**
 * v5 sub-plan 4 — the mine drones at work (DESIGN-4-drone).
 *
 * ship/drone.ts says what one does with time; this module keeps the ones that
 * are out, wherever they are, and gives each the play time that has passed:
 * in this system or another, at ×1 or ×100. It also says where each one is
 * now, and does what the player may do with it: set it out at a rock, take
 * what it has stored, pack it down.
 *
 * The books: a drone's store and its rocks change together, every frame, but
 * the log hears of it once per action. What a drone has taken since its last
 * `drone:action` is kept (`unbooked`) and goes out with the next one; a save
 * asks for it with `book()`. Every action carries the drone's state after it,
 * so a reload that only has the WAL puts the store and the rocks right at once.
 *
 * Where it stands: just off its rock, and when the ship is near, on the ship's
 * side of it, so it can be seen (a rock is up to 8 km across). That is why
 * reach is measured to the ROCK: beside the rock is beside the drone.
 */

import { Vector3, type Quaternion } from 'three';

import type { EngineContext, GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { beltFieldName, type Belt, type MutableVec3Like } from '@/game/Belt';
import type { MiningOperation } from '@/game/Mining';
import { MINE_MAX_REL_KMS, MINE_MIN_KG, MINE_RANGE_KM, formatKg } from '@/game/miningRules';
import type { WorldState } from '@/game/worldState';
import { fieldRocks, type AsteroidSpec, type Resource } from '@/gen/belt';
import { stowKg, stowParts, takePart, type Cargo } from '@/ship/cargo';
import { advance, droneStatus, freeDroneId, type DroneAction, type DroneRecord, type DroneStatus, type RockBooks } from '@/ship/drone';
import { partWeightKg } from '@/ship/recipes';

/** The drone itself, km: what a range to it is measured to. */
export const DRONE_RADIUS_KM = 0.012;
/** How far off its rock's surface it stands, and how far to the side of the straight line to the ship, km. */
const HOVER_KM = 0.12;
const ASIDE_KM = 0.07;
/** Where each of the four stands round that line, radians from the ship's right towards its up. */
const CORNERS = [Math.PI * 0.8, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.4];
/** The ship this near its rock (surface): it comes round to the ship's side, and a rock it empties is seen to break. */
const MEET_KM = 30;
/** Play seconds it takes to come round, and to go to the next rock. */
const TURN_S = 3;
const MOVE_S = 20;

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** What Drones reads of the universe. `Universe` satisfies it. */
export interface DronesWorld {
  readonly system: { readonly id: string; readonly seed: number; readonly name: string } | null | undefined;
  readonly playSeconds: number;
  readonly cargo: Cargo | null;
  readonly shipParent: { readonly worldVelocity: Vec3 } | null;
  readonly flight: { readonly worldPosition: Vec3; readonly renderWorldPosition?: Vec3; readonly velocity: Vec3; readonly orientation?: Quaternion };
}

export interface DronesOptions {
  readonly universe: DronesWorld;
  readonly belt: Pick<Belt, 'fieldWorld' | 'fieldVelocity' | 'isDestroyed'>;
  readonly worldState: Pick<WorldState, 'depleted' | 'deplete'>;
  /** After every action, when the journal has it: SaveGame's `criticalActions`. */
  readonly onAct?: () => void;
}

/** One drone as a screen shows it. */
export interface DroneView {
  readonly id: string;
  readonly name: string;
  readonly resource: Resource;
  readonly storeKg: number;
  readonly status: DroneStatus;
  /** Its field; in another system the name says which. */
  readonly place: string;
  readonly here: boolean;
}

/** One as it is drawn: where it is (world km), and the way from its rock to it. */
export interface DroneBody {
  readonly id: string;
  readonly world: Vector3;
  readonly out: Readonly<Vector3>;
  readonly working: boolean;
}

export type DroneRefusal = 'elsewhere' | 'range' | 'speed' | 'hold-full';

interface Drone {
  readonly rec: DroneRecord;
  readonly rocks: readonly AsteroidSpec[];
  /** kg taken from each rock since its last action. */
  readonly unbooked: Map<string, number>;
  status: DroneStatus;
  /** From the rock's centre to where it stands, a unit vector, world axes. */
  readonly dir: Vector3;
  /** Its place in the field, km from the field's centre. */
  readonly at: Vector3;
  /** Where it set off from when it last changed rock, and how much of that trip is left, 1..0. */
  readonly from: Vector3;
  trip: number;
  shownRock: number;
  readonly op: { asteroidId: string; resource: Resource; source: Vector3; impact: Vector3 };
  readonly body: { id: string; world: Vector3; out: Vector3; working: boolean };
}

export function droneName(id: string): string {
  return `DRONE ${id.slice(id.indexOf(':') + 1)}`;
}

export class Drones implements GameModule {
  readonly name = 'drones';

  private readonly o: DronesOptions;
  private list_: Drone[] = [];
  private lastS: number;
  private readonly ops: MiningOperation[] = [];
  private readonly shown_: DroneBody[] = [];
  /** The rocks that were still there when the drone at work took from them. */
  private readonly touched: string[] = [];
  private working: Drone | null = null;
  /** The rocks as `advance` sees them: WorldState, and what the drone at work must still book. */
  private readonly books: RockBooks = {
    depleted: (id, r) => this.o.worldState.depleted(id)[r],
    take: (id, r, kg) => {
      const there = !this.o.belt.isDestroyed(id);
      this.o.worldState.deplete(id, r, kg);
      const u = this.working!.unbooked;
      u.set(id, (u.get(id) ?? 0) + kg);
      if (there) this.touched.push(id);
    },
  };

  private readonly field = new Vector3();
  private readonly vel = new Vector3();
  private readonly want = new Vector3();
  private readonly side = new Vector3();
  private readonly side2 = new Vector3();

  constructor(opts: DronesOptions) {
    this.o = opts;
    this.lastS = opts.universe.playSeconds;
  }

  update(_dt: number, _ctx: EngineContext): void {
    const s = this.settle();
    this.ops.length = 0;
    this.shown_.length = 0;
    for (const d of this.list_) if (this.isHere(d)) this.stand(d, s);
  }

  /** Give every drone the play time that has passed; returns it. */
  private settle(): number {
    const now = this.o.universe.playSeconds;
    const s = now - this.lastS;
    this.lastS = now;
    if (!(s > 0)) return 0;
    for (const d of this.list_) {
      const before = d.status;
      this.working = d;
      this.touched.length = 0;
      d.status = advance(d.rec, d.rocks, this.books, s);
      this.working = null;
      for (const id of this.touched) this.brokeUp(d, id);
      if (d.status === before || d.status === 'mining') continue;
      const what = d.rec.resource.toUpperCase();
      if (d.status === 'full') this.log(`${droneName(d.rec.id)} FULL — ${formatKg(d.rec.storeKg)} KG ${what}`, 'good');
      else this.log(`${droneName(d.rec.id)} — NO ${what} LEFT IN THE FIELD`, 'warn');
    }
    return s;
  }

  private brokeUp(d: Drone, id: string): void {
    if (!this.isHere(d) || !this.o.belt.isDestroyed(id)) return;
    const a = d.rocks.find((r) => r.id === id);
    if (a && this.surfaceKm(d, a) <= MEET_KM) bus.emit('asteroid:destroyed', { asteroidId: id });
  }

  // --- the save ----------------------------------------------------------------

  /** Put what they have mined in the log: one `work` action for each that has mined since its last. */
  book(): void {
    this.settle();
    for (const d of this.list_) if (d.unbooked.size > 0) this.act('work', d, 0);
  }

  snapshot(): DroneRecord[] {
    return this.list_.map((d) => structuredClone(d.rec));
  }

  /** Replace them with the saved ones. Announces nothing; time counts from now. */
  restore(saved: readonly DroneRecord[]): void {
    this.lastS = this.o.universe.playSeconds;
    this.ops.length = 0;
    this.shown_.length = 0;
    this.list_ = saved.map((r) => this.made(structuredClone(r)));
  }

  private made(rec: DroneRecord): Drone {
    const rocks = fieldRocks(rec.system.id, rec.system.seed, rec.field);
    // Any direction will do until a ship comes near; its own, so two do not start in one place.
    const a = ((rocks[rec.rock]?.seed ?? 0) % 628) / 100 + this.slot(rec.id);
    const dir = new Vector3(Math.cos(a), 0.3, Math.sin(a)).normalize();
    const d: Drone = {
      rec,
      rocks,
      unbooked: new Map(),
      status: droneStatus(rec, rocks, this.books),
      dir,
      at: new Vector3(),
      from: new Vector3(),
      trip: 0,
      shownRock: rec.rock,
      op: { asteroidId: rec.id, resource: rec.resource, source: new Vector3(), impact: new Vector3() },
      body: { id: rec.id, world: new Vector3(), out: dir, working: false },
    };
    this.spot(d, d.at);
    return d;
  }

  // --- what the player sees ------------------------------------------------------

  /** How many are out. */
  get count(): number {
    return this.list_.length;
  }

  list(): DroneView[] {
    return this.list_.map((d) => ({
      id: d.rec.id,
      name: droneName(d.rec.id),
      resource: d.rec.resource,
      storeKg: d.rec.storeKg,
      status: d.status,
      place: beltFieldName(d.rec.system.name, d.rec.field),
      here: this.isHere(d),
    }));
  }

  /** Is it in this system (a target, a mark on the chart)? */
  has(id: string | null): boolean {
    return this.here(id) !== null;
  }

  /** The ids in this system. Allocates: for a key press or an open chart. */
  targets(): string[] {
    return this.list_.filter((d) => this.isHere(d)).map((d) => d.rec.id);
  }

  siteWorld(id: string, out: MutableVec3Like): boolean {
    const d = this.here(id);
    if (!d || !this.o.belt.fieldWorld(this.fieldId(d), out)) return false;
    out.x += d.at.x;
    out.y += d.at.y;
    out.z += d.at.z;
    return true;
  }

  /** The field's: what it does about its rock is slower than anything here asks. */
  siteVelocity(id: string, out: MutableVec3Like): boolean {
    const d = this.here(id);
    return d !== null && this.o.belt.fieldVelocity(this.fieldId(d), out);
  }

  siteKind(id: string): string {
    const d = this.here(id);
    return d ? `mining drone · ${d.rec.resource}` : 'mining drone';
  }

  /** The field it is in: where cruise goes. */
  fieldOf(id: string): string | null {
    const d = this.here(id);
    return d ? this.fieldId(d) : null;
  }

  /** The rock it stands at, where L parks and reach is measured: its centre. False for one not here. */
  rockWorld(id: string, out: MutableVec3Like): boolean {
    const d = this.here(id);
    if (!d || !this.o.belt.fieldWorld(this.fieldId(d), out)) return false;
    const o = this.rock(d).offsetKm;
    out.x += o[0];
    out.y += o[1];
    out.z += o[2];
    return true;
  }

  rockRadiusKm(id: string): number {
    const d = this.here(id);
    return d ? this.rock(d).radiusKm : 0;
  }

  /** The beams of the ones at work here. Read every frame, do not keep: the array and its objects are reused. */
  get operations(): readonly MiningOperation[] {
    return this.ops;
  }

  /** The ones in this system as they stand this frame. Reused as `operations`. */
  get shown(): readonly DroneBody[] {
    return this.shown_;
  }

  // --- what the player does ------------------------------------------------------

  /** Set one out at `rockId`, a rock of this system (Mining says whether the ship may, `placeAt`): its id, or null. */
  place(rockId: string, resource: Resource): string | null {
    const { universe: u, onAct } = this.o;
    const sys = u.system;
    const id = freeDroneId(this.list_.map((d) => d.rec.id));
    const m = /^ast:([^:]+):(\d+):(\d+)$/.exec(rockId);
    if (!sys || !m || m[1] !== sys.id || id === null || !u.cargo) return null;
    this.settle();
    if (!takePart(u.cargo, 'drone')) return null;
    const d = this.made({
      id,
      system: { id: sys.id, seed: sys.seed, name: sys.name },
      field: Number(m[2]),
      rock: Number(m[3]),
      resource,
      storeKg: 0,
    });
    // It comes from the ship, so that is where it starts.
    if (this.o.belt.fieldWorld(this.fieldId(d), this.field) && this.shipSide(d, this.rock(d))) {
      d.dir.copy(this.want);
      this.spot(d, d.at);
    }
    this.list_ = [...this.list_, d].sort((a, b) => a.rec.id.localeCompare(b.rec.id));
    this.act('place', d, 0);
    this.log(`${droneName(id)} SET OUT · ${resource.toUpperCase()}`, 'good');
    onAct?.();
    return id;
  }

  /** Why nothing can be collected from it, the ship being beside it, or null. */
  haulRefusal(id: string): 'store-empty' | 'hold-full' | null {
    const d = this.here(id);
    if (!d || d.rec.storeKg < MINE_MIN_KG) return 'store-empty';
    return (this.o.universe.cargo?.freeKg ?? 0) < MINE_MIN_KG ? 'hold-full' : null;
  }

  /** From its store to the hold, as much as fits: the kg. */
  haul(id: string): number {
    this.settle();
    const d = this.here(id);
    const cargo = this.o.universe.cargo;
    if (!d || !cargo || this.haulRefusal(id) !== null) return 0;
    const kg = stowKg(cargo, d.rec.resource, d.rec.storeKg);
    d.rec.storeKg -= kg;
    d.status = droneStatus(d.rec, d.rocks, this.books);
    this.act('haul', d, kg);
    this.o.onAct?.();
    return kg;
  }

  /** Why it cannot be packed down now, or null. What is in its store is not a reason: the screen asks first. */
  packRefusal(id: string): DroneRefusal | null {
    const u = this.o.universe;
    const d = this.here(id);
    if (!d || !this.o.belt.fieldVelocity(this.fieldId(d), this.vel)) return 'elsewhere';
    if (!(this.surfaceKm(d, this.rock(d)) <= MINE_RANGE_KM)) return 'range';
    const v = u.flight.velocity;
    const p = u.shipParent?.worldVelocity;
    const rel = Math.hypot(this.vel.x - v.x - (p?.x ?? 0), this.vel.y - v.y - (p?.y ?? 0), this.vel.z - v.z - (p?.z ?? 0));
    if (!(rel <= MINE_MAX_REL_KMS)) return 'speed';
    return (u.cargo?.freeKg ?? 0) < partWeightKg('drone') ? 'hold-full' : null;
  }

  /** Into the hold again; what was in its store is lost. False (nothing changed) when refused. */
  pack(id: string): boolean {
    this.settle();
    const d = this.here(id);
    const cargo = this.o.universe.cargo;
    if (!d || !cargo || this.packRefusal(id) !== null || !stowParts(cargo, { drone: 1 })) return false;
    this.list_ = this.list_.filter((x) => x !== d);
    this.act('pack', d, 0);
    const lost = d.rec.storeKg >= MINE_MIN_KG ? ` · ${formatKg(d.rec.storeKg)} KG ${d.rec.resource.toUpperCase()} LEFT BEHIND` : '';
    this.log(`${droneName(id)} PACKED DOWN${lost}`, lost ? 'warn' : 'good');
    this.o.onAct?.();
    return true;
  }

  private act(act: DroneAction['act'], d: Drone, kg: number): void {
    const mined = [...d.unbooked].map(([id, k]) => ({ id, kg: k }));
    d.unbooked.clear();
    bus.emit('drone:action', { act, drone: structuredClone(d.rec), mined, kg });
  }

  // --- where it stands ------------------------------------------------------------

  /** One frame: round to the ship's side if there is a ship near, on to the next rock if it has one, and its beam. */
  private stand(d: Drone, s: number): void {
    if (!this.o.belt.fieldWorld(this.fieldId(d), this.field)) return;
    const a = this.rock(d);
    if (d.shownRock !== d.rec.rock) {
      d.shownRock = d.rec.rock;
      d.from.copy(d.at);
      d.trip = 1;
    }
    if (this.surfaceKm(d, a) <= MEET_KM) {
      if (this.shipSide(d, a)) {
        d.dir.lerp(this.want, 1 - Math.exp(-s / TURN_S));
        // Straight through the middle has no direction: go round.
        if (d.dir.lengthSq() < 1e-4) d.dir.copy(this.side);
        d.dir.normalize();
      }
    }
    this.spot(d, d.at);
    if (d.trip > 0) {
      d.trip = Math.max(0, d.trip - s / MOVE_S);
      d.at.lerp(d.from, d.trip * d.trip * (3 - 2 * d.trip));
    }
    d.body.world.copy(this.field).add(d.at);
    d.body.working = d.status === 'mining';
    this.shown_.push(d.body);
    if (d.status !== 'mining' || d.trip > 0) return;
    const { source, impact } = d.op;
    source.copy(this.field).add(d.at).addScaledVector(d.dir, -DRONE_RADIUS_KM);
    impact.set(a.offsetKm[0], a.offsetKm[1], a.offsetKm[2]).add(this.field).addScaledVector(d.dir, a.radiusKm);
    this.ops.push(d.op);
  }

  /**
   * `want`: from the rock towards the ship, a little off the line, each drone to
   * a place of its own above the ship's own horizon: the camera looks over the
   * hull, which would hide one below.
   * `field` is where the field is.
   */
  private shipSide(d: Drone, a: AsteroidSpec): boolean {
    const f = this.o.universe.flight;
    const p = f.renderWorldPosition ?? f.worldPosition;
    this.want.set(p.x - this.field.x - a.offsetKm[0], p.y - this.field.y - a.offsetKm[1], p.z - this.field.z - a.offsetKm[2]);
    if (!(this.want.lengthSq() > 1e-12)) return false;
    this.want.normalize();
    this.side.set(0, 1, 0);
    if (f.orientation) this.side.applyQuaternion(f.orientation);
    this.side.cross(this.want);
    if (this.side.lengthSq() < 1e-6) this.side.set(1, 0, 0);
    this.side.normalize();
    this.side2.crossVectors(this.want, this.side);
    const corner = CORNERS[this.slot(d.rec.id)] ?? CORNERS[0]!;
    this.want
      .multiplyScalar(a.radiusKm + HOVER_KM)
      .addScaledVector(this.side, Math.cos(corner) * ASIDE_KM)
      .addScaledVector(this.side2, Math.sin(corner) * ASIDE_KM)
      .normalize();
    return true;
  }

  /** Off its rock along `dir`, km from the field's centre. */
  private spot(d: Drone, out: Vector3): void {
    const a = this.rock(d);
    out.set(a.offsetKm[0], a.offsetKm[1], a.offsetKm[2]).addScaledVector(d.dir, a.radiusKm + HOVER_KM);
  }

  /** The ship's distance to a rock's surface, km (∞ when the field is not here). */
  private surfaceKm(d: Drone, a: AsteroidSpec): number {
    if (!this.o.belt.fieldWorld(this.fieldId(d), this.field)) return Number.POSITIVE_INFINITY;
    const f = this.o.universe.flight;
    const p = f.renderWorldPosition ?? f.worldPosition;
    return (
      Math.hypot(this.field.x + a.offsetKm[0] - p.x, this.field.y + a.offsetKm[1] - p.y, this.field.z + a.offsetKm[2] - p.z) - a.radiusKm
    );
  }

  /** Its rock; the first of the field for a number that is not there (a damaged save). */
  private rock(d: Drone): AsteroidSpec {
    return d.rocks[d.rec.rock] ?? d.rocks[0]!;
  }

  private slot(id: string): number {
    return Number(id.slice(id.indexOf(':') + 1)) - 1;
  }

  private isHere(d: Drone): boolean {
    return d.rec.system.id === this.o.universe.system?.id;
  }

  private here(id: string | null): Drone | null {
    if (id === null) return null;
    for (const d of this.list_) if (d.rec.id === id) return this.isHere(d) ? d : null;
    return null;
  }

  private fieldId(d: Drone): string {
    return `field:${d.rec.system.id}:${d.rec.field}`;
  }

  private log(text: string, tone: 'normal' | 'warn' | 'good'): void {
    bus.emit('log', { text, tone });
  }
}
