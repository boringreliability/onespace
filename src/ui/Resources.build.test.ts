/**
 * v5 sub-plan 1, Task 8 (phase A) — the resources screen in the game: BUILD,
 * PARTS and the printer lines (DESIGN-1 §5.6, §5.7).
 *
 * The rules are Task 7's (resourcesState.ts, printRows.ts). This file pins
 * what Task 8 adds around them:
 *  - `ResourcesOptions` gains `printer: Pick<Printer, 'start' | 'settle' |
 *    'slots' | 'refusal'>` and `universe.ship`. `apply`: `column`,
 *    `select-part`, `select-recipe` move the mark; `build` →
 *    `printer.start(recipe)`; `jettison-part` → `applyBuildAction` and the log
 *    `JETTISONED · 1 FRAME` (the count from `partsOut`); after any jettison
 *    `printer.settle()`.
 *  - The sheet: the BUILD rows follow the view's length (rebuilt when it
 *    changes); PARTS under HOLD, only with parts; the printer lines above the
 *    footer; the marked row kept in view (`scrollIntoView({ block: 'nearest' })`).
 *  - SaveGame wants a save with the reason 'build' for every `build:action`
 *    with `result.ok` (SaveGame sleeps on the screen: it is written on the
 *    first flight tick after).
 *  - Review shots `resources-build`, `resources-parts`, `hud-printing`; the
 *    descriptions of `resources-empty` / `-full` say BUILD.
 *  - Controller addition (Task 7 review M2): the live sheet is always drawn
 *    with the printer's `refusal`, so a known recipe that may start never
 *    reads UNKNOWN RECIPE.
 *
 * Rig: a real Resources, a real Printer, a real ShipState and Cargo, a real
 * SaveGame (its `saveNow` spied: the reason is what is pinned, not the write),
 * the engine's own gating (`applyGating` + `tickModules`) and modes. The play
 * clock is a stand-in module named 'universe' (gated as the real Universe:
 * asleep on the screen) that adds dt to `playSeconds` — the real Universe
 * needs a GPU. The DOM is a fake (no jsdom, as Resources.test.ts' M-4): just
 * the surface a sheet built with createElement + textContent touches. What
 * the sheet "shows" is the text of every element not hidden, in tree order.
 *
 * Keys are built (`Key${letter}`), never spelled, as in Resources.test.ts.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EngineContext, GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { RESOURCES_KEY, actionForKey, type ActionName } from '@/core/Input';
import { modes, type BaseMode, type Mode } from '@/core/Modes';
import { tickModules } from '@/core/tick';
import type { Resource } from '@/gen/belt';
import type { ActionState } from '@/game/Mining';
import { Printer } from '@/game/Printer';
import { SaveGame } from '@/game/SaveGame';
import { clearShot, setShot, shotList } from '@/game/Shots';
import { applyGating } from '@/game/gating';
import { CARGO_CAPACITY_KG, Cargo, refineRefusal, repairRefusal } from '@/ship/cargo';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { buildRefusal, refusalText, type HoldView } from '@/ship/printRules';
import { PART_IDS, PRINT_IDS, RECIPES, partWeightKg, type PartId, type PrintId } from '@/ship/recipes';
import { ShipState } from '@/ship/ShipState';
import { BASE_CARGO_CAPACITY_KG, CARGO_BAY_KG, NOTHING_INSTALLED, type Installed } from '@/ship/shipStats';
import { READY_TEXT } from './actionRows';
import { printStatusText } from './printRows';
import { Resources, registerResourcesShots } from './Resources';
import { resourcesView, type ResourcesViewInput } from './resourcesState';

const RESOURCES_MODE = 'resources' as string as BaseMode;
const H = 1 / 60;
const letter = (c: string): string => `Key${c}`;
const JETTISON = letter('O');

function toMode(m: BaseMode): void {
  if (modes.overlay) modes.pop();
  if (modes.base === m) return;
  if (!modes.can(m)) modes.go('flight');
  modes.go(m);
}

const offs: Array<() => void> = [];
beforeEach(() => toMode('flight'));
afterEach(() => {
  for (const off of offs.splice(0)) off();
  toMode('flight');
  vi.restoreAllMocks();
});

// -----------------------------------------------------------------------------
// The fake DOM.

type Listener = (e: unknown) => void;

class FakeTarget {
  readonly listeners: Array<{ type: string; fn: Listener; capture: boolean }> = [];
  addEventListener(type: string, fn: Listener, opt?: boolean | { capture?: boolean }): void {
    const capture = opt === true || (typeof opt === 'object' && opt?.capture === true);
    this.listeners.push({ type, fn, capture });
  }
  removeEventListener(type: string, fn: Listener, opt?: boolean | { capture?: boolean }): void {
    const capture = opt === true || (typeof opt === 'object' && opt?.capture === true);
    const i = this.listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
    if (i >= 0) this.listeners.splice(i, 1);
  }
  dispatchEvent(): boolean {
    return true;
  }
}

class FakeEl extends FakeTarget {
  className = '';
  id = '';
  hidden = false;
  private own = '';
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  readonly dataset: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  /** Every scrollIntoView call on this element, with its argument. */
  readonly scrolled: unknown[] = [];
  readonly style: Record<string, unknown> & { setProperty(k: string, v: string): void; removeProperty(k: string): void } = {
    setProperty(k: string, v: string): void {
      (this as Record<string, unknown>)[k] = v;
    },
    removeProperty(k: string): void {
      delete (this as Record<string, unknown>)[k];
    },
  };
  private readonly added = new Set<string>();
  readonly classList = {
    contains: (c: string): boolean => this.className.split(/\s+/).includes(c) || this.added.has(c),
    add: (...cs: string[]): void => {
      for (const c of cs) this.added.add(c);
    },
    remove: (...cs: string[]): void => {
      for (const c of cs) {
        this.added.delete(c);
        this.className = this.className.split(/\s+/).filter((x) => x !== c).join(' ');
      }
    },
    toggle: (c: string, force?: boolean): boolean => {
      const on = force ?? !this.classList.contains(c);
      if (on) this.classList.add(c);
      else this.classList.remove(c);
      return on;
    },
  };
  constructor(readonly tagName: string) {
    super();
  }
  get textContent(): string {
    return this.own + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string | null) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.own = v ?? '';
  }
  /** The element's own text (not its children's). */
  get ownText(): string {
    return this.own;
  }
  set innerHTML(v: string) {
    this.textContent = v;
  }
  get firstChild(): FakeEl | null {
    return this.children[0] ?? null;
  }
  get lastChild(): FakeEl | null {
    return this.children.at(-1) ?? null;
  }
  get childElementCount(): number {
    return this.children.length;
  }
  appendChild(c: FakeEl): FakeEl {
    c.parent?.removeChild(c);
    c.parent = this;
    this.children.push(c);
    return c;
  }
  append(...cs: Array<FakeEl | string>): void {
    for (const c of cs) {
      if (typeof c === 'string') {
        const t = new FakeEl('#text');
        t.textContent = c;
        this.appendChild(t);
      } else this.appendChild(c);
    }
  }
  insertBefore(c: FakeEl, ref: FakeEl | null): FakeEl {
    c.parent?.removeChild(c);
    const at = ref ? this.children.indexOf(ref) : -1;
    c.parent = this;
    if (at < 0) this.children.push(c);
    else this.children.splice(at, 0, c);
    return c;
  }
  before(c: FakeEl): void {
    this.parent?.insertBefore(c, this);
  }
  after(c: FakeEl): void {
    const p = this.parent;
    if (!p) return;
    const at = p.children.indexOf(this);
    p.insertBefore(c, p.children[at + 1] ?? null);
  }
  removeChild(c: FakeEl): FakeEl {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parent = null;
    return c;
  }
  replaceChildren(...cs: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.own = '';
    for (const c of cs) this.appendChild(c);
  }
  remove(): void {
    this.parent?.removeChild(this);
  }
  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
  }
  removeAttribute(k: string): void {
    delete this.attributes[k];
  }
  toggleAttribute(k: string, force?: boolean): boolean {
    const on = force ?? !(k in this.attributes);
    if (on) this.attributes[k] = '';
    else delete this.attributes[k];
    return on;
  }
  getAttribute(k: string): string | null {
    return this.attributes[k] ?? null;
  }
  scrollIntoView(arg?: unknown): void {
    this.scrolled.push(arg);
  }
  querySelector(): null {
    return null;
  }
  querySelectorAll(): FakeEl[] {
    return [];
  }
  getBoundingClientRect() {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  requestPointerLock(): void {}
}

class FakeDocument extends FakeTarget {
  readonly body = new FakeEl('BODY');
  readonly head = new FakeEl('HEAD');
  pointerLockElement: unknown = null;
  createElement(tag: string): FakeEl {
    return new FakeEl(tag.toUpperCase());
  }
  createTextNode(text: string): FakeEl {
    const t = new FakeEl('#text');
    t.textContent = text;
    return t;
  }
  getElementById(): null {
    return null;
  }
  exitPointerLock(): void {
    this.pointerLockElement = null;
  }
}

const DOM_GLOBALS = ['window', 'document'] as const;

/** Install the fake window and document; `restore` puts the real globals back. */
function fakeDom() {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = DOM_GLOBALS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  const win = new FakeTarget();
  const doc = new FakeDocument();
  for (const [k, v] of [['window', win], ['document', doc]] as const) {
    Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  }
  const restore = (): void => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete g[k];
    }
  };
  /** The screen's root (class os-res) under the body. */
  const sheet = (): FakeEl => {
    const r = doc.body.children.find((c) => c.classList.contains('os-res'));
    if (!r) throw new Error('Resources.init built no .os-res under the body');
    return r;
  };
  return { win, doc, sheet, restore };
}

function hiddenEl(el: FakeEl): boolean {
  return el.hidden || el.style.display === 'none' || el.style.visibility === 'hidden';
}

/** Every element's own text, not hidden, in tree order. */
function texts(root: FakeEl): string[] {
  const out: string[] = [];
  const walk = (el: FakeEl): void => {
    if (hiddenEl(el)) return;
    const t = el.ownText.trim();
    if (t.length > 0) out.push(t);
    for (const c of el.children) walk(c);
  };
  // The root itself is display:none while closed; its subtree is what is drawn.
  for (const c of root.children) walk(c);
  return out;
}

/** Every element in tree order (hidden ones too). */
function allEls(root: FakeEl): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (el: FakeEl): void => {
    out.push(el);
    for (const c of el.children) walk(c);
  };
  walk(root);
  return out;
}

// -----------------------------------------------------------------------------
// The game around the screen.

class StubInput {
  private presses = new Set<ActionName>();
  pressKey(code: string): void {
    const a = actionForKey(code);
    if (a) this.presses.add(a);
  }
  pressed(a: ActionName): boolean {
    return this.presses.has(a);
  }
  held(): boolean {
    return false;
  }
  isDown(): boolean {
    return false;
  }
  setThrottle(): void {}
  endFrame(): void {
    this.presses.clear();
  }
}

interface Key extends Event {
  readonly code: string;
  readonly stopped: boolean;
}

function keydown(code: string, o: { shift?: boolean; repeat?: boolean } = {}): Key {
  const e = new Event('keydown', { cancelable: true, bubbles: true });
  let stopped = false;
  const stop = e.stopPropagation.bind(e);
  Object.defineProperties(e, {
    code: { value: code },
    key: { value: code },
    shiftKey: { value: o.shift === true },
    ctrlKey: { value: false },
    metaKey: { value: false },
    altKey: { value: false },
    repeat: { value: o.repeat === true },
    stopPropagation: {
      value: () => {
        stopped = true;
        stop();
      },
    },
    stopped: { get: () => stopped },
  });
  return e as Key;
}

const IDLE = { progress: 0, shownKg: 0, leftS: 0, resource: null } as const;
const NOTHING_TO_REPAIR: ActionState = { ...IDLE, kind: 'blocked', reason: 'nothing-to-repair' };

type BuildSeen = { action: { kind: string; recipe?: string; part?: string; count?: number }; result: { ok: boolean; partsOut: number } };

interface GameOpts {
  hold?: Partial<Record<Resource, number>>;
  parts?: Partial<Record<PartId, number>>;
  /** The print recipes the ship knows; omitted: a new ship's (all of them). */
  known?: readonly PrintId[];
  /** Build the DOM (Resources.init). Default true. */
  dom?: boolean; /** [Task 9] the canvas handed to the screen (re-locked on close); omitted: none. */ canvas?: { requestPointerLock?: () => unknown } | null;
}

function game(o: GameOpts = {}) {
  const dom = o.dom === false ? null : fakeDom();
  const tank = new Propellant(PROBE_TANK_CAPACITY_KG, 0.5);
  const cargo = new Cargo(CARGO_CAPACITY_KG);
  cargo.restore(o.hold ?? {}, o.parts ?? {});
  const ship = new ShipState();
  if (o.known) ship.restoreKnown(o.known);
  const world = {
    paused: false as boolean,
    frozen: false as boolean,
    playSeconds: 0,
    cargo: cargo as Cargo | null,
    ship,
    flight: { propellant: tank as Propellant | null },
  };
  const cruise = { busy: false };
  const warp = { phase: 'idle' };
  const recovery = { active: false };
  const mining = {
    beamResource: 'ice' as Resource,
    setBeamResource(r: Resource) {
      this.beamResource = r;
    },
    status: (): ActionState => NOTHING_TO_REPAIR,
  };
  let paid = 0;
  const printer = new Printer({ universe: world, onPaid: () => void paid++ });

  // The play clock, gated as the real Universe is ('universe': asleep on the screen).
  const clock: GameModule = {
    name: 'universe',
    update(dt: number) {
      world.playSeconds += dt;
    },
  } as GameModule;

  // SaveGame for real, on a world it only needs the tank and the journal's books of; its saveNow is spied.
  const journal = { setBaseline: () => undefined, size: 0, compact: () => undefined, settleThrust: () => undefined, peek: () => [] };
  const sg = new SaveGame({
    world: { universe: world, journal },
    store: {},
    wal: {},
    lock: { writer: true, release: () => undefined },
  } as unknown as ConstructorParameters<typeof SaveGame>[0]);
  const saves = vi.spyOn(sg, 'saveNow').mockResolvedValue(true);
  sg.init();
  offs.push(() => sg.dispose());

  // Not a fresh literal: `printer` is an option Resources does not have yet.
  const opts = { universe: world, mining, cruise, warp, recovery, printer, ...(o.canvas !== undefined ? { canvas: o.canvas } : {}) };
  const screen = new Resources(opts as unknown as ConstructorParameters<typeof Resources>[0]);

  // The registry's order: the printer ahead of the screen; the save after.
  const mods: GameModule[] = [clock, printer, screen, sg];
  applyGating(mods);
  const input = new StubInput();
  const ctx = { input, elapsed: 0 } as unknown as EngineContext;
  if (dom) {
    screen.init?.(ctx);
    offs.push(() => screen.dispose?.(), dom.restore);
  }
  offs.push(modes.onChange((from: Mode, to: Mode) => {
    for (const m of mods) m.onModeChange?.(from, to, ctx);
  }));

  const logs: string[] = [];
  const builds: BuildSeen[] = [];
  offs.push(bus.on('log', ({ text }) => logs.push(text)));
  offs.push(bus.on('build:action', (e) => builds.push(e as unknown as BuildSeen)));

  const frame = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      tickModules(mods, { base: modes.base, overlay: modes.overlay }, H, ctx);
      input.endFrame();
    }
  };
  const key = (code: string, k: { shift?: boolean; repeat?: boolean } = {}): Key => {
    const e = keydown(code, k);
    screen.onKeyDown(e as unknown as KeyboardEvent);
    if (!e.stopped) input.pressKey(code);
    frame();
    return e;
  };
  const open = (): void => {
    key(RESOURCES_KEY);
    expect(modes.base).toBe(RESOURCES_MODE);
  };
  const close = (): void => {
    key(RESOURCES_KEY);
    expect(modes.base).toBe('flight');
  };
  /** What the sheet shows now. */
  const shown = (): string[] => {
    if (!dom) throw new Error('this game has no DOM');
    return texts(dom.sheet());
  };
  /** The reasons SaveGame asked to save for. */
  const reasons = (): string[] => saves.mock.calls.map((c) => String(c[0]));
  return { dom, tank, cargo, ship, world, mining, printer, screen, sg, logs, builds, frame, key, open, close, shown, reasons, paid: () => paid };
}

/** → to BUILD, then ↓ from REFINE to the row of `id` (the view's own order). */
function selectRecipe(g: ReturnType<typeof game>, id: PrintId): void {
  const known = g.ship.known;
  const rows = RECIPES.filter((r) => r.by === 'hand' || (known as readonly string[]).includes(r.id)).map((r) => r.id);
  const at = rows.indexOf(id);
  expect(at, `${id} must be a BUILD row`).toBeGreaterThan(1);
  g.key('ArrowRight');
  for (let i = 0; i < at; i++) g.key('ArrowDown');
}

// =============================================================================

describe('Task 8 — Enter on a printer row starts the build (DESIGN-1 §5.5, §5.6)', () => {
  it('Given the screen open with 400 metal, When →, ↓, ↓, Enter, Then one build:action (build-start frame), metal 0, onPaid once, and the sheet says PRINTER 1  FRAME  0 %', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    g.key('ArrowRight');
    g.key('ArrowDown');
    g.key('ArrowDown');
    g.key('Enter');
    expect(g.builds).toHaveLength(1);
    expect(g.builds[0]!.action).toEqual({ kind: 'build-start', recipe: 'frame' });
    expect(g.builds[0]!.result.ok).toBe(true);
    expect(g.cargo.kg('metal')).toBe(0);
    expect(g.paid()).toBe(1);
    expect(g.printer.slots()[0]!.recipe).toBe('frame');
    expect(g.shown()).toContain('PRINTER 1  FRAME  0 %');
    expect(modes.base).toBe(RESOURCES_MODE);
  });

  it("Given that build started on the screen, When the screen closes and one flight frame runs, Then SaveGame asks for a save with the reason 'build' — and not while the screen was open", () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    selectRecipe(g, 'frame');
    g.key('Enter');
    g.frame(3);
    expect(g.reasons()).toEqual([]); // SaveGame sleeps on the screen
    g.close();
    g.frame();
    expect(g.reasons()).toEqual(['build']);
  });

  it('Given no metal, When Enter on FRAME, Then the log says NEED METAL once, no build-start went through, nothing is paid, and the FRAME row on the sheet says the same NEED METAL', () => {
    const g = game({ hold: { ice: 500 } });
    g.open();
    selectRecipe(g, 'frame');
    g.logs.length = 0;
    g.key('Enter');
    expect(g.logs.filter((t) => t === 'NEED METAL')).toHaveLength(1);
    expect(g.builds.filter((b) => b.result.ok)).toEqual([]);
    expect(g.paid()).toBe(0);
    expect(g.printer.slots()[0]!.recipe).toBeNull();
    expect(refusalText({ reason: 'need', item: 'metal' })).toBe('NEED METAL');
    expect(g.shown()).toContain('NEED METAL');
    expect(g.shown()).toContain('PRINTER 1  IDLE');
  });

  it('Given a refused build (no metal), When the screen closes and flight runs, Then no save is asked for it — guard', () => {
    const g = game({ hold: { ice: 500 } });
    g.open();
    selectRecipe(g, 'frame');
    g.key('Enter');
    g.close();
    g.frame(10);
    expect(g.reasons()).toEqual([]);
  });

  it('Given a FRAME running, When Enter on FRAME again with 400 more metal, Then the log says PRINTER BUSY and the metal stays — the printer answers, once', () => {
    const g = game({ hold: { metal: 800 } });
    g.open();
    selectRecipe(g, 'frame');
    g.key('Enter');
    g.logs.length = 0;
    g.key('Enter');
    expect(g.logs.filter((t) => t === 'PRINTER BUSY')).toHaveLength(1);
    expect(g.cargo.kg('metal')).toBe(400);
    expect(g.builds.filter((b) => b.result.ok)).toHaveLength(1);
  });

  it('Given the screen open, When Enter on REFINE in BUILD, Then nothing is started and nothing logged — guard', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    g.key('ArrowRight');
    g.logs.length = 0;
    g.key('Enter');
    expect(g.builds).toEqual([]);
    expect(g.logs).toEqual([]);
  });
});

describe('Task 8 — a part thrown out (jettison-part through applyBuildAction)', () => {
  it('Given 1 FRAME and the screen open, When ↓×4 (to the FRAME part) and O, Then the log says JETTISONED · 1 FRAME, one build:action, no FRAME left — and after closing a save is asked for (build)', () => {
    const g = game({ parts: { frame: 1 } });
    g.open();
    for (let i = 0; i < 4; i++) g.key('ArrowDown');
    g.logs.length = 0;
    g.key(JETTISON);
    expect(g.logs).toContain('JETTISONED · 1 FRAME');
    expect(g.builds).toHaveLength(1);
    expect(g.builds[0]!.action).toEqual({ kind: 'jettison-part', part: 'frame', count: 1 });
    expect(g.builds[0]!.result.ok).toBe(true);
    expect(g.cargo.parts('frame')).toBe(0);
    g.close();
    g.frame();
    expect(g.reasons()).toEqual(['build']);
  });

  it('Given 3 FRAME, When Shift+O on the FRAME part, Then the log says JETTISONED · 3 FRAME (the count from partsOut) and one build:action', () => {
    const g = game({ parts: { frame: 3 } });
    g.open();
    for (let i = 0; i < 4; i++) g.key('ArrowDown');
    g.logs.length = 0;
    g.key(JETTISON, { shift: true });
    expect(g.logs).toContain('JETTISONED · 3 FRAME');
    expect(g.builds).toHaveLength(1);
    expect(g.builds[0]!.result.partsOut).toBe(3);
    expect(g.cargo.parts('frame')).toBe(0);
  });

  it('Given 2 FRAME, When O once, Then JETTISONED · 1 FRAME, one is left, and PARTS still shows FRAME 1', () => {
    const g = game({ parts: { frame: 2 } });
    g.open();
    for (let i = 0; i < 4; i++) g.key('ArrowDown');
    g.key(JETTISON);
    expect(g.logs).toContain('JETTISONED · 1 FRAME');
    expect(g.cargo.parts('frame')).toBe(1);
    expect(g.shown()).toContain('FRAME 1');
  });

  it('Given 1 COIL (the only part), When ↓×4 and O, Then JETTISONED · 1 COIL — the part named is the one marked', () => {
    const g = game({ parts: { coil: 1 } });
    g.open();
    for (let i = 0; i < 4; i++) g.key('ArrowDown');
    g.key(JETTISON);
    expect(g.logs).toContain('JETTISONED · 1 COIL');
    expect(g.cargo.parts('coil')).toBe(0);
  });
});

describe('Task 8 — a waiting part takes the room a jettison makes (printer.settle after any jettison)', () => {
  it('Given a FRAME waiting in a full hold (400 kg ice + 7 600 silicate), When Shift+O throws the 400 kg ice out on the screen, Then on that very key the FRAME is in the hold and the printer line says IDLE', () => {
    const g = game({ dom: true, hold: { metal: 400 } });
    expect(g.printer.start('frame')).toBeNull();
    g.cargo.restore({ ice: 400, silicate: 7_600 });
    g.world.playSeconds = 61;
    g.printer.settle();
    expect(g.printer.slots()[0]!.waiting, 'precondition: the FRAME waits').toBe(true);
    g.open();
    expect(g.shown()).toContain('PRINTER 1  FRAME  HOLD FULL');
    g.key(JETTISON, { shift: true }); // ice is marked on opening
    expect(g.cargo.kg('ice')).toBe(0);
    expect(g.cargo.parts('frame')).toBe(1);
    expect(g.printer.slots()[0]!.recipe).toBeNull();
    expect(g.shown()).toContain('PRINTER 1  IDLE');
    expect(g.shown()).toContain('FRAME 1');
  });

  it('Given a COIL waiting and 1 FRAME aboard in a full hold, When the FRAME part is thrown out (400 kg ≥ 340), Then the COIL is in the hold on that key', () => {
    const g = game({ hold: { metal: 300, rare: 40 } });
    expect(g.printer.start('coil')).toBeNull();
    g.cargo.restore({ silicate: 7_600 }, { frame: 1 });
    g.world.playSeconds = 91;
    g.printer.settle();
    expect(g.printer.slots()[0]!.waiting, 'precondition: the COIL waits').toBe(true);
    g.open();
    for (let i = 0; i < 4; i++) g.key('ArrowDown');
    g.key(JETTISON);
    expect(g.cargo.parts('frame')).toBe(0);
    expect(g.cargo.parts('coil')).toBe(1);
    expect(g.printer.slots()[0]!.recipe).toBeNull();
  });
});

describe('Task 8 — the play clock stands still on the screen', () => {
  it('Given a FRAME started on the screen, When the screen stays open for 2 s, Then its percent stands still; When it closes and 10 s of play pass, Then it has grown, and the reopened sheet shows the printer line for that very slot', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    selectRecipe(g, 'frame');
    g.key('Enter');
    const at = g.printer.slots()[0]!.progress;
    g.frame(120);
    expect(g.printer.slots()[0]!.progress).toBe(at);
    expect(g.shown()).toContain('PRINTER 1  FRAME  0 %');
    g.close();
    g.frame(600);
    const slot = g.printer.slots()[0]!;
    expect(slot.recipe).toBe('frame');
    expect(slot.progress).toBeGreaterThan(at + 0.15);
    g.open();
    expect(g.shown()).toContain(`PRINTER 1  ${printStatusText(slot)}`);
  });
});

// =============================================================================
// The drawn sheet.

describe('Task 8 — the sheet is drawn with the printer\'s refusal (controller addition, Task 7 review M2)', () => {
  it('Given a new ship that knows every recipe, 400 metal and a free printer, When the screen opens, Then no row reads UNKNOWN RECIPE and the FRAME row reads ▸ READY', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    const shown = g.shown();
    expect(shown).not.toContain(refusalText({ reason: 'unknown' }));
    expect(shown).toContain(READY_TEXT);
  });

  it('Given that ship, When the screen opens, Then every BUILD status the rules give (resourcesView with printer.refusal) is on the sheet', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    const want = resourcesView({
      cargo: g.cargo.snapshot(),
      parts: g.cargo.partsSnapshot(),
      capacityKg: g.cargo.capacityKg,
      selected: 'ice',
      beam: 'ice',
      refine: NOTHING_TO_REPAIR,
      repair: NOTHING_TO_REPAIR,
      known: g.ship.known,
      refusal: (id) => g.printer.refusal(id),
      printers: g.printer.slots(),
    });
    const shown = g.shown();
    for (const row of want.build) {
      expect(shown, row.label).toContain(row.label);
      expect(shown, `${row.label}: ${row.status}`).toContain(row.status);
    }
    expect(want.build.find((r) => r.id === 'frame')!.status).toBe(READY_TEXT);
  });

  it('Given a FRAME running, When the screen opens, Then the FRAME row reads PRINTER BUSY (never READY) and no row reads UNKNOWN RECIPE', () => {
    const g = game({ hold: { metal: 800 } });
    expect(g.printer.start('frame')).toBeNull();
    g.open();
    expect(g.printer.refusal('frame')).toEqual({ reason: 'printer-busy' });
    expect(g.shown()).toContain('PRINTER BUSY');
    expect(g.shown()).not.toContain(READY_TEXT);
    expect(g.shown()).not.toContain('UNKNOWN RECIPE');
  });
});

describe('Task 8 — the sheet\'s columns, PARTS and the printer lines', () => {
  it("Given Resources.ts, Then it exports RESOURCES_PARTS_HEADING = 'PARTS'", async () => {
    const mod = (await import(/* @vite-ignore */ './Resources')) as Record<string, unknown>;
    expect(mod['RESOURCES_PARTS_HEADING'], 'Resources.ts must export RESOURCES_PARTS_HEADING').toBe('PARTS');
  });

  it('Given the screen open, Then the sheet heads its third column BUILD, never USES', () => {
    const g = game();
    g.open();
    expect(g.shown()).toContain('BUILD');
    expect(g.shown()).not.toContain('USES');
  });

  it('Given no parts aboard, Then the sheet shows no PARTS block', () => {
    const g = game({ hold: { ice: 500 } });
    g.open();
    expect(g.shown()).not.toContain('PARTS');
  });

  it('Given 1 FRAME and 2 COIL aboard, Then PARTS is shown under the four HOLD lines, with FRAME 1 and COIL 2 after it', () => {
    const g = game({ hold: { ice: 500 }, parts: { frame: 1, coil: 2 } });
    g.open();
    const s = g.shown();
    const heading = s.indexOf('PARTS');
    expect(heading).toBeGreaterThan(s.indexOf('SILICATE'));
    expect(s.indexOf('FRAME 1')).toBeGreaterThan(heading);
    expect(s.indexOf('COIL 2')).toBeGreaterThan(heading);
  });

  it('Given parts thrown out until none is left, When the sheet redraws, Then the PARTS block is gone', () => {
    const g = game({ parts: { frame: 1 } });
    g.open();
    expect(g.shown()).toContain('PARTS');
    for (let i = 0; i < 4; i++) g.key('ArrowDown');
    g.key(JETTISON);
    expect(g.shown()).not.toContain('PARTS');
  });

  it('Given a ship that knows only FRAME, Then BUILD shows REFINE, REPAIR, FRAME and the unknown CORE only; When it learns every recipe and the sheet redraws, Then every row is shown (the rows follow the view\'s length)', () => {
    const g = game({ known: ['frame'] });
    g.open();
    let s = g.shown();
    for (const label of ['REFINE', 'REPAIR', 'FRAME']) expect(s, label).toContain(label);
    for (const label of ['CIRCUIT', 'COIL', 'CARGO BAY', 'JUMP DRIVE']) expect(s, label).not.toContain(label);
    // v5 sub-plan 2 (S6): CORE is the one unknown that is shown, as unknown.
    expect(s).toContain('CORE');
    expect(s).toContain('UNKNOWN');
    g.ship.restoreKnown([...PRINT_IDS]);
    g.key('ArrowDown'); // any key the screen redraws on
    s = g.shown();
    for (const r of RECIPES) expect(s, r.name).toContain(r.name);
  });

  it('Given the screen open, Then the printer line stands above the footer', () => {
    const g = game();
    g.open();
    const s = g.shown();
    const line = s.indexOf('PRINTER 1  IDLE');
    const foot = s.findIndex((t) => t.startsWith('↑↓ SELECT'));
    expect(line).toBeGreaterThanOrEqual(0);
    expect(foot).toBeGreaterThan(line);
  });

  it('Given a ship with two printers (one PRINTER installed), Then the sheet shows two printer lines', () => {
    const g = game();
    g.ship.install('printer');
    g.open();
    expect(g.shown()).toContain('PRINTER 1  IDLE');
    expect(g.shown()).toContain('PRINTER 2  IDLE');
  });

  it("Given the screen open in BUILD, When ↓ moves the mark down the rows, Then the marked row is kept in view: scrollIntoView({ block: 'nearest' }) is called as it moves", () => {
    const g = game();
    g.open();
    g.key('ArrowRight');
    const nearest = (): number =>
      allEls(g.dom!.sheet()).reduce((n, el) => n + el.scrolled.filter((a) => JSON.stringify(a) === JSON.stringify({ block: 'nearest' })).length, 0);
    const before = nearest();
    for (let i = 0; i < 9; i++) g.key('ArrowDown'); // REFINE → JUMP DRIVE
    expect(nearest()).toBeGreaterThan(before);
  });
});

describe('Task 8 — the mark moves on the screen (column)', () => {
  it('Given the screen open, When → (BUILD), Enter on REFINE, ← (HOLD), ↓ and Enter, Then the beam is RARE — the column came back to HOLD', () => {
    const g = game();
    g.open();
    g.key('ArrowRight');
    g.key('Enter'); // REFINE: nothing
    g.key('ArrowLeft');
    g.key('ArrowDown');
    g.key('Enter');
    expect(g.mining.beamResource).toBe('rare');
  });

  it('Given the screen open, When → and ↓, Then Enter does not set the beam (the mark is in BUILD, on REPAIR)', () => {
    const g = game();
    g.open();
    g.key('ArrowRight');
    g.key('ArrowDown');
    g.key('Enter');
    expect(g.mining.beamResource).toBe('ice');
    expect(g.builds).toEqual([]);
  });
});

// =============================================================================
// D14 — one key, one meaning.

describe('Task 8 — no new key (D14)', () => {
  it('Given core/Input.ts, Then the raw Key… literals in it are exactly today\'s thirteen — no new letter is bound for building', () => {
    const src = readFileSync(fileURLToPath(new URL('../core/Input.ts', import.meta.url)), 'utf8');
    const found = [...new Set([...src.matchAll(/['"`](Key[A-Z])['"`]/g)].map((m) => m[1]!))].sort();
    const today = 'ABDEFHINQRSUW'.split('').map(letter);
    expect(found).toEqual(today);
  });
});

// =============================================================================
// Registration and review shots.

function srcFiles(): string[] {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, f.name);
      if (f.isDirectory()) walk(abs);
      else if (f.name.endsWith('.ts') && !f.name.endsWith('.test.ts')) files.push(abs);
    }
  };
  walk(root);
  return files;
}

describe('Task 8 — registry.ts hands the screen the printer', () => {
  const registry = (): string => readFileSync(fileURLToPath(new URL('../game/registry.ts', import.meta.url)), 'utf8');

  it('Given registry.ts, Then Resources is built after the Printer and handed it', () => {
    const src = registry();
    const printer = src.indexOf('new Printer(');
    const screen = src.indexOf('new Resources(');
    expect(printer).toBeGreaterThanOrEqual(0);
    expect(screen).toBeGreaterThan(printer);
    expect(src.slice(screen, src.indexOf(')', screen) + 1)).toMatch(/\bprinter\b/);
  });
});

describe('Task 8 — the review shots', () => {
  it('Given every registerShot in src, Then resources-build, resources-parts and hud-printing are registered', () => {
    const names = new Set<string>();
    for (const f of srcFiles()) {
      for (const m of readFileSync(f, 'utf8').matchAll(/registerShot\(\{\s*name:\s*'([^']+)'/g)) names.add(m[1]!);
    }
    expect(names.has('resources-empty')).toBe(true); // the scan works
    for (const n of ['resources-build', 'resources-parts', 'hud-printing']) expect(names.has(n), n).toBe(true);
  });

  let captured: Map<string, ResourcesViewInput> | null = null;
  async function shotInputs(): Promise<Map<string, ResourcesViewInput>> {
    if (captured) return captured;
    const seen = new Map<string, ResourcesViewInput>();
    let current = '';
    registerResourcesShots({ showShot: (i: ResourcesViewInput) => void seen.set(current, i), hideShot: () => undefined } as unknown as Resources);
    const ctx = {} as EngineContext;
    for (const name of ['resources-empty', 'resources-full', 'resources-build', 'resources-parts']) {
      if (!shotList().some((s) => s.name === name)) continue;
      current = name;
      await setShot(name, ctx);
      clearShot(ctx);
    }
    captured = seen;
    return seen;
  }
  async function shot(name: string): Promise<ResourcesViewInput> {
    const input = (await shotInputs()).get(name);
    expect(input, `${name} must hand the screen a view`).toBeDefined();
    return input!;
  }

  it('Given resources-empty and resources-full, Then their descriptions say BUILD, not USES', async () => {
    await shotInputs();
    for (const name of ['resources-empty', 'resources-full']) {
      const d = shotList().find((s) => s.name === name)?.description ?? '';
      expect(d, name).toMatch(/\bBUILD\b/);
      expect(d, name).not.toMatch(/\bUSES\b/);
    }
  });

  it('Given resources-build, Then all eleven BUILD rows, the mark in BUILD on CIRCUIT, mixed statuses and PRINTER 1  FRAME  62 %', async () => {
    const v = resourcesView(await shot('resources-build'));
    expect(v.build.map((r) => r.id)).toEqual(RECIPES.map((r) => r.id));
    expect(v.column).toBe('build');
    expect(v.build.filter((r) => r.selected).map((r) => r.id)).toEqual(['circuit']);
    const printStatuses = new Set(v.build.filter((r) => r.id !== 'refine' && r.id !== 'repair').map((r) => r.status));
    expect(printStatuses.size, [...printStatuses].join(' | ')).toBeGreaterThanOrEqual(2);
    expect(v.printers).toContain('PRINTER 1  FRAME  62 %');
    expect([...printStatuses]).not.toContain('UNKNOWN RECIPE');
  });

  it('Given resources-parts, Then three kinds of parts, the mark on a part, and two printers: COIL  HOLD FULL and IDLE', async () => {
    const v = resourcesView(await shot('resources-parts'));
    expect(v.parts.map((p) => p.part)).toEqual(['frame', 'circuit', 'coil']);
    expect(v.column).toBe('hold');
    expect(v.parts.some((p) => p.selected)).toBe(true);
    expect(v.printers).toEqual(['PRINTER 1  COIL  HOLD FULL', 'PRINTER 2  IDLE']);
  });

  /** null = ready; else the blocked reason (as M-2). */
  const reasonOf = (s: ActionState): string | null => (s.kind === 'ready' ? null : s.kind === 'blocked' ? s.reason : `running:${s.kind}`);

  function tanks(): Array<Propellant | null> {
    const out: Array<Propellant | null> = [null];
    for (const fill of [0.5, 1]) {
      for (const loss of [0, 0.3]) {
        const t = new Propellant(PROBE_TANK_CAPACITY_KG, 1);
        t.restore({ massKg: fill * PROBE_TANK_CAPACITY_KG * (1 - loss), capacityLossFrac: loss });
        out.push(t);
      }
    }
    return out;
  }

  /** The fits a ship with this capacity and these printers can have. */
  function fits(capacityKg: number, printers: number): Array<{ installed: Installed; inheritedDrive: boolean }> {
    const bays = (capacityKg - BASE_CARGO_CAPACITY_KG) / CARGO_BAY_KG;
    const out: Array<{ installed: Installed; inheritedDrive: boolean }> = [];
    if (!Number.isInteger(bays) || bays < 0 || bays > 2 || printers < 1 || printers > 2) return out;
    for (const tank of [0, 1, 2]) {
      for (const beam of [0, 1, 2]) {
        for (const drive of [0, 1]) {
          for (const inheritedDrive of [false, true]) {
            if (inheritedDrive && drive > 0) continue;
            out.push({
              installed: { ...NOTHING_INSTALLED, 'cargo-bay': bays, 'tank-section': tank, 'beam-emitter': beam, printer: printers - 1, 'jump-drive': drive },
              inheritedDrive,
            });
          }
        }
      }
    }
    return out;
  }

  for (const name of ['resources-build', 'resources-parts']) {
    it(`Given ${name}, Then every printer row's status is what buildRefusal gives for that very hold and some real fit (as M-2 for the old shots)`, async () => {
      const input = await shot(name);
      const v = resourcesView(input);
      const parts = input.parts ?? { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 };
      let held = 0;
      for (const r of ['ice', 'rare', 'metal', 'silicate'] as const) held += input.cargo[r];
      for (const p of PART_IDS) held += (parts[p] ?? 0) * partWeightKg(p);
      const hold: HoldView = { kg: (r) => input.cargo[r], parts: (p) => parts[p] ?? 0, freeKg: input.capacityKg - held };
      const printers = input.printers ?? [];
      const building = printers.filter((p) => p.recipe !== null).map((p) => p.recipe!) as PrintId[];
      // A part waiting in a printer means there is no room for it.
      for (const p of printers) {
        if (p.waiting && p.recipe) {
          const part = RECIPES.find((r) => r.id === p.recipe)!.result;
          if (part.kind === 'part') expect(hold.freeKg, `${p.recipe} waits beside ${hold.freeKg} kg free`).toBeLessThan(partWeightKg(part.part));
        }
      }
      const shown = v.build.filter((r) => r.id !== 'refine' && r.id !== 'repair').map((r) => `${r.id}:${r.status}`);
      const possible = fits(input.capacityKg, printers.length).map((f) =>
        v.build
          .filter((r) => r.id !== 'refine' && r.id !== 'repair')
          .map((r) => {
            const no = buildRefusal({ id: r.id as PrintId, known: input.known ?? [], installed: f.installed, inheritedDrive: f.inheritedDrive, building, printers: printers.length, hold });
            return `${r.id}:${no === null ? READY_TEXT : refusalText(no)}`;
          }),
      );
      expect(possible, `${name}: ${shown.join(', ')}`).toContainEqual(shown);
    });

    it(`Given ${name}, Then its REFINE and REPAIR statuses are what the rules say for that hold and one real tank, never IN CRUISE / IN JUMP / BUSY`, async () => {
      const input = await shot(name);
      for (const s of [input.refine, input.repair]) {
        expect(s.kind).not.toBe('running');
        if (s.kind === 'blocked') expect(['cruise', 'jump', 'busy']).not.toContain(s.reason);
      }
      const cargo = new Cargo(input.capacityKg);
      cargo.restore(input.cargo, input.parts ?? {});
      const want = { refine: reasonOf(input.refine), repair: reasonOf(input.repair) };
      const possible = tanks().map((t) => ({ refine: refineRefusal(cargo, t), repair: repairRefusal(cargo, t) }));
      expect(possible, `${name}: ${JSON.stringify(want)}`).toContainEqual(want);
    });
  }
});

// =============================================================================
// v5 sub-plan 1, Task 9 (phase A). Two lines of the rig above changed, each on
// its own line (GameOpts.canvas, and `opts` passing it): no line number moved.
//
//  - DESIGN-1 §5.9 item 3: closing the screen (I or Esc) asks for the pointer
//    lock again — once, after the mode is flight — as the pause sheet does on
//    RESUME. Assumed surface: `ResourcesOptions.canvas?: { requestPointerLock?:
//    () => unknown } | null`, asked through `requestPointerLockQuietly` on
//    `close`, after `modes.go('flight')`. Opening, and a review shot shown and
//    left, never ask.
//  - Controller addition (Task 8 review M4): the screen always opens with the
//    mark in HOLD. A mark left in BUILD on FRAME does not make the next
//    opening's Enter a build. (Whether HOLD's own row is remembered stays
//    unpinned.)
// =============================================================================

describe('Task 9 — closing the screen re-locks the pointer (DESIGN-1 §5.9 item 3)', () => {
  function lockGame() {
    const at: string[] = [];
    const canvas = {
      requestPointerLock: vi.fn(() => {
        at.push(modes.base);
        return Promise.resolve();
      }),
    };
    const g = game({ canvas });
    return { g, canvas, at };
  }

  it('Given the screen open, When I closes it, Then the pointer lock is asked for exactly once, with the mode already flight', () => {
    const { g, canvas, at } = lockGame();
    g.open();
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
    g.close();
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1);
    expect(at).toEqual(['flight']);
    g.frame(30);
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1);
  });

  it('Given the screen open, When Esc closes it, Then the pointer lock is asked for exactly once, with the mode already flight', () => {
    const { g, canvas, at } = lockGame();
    g.open();
    g.key('Escape');
    expect(modes.base).toBe('flight');
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1);
    expect(at).toEqual(['flight']);
  });

  it('Given flight, When the screen opens (I), Then the pointer lock is not asked for', () => {
    const { g, canvas } = lockGame();
    g.open();
    g.frame(30);
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
  });

  it('Given a resources review shot, When it is shown and left, Then the pointer lock is not asked for', async () => {
    const { g, canvas } = lockGame();
    registerResourcesShots(g.screen);
    const ctx = {} as EngineContext;
    await setShot('resources-full', ctx);
    clearShot(ctx);
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
  });

  it('Given the screen open, When a review shot is shown over it and left, Then the lock is not asked for; When I then closes the screen, Then once', async () => {
    const { g, canvas } = lockGame();
    registerResourcesShots(g.screen);
    g.open();
    const ctx = {} as EngineContext;
    await setShot('resources-full', ctx);
    clearShot(ctx);
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
    expect(modes.base).toBe(RESOURCES_MODE);
    g.close();
    expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1);
  });

  it('Given a canvas whose requestPointerLock rejects (Chrome right after an Esc release), When I closes the screen, Then it closes and nothing throws', () => {
    const canvas = { requestPointerLock: vi.fn(() => Promise.reject(new Error('NotAllowedError (test)')).catch(() => undefined)) };
    const g = game({ canvas });
    g.open();
    expect(() => g.close()).not.toThrow();
    expect(modes.base).toBe('flight');
  });

  it('Given canvas null, When I closes the screen, Then it closes as before', () => {
    const g = game({ canvas: null });
    g.open();
    expect(() => g.close()).not.toThrow();
  });

  it('Given no canvas handed, When I closes the screen, Then it closes as before', () => {
    const g = game();
    g.open();
    expect(() => g.close()).not.toThrow();
  });
});

describe('Task 9 — the screen always opens with the mark in HOLD (Task 8 review M4)', () => {
  it('Given the mark left in BUILD on FRAME with 400 metal, When the screen is closed, opened again with I and Enter pressed, Then nothing is built: no build:action, the metal is all there, nothing paid', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    selectRecipe(g, 'frame');
    g.close();
    g.open();
    g.key('Enter');
    expect(g.builds).toEqual([]);
    expect(g.cargo.kg('metal')).toBe(400);
    expect(g.paid()).toBe(0);
    expect(g.printer.slots().every((s) => s.recipe === null)).toBe(true);
    expect(modes.base).toBe(RESOURCES_MODE);
  });

  it('Given the mark left in BUILD, When the screen is opened again, Then Enter sets the beam (HOLD\'s Enter), as it does on a first opening', () => {
    const g = game({ hold: { metal: 400 } });
    g.open();
    selectRecipe(g, 'frame');
    g.close();
    g.mining.beamResource = 'rare';
    g.open();
    g.key('Enter');
    // The HOLD row the mark is on (ice on a first opening; whether HOLD's row is remembered is not pinned).
    expect(g.mining.beamResource).not.toBe('rare');
    expect(g.builds).toEqual([]);
  });
});
