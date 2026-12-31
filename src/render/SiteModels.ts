/**
 * The wrecks and outposts, seen (v5 sub-plan 2).
 *
 * Three shapes, built once in metres: a WRECK (a broken hull about 80 m
 * long), an OUTPOST (hall, dome, store, a 60 m mast) and the PAD beside it
 * (a ring of lamp posts where L sets the ship down). One of each is enough:
 * only the nearest wreck and the outpost on the ship's own world are drawn,
 * within DRAW_KM.
 *
 * Precision: each mesh stands at `world − origin` in render space, and three
 * composes `modelViewMatrix` on the CPU in float64, so nothing shimmers. (The
 * rocks need more care only because their instance matrices meet the view on
 * the GPU, see Asteroids.ts.)
 *
 * Light: the one key light, Lambert, with the sun cut at the outpost's own
 * horizon (a wall facing a sun that has set must be dark). Windows and work
 * lights are the outpost's own, so it reads at night. Every lamp is also a
 * point with a least size in pixels, so the mast is found from far away.
 *
 * Scene contract (as Dust): linear HDR, toneMapped false, logdepth chunks.
 */

import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  Points,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';

import type { EngineContext, GameModule } from '@/core/Engine';
import { shotOwnsScene } from '@/game/Shots';
import type { Drones } from '@/game/Drones';
import type { Sites } from '@/game/Sites';
import type { WorldState } from '@/game/worldState';
import type { StarSystemSpec } from '@/gen/types';
import { MAX_DRONES } from '@/ship/recipes';
import { keyLightAt } from './keyLight';

/** How far a site is drawn, km. Its mast lamp is a point long before its hall is. */
export const DRAW_KM = 400;
const M = 0.001;
const SUN_BASE: readonly [number, number, number] = [1, 0.96, 0.9];
/** How deep every footing goes, m: the drawn ground and the sampled one differ a little. */
const FOOT_M = 30;

type Rgb = readonly [number, number, number];
const HULL: Rgb = [0.2, 0.21, 0.22];
const DARK: Rgb = [0.05, 0.05, 0.055];
const PANEL: Rgb = [0.3, 0.29, 0.26];
const RUST: Rgb = [0.2, 0.1, 0.055];
const MAST: Rgb = [0.4, 0.14, 0.07];
const AMBER: Rgb = [1, 0.62, 0.24];
const RED: Rgb = [1, 0.16, 0.1];
const WHITE: Rgb = [0.85, 0.93, 1];

/** A lamp: where (m), its colour, its size (m), and whether it blinks. */
interface Lamp {
  readonly at: Vector3;
  readonly rgb: Rgb;
  readonly size: number;
  readonly blink: boolean;
}

/** Collects solid pieces and lamps into one geometry each. */
class Kit {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly glow: number[] = [];
  readonly lamps: Lamp[] = [];

  add(g: BufferGeometry, rgb: Rgb, at: readonly [number, number, number], rot: readonly [number, number, number] = [0, 0, 0], glow = 0): this {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(1, 1, 1)));
    const p = flat.getAttribute('position');
    const n = flat.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i) * M, p.getY(i) * M, p.getZ(i) * M);
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(rgb[0], rgb[1], rgb[2]);
      this.glow.push(glow);
    }
    flat.dispose();
    g.dispose();
    return this;
  }

  /** A bar from `a` to `b`, m. */
  bar(a: Vector3, b: Vector3, r: number, rgb: Rgb): this {
    const d = b.clone().sub(a);
    const e = new Euler().setFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize()));
    const mid = a.clone().add(b).multiplyScalar(0.5);
    return this.add(new CylinderGeometry(r, r, d.length(), 5), rgb, [mid.x, mid.y, mid.z], [e.x, e.y, e.z]);
  }

  lamp(x: number, y: number, z: number, rgb: Rgb, size: number, blink = false): this {
    this.lamps.push({ at: new Vector3(x, y, z), rgb, size, blink });
    return this;
  }

  solid(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aGlow', new BufferAttribute(new Float32Array(this.glow), 1));
    return g;
  }

  points(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.lamps.flatMap((l) => [l.at.x * M, l.at.y * M, l.at.z * M])), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(this.lamps.flatMap((l) => [...l.rgb])), 3));
    g.setAttribute('aSize', new BufferAttribute(new Float32Array(this.lamps.map((l) => l.size * M)), 1));
    g.setAttribute('aBlink', new BufferAttribute(new Float32Array(this.lamps.map((l) => (l.blink ? 1 : 0))), 1));
    return g;
  }
}

/** A drone hull broken in two, its tank cut open. Within WRECK_RADIUS_KM of its centre. */
export function wreckKit(): Kit {
  const k = new Kit();
  // The fore half: hull, a sheared rim, a dead sensor head.
  k.add(new CylinderGeometry(5, 7, 24, 10), HULL, [0, 0, 20], [Math.PI / 2, 0, 0]);
  k.add(new ConeGeometry(5, 8, 10), DARK, [0, 0, 36], [Math.PI / 2, 0, 0]);
  k.add(new CylinderGeometry(7.4, 7.4, 1.5, 10), RUST, [0, 0, 8], [Math.PI / 2, 0, 0]);
  // The aft half, knocked out of line: an open tank frame and the engine.
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const x = Math.cos(a) * 6;
    const y = Math.sin(a) * 6;
    k.bar(new Vector3(x, y, 6 - (i % 3) * 3), new Vector3(x + 5, y - 4, -22), 0.5, i % 2 ? RUST : HULL);
  }
  k.add(new CylinderGeometry(6.4, 6.4, 12, 10, 1, true, 0, 3.6), PANEL, [4, -3, -12], [Math.PI / 2, 0.15, 0.1]);
  k.add(new CylinderGeometry(6.6, 6.6, 3, 10), HULL, [5, -4, -23], [Math.PI / 2, 0, 0.1]);
  k.add(new CylinderGeometry(2.4, 5.2, 9, 12, 1, true), DARK, [5, -4, -29], [Math.PI / 2, 0, 0.1]);
  // One solar wing left, and its broken partner drifting.
  k.add(new BoxGeometry(24, 0.5, 8), PANEL, [-17, 1, 18], [0.1, 0, 0.18]);
  k.add(new BoxGeometry(14, 0.5, 8), DARK, [16, 9, 12], [0.7, 0.3, 0.9]);
  k.add(new BoxGeometry(5, 0.6, 4), HULL, [-9, 10, -8], [0.4, 1, 0.2]);
  k.add(new BoxGeometry(3, 0.5, 5), RUST, [12, -12, 2], [1.2, 0.3, 0.6]);
  return k.lamp(0, 7.5, 12, RED, 1.6, true);
}

/** Hall, dome, store and mast; y is up and 0 is the ground. */
export function outpostKit(): Kit {
  const k = new Kit();
  k.add(new BoxGeometry(34, 11 + FOOT_M, 16), HULL, [0, (11 - FOOT_M) / 2, 0]);
  k.add(new BoxGeometry(36, 1.2, 18), DARK, [0, 11.4, 0]);
  for (let i = 0; i < 6; i++) {
    k.add(new BoxGeometry(3.2, 1.8, 0.4), AMBER, [-13.5 + i * 5.4, 7, 8.1], [0, 0, 0], 1);
    k.add(new BoxGeometry(3.2, 1.8, 0.4), AMBER, [-13.5 + i * 5.4, 7, -8.1], [0, 0, 0], 1);
  }
  k.add(new BoxGeometry(0.4, 5, 5), WHITE, [17.1, 3, 0], [0, 0, 0], 0.7);
  k.add(new CylinderGeometry(11, 11, 4 + FOOT_M, 20), DARK, [-32, (4 - FOOT_M) / 2, 2]);
  k.add(new SphereGeometry(10.5, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), PANEL, [-32, 4, 2]);
  k.add(new CylinderGeometry(10.8, 10.8, 0.7, 20, 1, true), AMBER, [-32, 4.3, 2], [0, 0, 0], 0.8);
  k.add(new BoxGeometry(14, 3, 3), HULL, [-20, 3, 0]);
  // The store: four sealed containers.
  for (let i = 0; i < 4; i++) {
    k.add(new BoxGeometry(9, 5 + FOOT_M, 5), i % 2 ? RUST : PANEL, [28 + (i % 2) * 11, (5 - FOOT_M) / 2, -8 + Math.floor(i / 2) * 8]);
  }
  // The mast, 60 m, on three legs, with its dish.
  const top = 60;
  const at = new Vector3(8, 0, -22);
  const leg = (i: number, y: number): Vector3 => {
    const a = (i * Math.PI * 2) / 3;
    const r = 5.5 * (1 - y / (top + 8));
    return new Vector3(at.x + Math.cos(a) * r, y, at.z + Math.sin(a) * r);
  };
  for (let i = 0; i < 3; i++) {
    k.bar(leg(i, -FOOT_M), leg(i, top), 0.45, MAST);
    for (let y = 0; y < top; y += 10) {
      k.bar(leg(i, y), leg((i + 1) % 3, y + 10), 0.22, MAST);
      k.bar(leg(i, y + 10), leg((i + 1) % 3, y + 10), 0.22, MAST);
    }
  }
  k.add(new ConeGeometry(6, 3, 18, 1, true), PANEL, [at.x + 5, 44, at.z], [0, 0, 1.1]);
  k.lamp(at.x, top + 1, at.z, RED, 3, true).lamp(at.x, 31, at.z + 4, RED, 1.4, true);
  return k.lamp(18.5, 9, 0, WHITE, 2).lamp(-32, 15.5, 2, AMBER, 1.6).lamp(0, 12.6, 8, AMBER, 1.6);
}

/** Eight lamp posts round the place the ship stands. */
export function padKit(): Kit {
  const k = new Kit();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const x = Math.cos(a) * 45;
    const z = Math.sin(a) * 45;
    k.add(new CylinderGeometry(0.12, 0.2, 3 + FOOT_M, 6), DARK, [x, (3 - FOOT_M) / 2, z]);
    k.lamp(x, 3.2, z, i % 2 ? WHITE : AMBER, 0.5);
  }
  return k;
}

/** v5 sub-plan 4: a mine drone: a store of four tanks behind a ring, the beam's head at -y (towards its rock). */
export function droneKit(): Kit {
  const k = new Kit();
  k.add(new CylinderGeometry(3.2, 2.2, 5, 10), HULL, [0, -4, 0]);
  k.add(new ConeGeometry(1.5, 4, 8, 1, true), DARK, [0, -8.4, 0]);
  k.add(new CylinderGeometry(0.7, 0.7, 0.8, 8), AMBER, [0, -7.4, 0], [0, 0, 0], 1);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const x = Math.cos(a) * 3.4;
    const z = Math.sin(a) * 3.4;
    k.add(new CylinderGeometry(2.2, 2.2, 7, 10), i % 2 ? PANEL : HULL, [x, 3, z]);
    k.add(new SphereGeometry(2.2, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), PANEL, [x, 6.5, z]);
    k.bar(new Vector3(x, -1, z), new Vector3(x * 2.1, -6, z * 2.1), 0.3, MAST);
  }
  k.add(new CylinderGeometry(6, 6, 0.8, 16), RUST, [0, -0.8, 0]);
  k.add(new BoxGeometry(12, 0.3, 4.4), PANEL, [12, 3, 0], [0.35, 0, 0]);
  k.add(new BoxGeometry(12, 0.3, 4.4), PANEL, [-12, 3, 0], [0.35, 0, 0]);
  k.bar(new Vector3(-7, 3, 0), new Vector3(7, 3, 0), 0.35, DARK);
  return k.lamp(18.4, 3.4, 0, RED, 0.9, true).lamp(-18.4, 3.4, 0, WHITE, 0.9, true).lamp(0, 9.4, 0, AMBER, 1.1);
}

const SOLID_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aColor;
attribute float aGlow;
varying vec3 vColor;
varying float vGlow;
varying vec3 vN;
varying float vHigh;
void main() {
  vColor = aColor;
  vGlow = aGlow;
  vN = mat3(modelMatrix) * normal;
  vHigh = position.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;
const SOLID_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uDay;    // 0 the sun is under the horizon here, 1 it is up
uniform float uPower;  // its own lights: windows, and the wash they throw on it
varying vec3 vColor;
varying float vGlow;
varying vec3 vN;
varying float vHigh;
void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  float ndl = max(dot(n, uSunDir), 0.0) * uDay;
  // Work lights at the foot: strongest low on the walls.
  float wash = uPower * 0.16 * exp(-max(vHigh, 0.0) / 0.018);
  vec3 c = vColor * (uSunColor * (ndl + 0.04) + vec3(1.0, 0.8, 0.55) * wash);
  c += vColor * vGlow * uPower * 0.8;
  gl_FragColor = vec4(c, 1.0);
}
`;
const LAMP_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aColor;
attribute float aSize;
attribute float aBlink;
uniform float uPx;     // pixels per unit at distance 1
uniform float uTime;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float px = aSize * 4.0 * uPx / max(-mv.z, 1e-6);
  // A lamp further off than its size shows stays a small, dimming point.
  float seen = clamp(px / 3.0, 0.25, 1.0);
  float on = aBlink > 0.5 ? smoothstep(0.35, 0.5, fract(uTime * 0.5)) * (1.0 - smoothstep(0.85, 1.0, fract(uTime * 0.5))) : 1.0;
  vColor = aColor * seen * on;
  gl_PointSize = clamp(px, 3.0, 64.0);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;
const LAMP_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uPower;
varying vec3 vColor;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(gl_PointCoord - 0.5) * 2.0;
  // A small hot core and a wide soft halo.
  float a = 0.8 * smoothstep(0.32, 0.12, r) + 0.35 * pow(max(1.0 - r, 0.0), 3.0);
  gl_FragColor = vec4(vColor * a * 2.2 * uPower, 1.0);
}
`;

interface SiteModelsWorld {
  readonly system: StarSystemSpec | null | undefined;
  readonly orbitSeconds: number;
  readonly shipParent: { readonly spec: { readonly id: string }; readonly world: Vector3; readonly spin: Quaternion } | null;
  readonly flight: { readonly worldPosition: Vector3 };
}

/** One model: its solid, its lamps, its own light. */
class Model {
  readonly root = new Group();
  private readonly solid: ShaderMaterial;
  private readonly lamps: ShaderMaterial;
  readonly at = new Vector3();

  constructor(name: string, kit: Kit, sun: { value: Vector3 }, sunColor: { value: Vector3 }, time: { value: number }, px: { value: number }) {
    const power = { value: 1 };
    this.solid = new ShaderMaterial({
      vertexShader: SOLID_VERT,
      fragmentShader: SOLID_FRAG,
      uniforms: { uSunDir: sun, uSunColor: sunColor, uDay: { value: 1 }, uPower: power },
      toneMapped: false,
      side: 2,
    });
    this.lamps = new ShaderMaterial({
      vertexShader: LAMP_VERT,
      fragmentShader: LAMP_FRAG,
      uniforms: { uPx: px, uTime: time, uPower: power },
      toneMapped: false,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const mesh = new Mesh(kit.solid(), this.solid);
    const points = new Points(kit.points(), this.lamps);
    mesh.frustumCulled = false;
    points.frustumCulled = false;
    this.root.add(mesh, points);
    this.root.name = `site-${name}`;
    this.root.visible = false;
  }

  light(day: number, power: number): void {
    this.solid.uniforms.uDay!.value = day;
    this.solid.uniforms.uPower!.value = power;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const c of this.root.children) (c as Mesh).geometry.dispose();
    this.solid.dispose();
    this.lamps.dispose();
  }
}

const UP = new Vector3(0, 1, 0);

export class SiteModels implements GameModule {
  readonly name = 'site-models';

  private readonly sun = { value: new Vector3(0, 0, 1) };
  private readonly sunColor = { value: new Vector3(1, 1, 1) };
  private readonly time = { value: 0 };
  private readonly px = { value: 1000 };
  private readonly wreck = new Model('wreck', wreckKit(), this.sun, this.sunColor, this.time, this.px);
  private readonly outpost = new Model('outpost', outpostKit(), this.sun, this.sunColor, this.time, this.px);
  private readonly pad = new Model('pad', padKit(), this.sun, this.sunColor, this.time, this.px);
  /** v5 sub-plan 4: one per mine drone there can be. */
  private readonly drones = Array.from({ length: MAX_DRONES }, (_, i) => new Model(`drone-${i + 1}`, droneKit(), this.sun, this.sunColor, this.time, this.px));
  private readonly models = [this.wreck, this.outpost, this.pad, ...this.drones];
  private readonly up = new Vector3();
  private readonly p = new Vector3();
  private readonly unspin = new Quaternion();

  constructor(
    private readonly o: {
      readonly universe: SiteModelsWorld;
      readonly sites: Pick<Sites, 'all' | 'siteWorld' | 'padWorld'>;
      readonly worldState: Pick<WorldState, 'siteHas'>;
      readonly drones?: Pick<Drones, 'shown'>;
    },
  ) {}

  init(ctx: EngineContext): void {
    for (const m of this.models) ctx.scene.add(m.root);
  }

  /** After Universe (this frame's bodies): what is near, how it stands and how it is lit. */
  update(dt: number, _ctx: EngineContext): void {
    for (const m of this.models) m.root.visible = false;
    if (shotOwnsScene()) return;
    const { universe: u, sites, worldState } = this.o;
    const ship = u.flight.worldPosition;
    this.time.value = (this.time.value + dt) % 3600;

    let near = DRAW_KM;
    for (const w of sites.all.wrecks) {
      if (!sites.siteWorld(w.id, this.p)) continue;
      const d = this.p.distanceTo(ship);
      if (d >= near) continue;
      near = d;
      this.wreck.at.copy(this.p);
      this.wreck.root.visible = true;
      // Tumbling slowly, each about an axis of its own.
      this.up.set(Math.sin(w.seed % 97), Math.cos(w.seed % 89), Math.sin(w.seed % 83)).normalize();
      this.wreck.root.quaternion.setFromAxisAngle(this.up, (w.seed % 628) / 100 + ((u.orbitSeconds * 0.01) % (Math.PI * 2)));
      this.wreck.light(1, worldState.siteHas(w.id, 'salvaged') ? 0 : 1);
    }

    const out = this.o.drones?.shown ?? [];
    for (let i = 0; i < out.length && i < this.drones.length; i++) {
      const d = out[i]!;
      if (!(d.world.distanceTo(ship) < DRAW_KM)) continue;
      const m = this.drones[i]!;
      m.at.copy(d.world);
      m.root.quaternion.setFromUnitVectors(UP, this.up.copy(d.out));
      m.root.visible = true;
      m.light(1, d.working ? 1 : 0.35);
    }

    const b = u.shipParent;
    if (b) {
      for (const o of sites.all.outposts) {
        if (o.bodyId !== b.spec.id || !sites.siteWorld(o.id, this.outpost.at)) continue;
        if (!(this.outpost.at.distanceTo(ship) < DRAW_KM)) continue;
        this.stand(this.outpost, b);
        if (sites.padWorld(o.id, this.pad.at)) this.stand(this.pad, b);
      }
    }

    const d = Math.hypot(ship.x, ship.y, ship.z);
    if (d > 0) this.sun.value.set(-ship.x / d, -ship.y / d, -ship.z / d);
    const level = keyLightAt(u.system?.stars[0]?.luminosity ?? 1, d);
    this.sunColor.value.set(SUN_BASE[0] * level, SUN_BASE[1] * level, SUN_BASE[2] * level);
  }

  /**
   * Upright on its world, with the sun cut at its horizon. Its heading is set in
   * the world's own axes and then spun with it, so it stays put on the ground.
   */
  private stand(m: Model, b: NonNullable<SiteModelsWorld['shipParent']>): void {
    this.up.copy(m.at).sub(b.world).normalize();
    this.p.copy(this.up).applyQuaternion(this.unspin.copy(b.spin).invert());
    m.root.quaternion.setFromUnitVectors(UP, this.p).premultiply(b.spin);
    m.root.visible = true;
    const s = m.at.length() || 1;
    const high = -(this.up.x * m.at.x + this.up.y * m.at.y + this.up.z * m.at.z) / s;
    m.light(Math.min(1, Math.max(0, (high + 0.01) / 0.03)), 1);
  }

  /** After every camera writer: in render space, and the lamps' pixel scale. */
  lateUpdate(_dt: number, ctx: EngineContext): void {
    if (!this.models.some((m) => m.root.visible)) return;
    const off = ctx.origin.offset;
    for (const m of this.models) m.root.position.set(m.at.x - off.x, m.at.y - off.y, m.at.z - off.z);
    this.px.value = ctx.renderer.domElement.height * 0.5 * ctx.camera.projectionMatrix.elements[5]!;
  }

  dispose(): void {
    for (const m of this.models) m.dispose();
  }
}
