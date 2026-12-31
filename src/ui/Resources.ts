/**
 * v4 sub-plan 6, Task 4 — the resources screen in the game (DESIGN-6 §7.1,
 * §7.2, §7.3). The rules — what it shows and what each key does — are pure, in
 * resourcesState.ts (Task 3); this file is the module, the DOM and the wiring.
 *
 *  - Opened by I (the 'resources' action) from free flight. Refused in cruise,
 *    in a jump, during the beacon's recovery and while the emergency choice
 *    menu is up (open choice 1: one O there could throw out the hold the menu's
 *    CANNIBALIZE CARGO needs), with one warn line saying why (OCCUPIED_TEXT). Over the chart, under the pause sheet and in photo the
 *    press does nothing and logs nothing.
 *  - While open it is its own mode ('resources'): everything that moves the
 *    world sleeps (gating.ts), and opening ends an extraction and aborts a
 *    refine or repair (Mining.onModeChange), as every other screen does.
 *  - While open it owns the keyboard: its capture listener on window turns the
 *    key into an event through `resourcesKey` and stops every key from reaching
 *    the flight (as ConflictOverlay does). Browser defaults are kept for the
 *    chords and the unbound function keys (resourcesKey says which).
 *  - Jettison goes through `applyCargoAction` (one `cargo:action`; SaveGame
 *    asks for a 'jettison' save), the beam's choice through
 *    `mining.setBeamResource`, closing through `modes.go('flight')`; then the
 *    pointer lock is asked for again (v5 plan 1 task 9, as RESUME does).
 *  - The selection starts on ice and is remembered between openings.
 *
 * v5 sub-plan 1, Task 8 — BUILD, PARTS and the printer lines (DESIGN-1 §5.6):
 *  - ← / → move the mark between HOLD and BUILD; ↑ / ↓ run over the four
 *    resources and the parts held (HOLD) or the BUILD rows (REFINE, REPAIR,
 *    then the print recipes the ship knows). The rows marked in each column
 *    are remembered, but the screen always opens in HOLD (Task 9: an Enter on
 *    opening sets the beam, never starts a build).
 *  - Enter on a printer row asks the printer (`printer.start`): it pays and
 *    starts, or logs why not (its own warn line). A part thrown out goes
 *    through `applyBuildAction(jettison-part)` and logs `JETTISONED · 1 FRAME`
 *    (the count is the result's `partsOut`). After any jettison the printer
 *    settles, so a part waiting for room takes it on that very key.
 *  - The sheet is always drawn with the printer's refusal, so a row says what
 *    the printer would answer. BUILD's rows follow the view's length; PARTS
 *    stands under HOLD only with parts aboard; the printer lines stand above
 *    the footer. The marked row is kept in view (the sheet scrolls itself).
 *  - SaveGame asks for a 'build' save on every build:action that went
 *    through; it sleeps while the screen is open, so it is written on the
 *    first flight tick after.
 *  - The printer and `universe.ship` are optional: without them BUILD is
 *    REFINE and REPAIR, and there are no printer lines.
 *
 * The constructor, update() and onKeyDown() touch no DOM until init() built it
 * (tests run in node and never call init()). Built with createElement +
 * textContent throughout.
 */

import type { EngineContext, GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { modes, type Mode } from '@/core/Modes';
import type { Resource } from '@/gen/belt';
import type { ActionState, Mining, MiningKind } from '@/game/Mining';
import { OCCUPIED_TEXT, formatKg } from '@/game/miningRules';
import { registerShot } from '@/game/Shots';
import { requestPointerLockQuietly } from '@/ui/pointerLock';
import type { Lead } from '@/game/Sites';
import type { Printer, PrinterView } from '@/game/Printer';
import type { Drones } from '@/game/Drones';
import { applyBuildAction, applyCargoAction, type Cargo } from '@/ship/cargo';
import { buildRefusal, type BuildRefusal, type HoldView } from '@/ship/printRules';
import { ITEM_NAME, PRINT_IDS, type PartId, type PrintId, type RecipeId } from '@/ship/recipes';
import { DEFAULT_SHIP_STATS, NOTHING_INSTALLED, type Installed } from '@/ship/shipStats';
import type { Propellant } from '@/ship/propellant';
import {
  RESOURCE_ORDER,
  holdMassKg,
  losesStore,
  packRefusalText,
  placeRefusalText,
  resourcesKey,
  resourcesView,
  type ResourcesColumn,
  type ResourcesEvent,
  type ResourcesView,
  type ResourcesViewInput,
} from './resourcesState';

/** The screen's title (plan 6 Global Constraints: verbatim). */
export const RESOURCES_TITLE = 'RESOURCES';
/** The column headings, left to right (verbatim). */
export const RESOURCES_COLUMNS: readonly string[] = Object.freeze(['HOLD', 'BEAM', 'BUILD']);
/** [v5] The heading over the parts held, under HOLD (verbatim). */
export const RESOURCES_PARTS_HEADING = 'PARTS';

/** [v5] The heading over the mine drones at work (verbatim). */
export const RESOURCES_DRONES_HEADING = 'DRONES';

/** Seconds for the sheet to fade, as the pause sheet. */
const FADE = 0.18;
const STYLE_ID = 'os-resources-style';

/** The log line for what really left the hold (R9: the result's kgOut). */
function jettisonedText(kgOut: number, r: Resource): string {
  return `JETTISONED · ${formatKg(kgOut)} KG ${r.toUpperCase()}`;
}

/** [v5] The log line for the parts that really left (the result's partsOut). */
function jettisonedPartsText(partsOut: number, p: PartId): string {
  return `JETTISONED · ${partsOut} ${ITEM_NAME[p]}`;
}

export interface ResourcesOptions {
  /** `Universe` satisfies it. */
  readonly universe: {
    readonly paused: boolean;
    readonly frozen: boolean;
    readonly cargo: Cargo | null;
    readonly flight: { readonly propellant: Propellant | null };
    /** [v5] The recipes the ship knows. Optional: without it BUILD is REFINE and REPAIR. */
    readonly ship?: { readonly known: readonly PrintId[]; readonly stats?: { readonly hasJumpDrive: boolean } };
  };
  readonly mining: {
    readonly beamResource: Resource;
    setBeamResource(r: Resource): void;
    status(kind: MiningKind): ActionState;
    /** [v5] Sub-plan 4: the rock targeted, and why a mine drone cannot be set out at it. */
    readonly rockTarget?: string | null;
    placeRefusal?(): ReturnType<Mining['placeRefusal']>;
  };
  readonly cruise: { readonly busy: boolean };
  readonly warp: { readonly phase: string };
  readonly recovery: { readonly active: boolean };
  /**
   * The emergency choice menu (`Emergency` satisfies it). Optional: a screen
   * built without one never refuses for it; registry.ts passes it.
   */
  readonly emergency?: { readonly open: boolean };
  /**
   * [v5] The printer (`Printer` satisfies it): BUILD's Enter starts a build,
   * the rows say its refusal, the printer lines its slots. Optional: without
   * one nothing is built and no printer line is drawn; registry.ts passes it.
   */
  readonly printer?: Pick<Printer, 'start' | 'settle' | 'slots' | 'refusal'>;
  /**
   * [v5] plan 1 task 9: the canvas, asked for the pointer lock again when the
   * screen closes (DESIGN-1 §5.9 item 3). Optional: without it closing leaves
   * the pointer free, as before; registry.ts passes the renderer's canvas.
   */
  readonly canvas?: { requestPointerLock?: () => unknown } | null;
  /** [v5] Sub-plan 2: the next step towards CORE (`Sites` satisfies it). Optional: no lead line. */
  readonly sites?: { lead(): Lead | null } | null;
  /** [v5] Sub-plan 4: the mine drones (`Drones` satisfies it). Optional: none, and none can be set out. */
  readonly drones?: Pick<Drones, 'list' | 'place' | 'packRefusal' | 'pack'> | null;
}

const EMPTY_HOLD: Readonly<Record<Resource, number>> = Object.freeze({ ice: 0, rare: 0, metal: 0, silicate: 0 });
const NO_PARTS: Readonly<Record<PartId, number>> = Object.freeze({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 });
const NOTHING_KNOWN: readonly PrintId[] = Object.freeze([]);
const CORE_LACKED: readonly PrintId[] = Object.freeze(['core'] as const);
/** The refusal row without a printer (liveView never asks then; a safe answer if it did). */
const NO_PRINTER: BuildRefusal = Object.freeze({ reason: 'unknown' as const });

interface HoldRowEls {
  readonly row: HTMLElement;
  readonly mark: HTMLElement;
  readonly name: HTMLElement;
  readonly kg: HTMLElement;
  readonly beam: HTMLElement;
}
interface BuildRowEls {
  readonly mark: HTMLElement;
  readonly label: HTMLElement;
  readonly cost: HTMLElement;
  readonly status: HTMLElement;
}
interface PartRowEls {
  readonly mark: HTMLElement;
  readonly text: HTMLElement;
}

export class Resources implements GameModule {
  readonly name = 'resources';

  private readonly opts: ResourcesOptions;
  /** The selected line; ice the first time, then whatever was last selected. */
  private selected: Resource = 'ice';
  /**
   * [v5] The column the mark is in (HOLD on every opening, Task 9), the part
   * marked in HOLD (null: a resource), the row marked in BUILD.
   */
  private column: ResourcesColumn = 'hold';
  private part: PartId | null = null;
  /** [v5] Sub-plan 4: the mine drone marked in HOLD, and whether its Enter asked to lose the store. */
  private drone: string | null = null;
  private confirming = false;
  private recipe: RecipeId = 'refine';

  private root: HTMLDivElement | null = null;
  private totalEl: HTMLElement | null = null;
  private footEl: HTMLElement | null = null;
  /** [v5-1b] The goal line under the title. */
  private goalEl: HTMLElement | null = null;
  /** [v5] Under it: where to look for CORE. */
  private leadEl: HTMLElement | null = null;
  private holdRows: HoldRowEls[] = [];
  private colEls: HTMLElement[] = [];
  /** [v5] PARTS under HOLD (heading and lines), the BUILD rows and the printer lines: rebuilt to the view's length. */
  private partsBox: HTMLElement | null = null;
  private partsShown = true;
  private partRows: PartRowEls[] = [];
  private buildBox: HTMLElement | null = null;
  private buildRows: BuildRowEls[] = [];
  private droneBox: HTMLElement | null = null;
  private droneRows: HTMLElement[][] = [];
  private noteEl: HTMLElement | null = null;
  private printBox: HTMLElement | null = null;
  private printLines: HTMLElement[] = [];
  /** The marked row as last drawn ("column:index"), so it is scrolled into view only when it moves. */
  private lastMark = '';
  private amount = 0;
  private lastAmount = -1;
  /** A review shot is showing a fixed view: update() leaves the sheet alone. */
  private shot = false;
  /** Whether the sheet catches clicks, as last painted. */
  private lastLive = false;
  /**
   * Task 4 review fix (M-5): the keys down now (keydown seen in any mode, until
   * their keyup or a blur), and those that were already down when the screen
   * opened. A held key's auto-repeat from flight (an arrow pitching the ship)
   * must not run the cursor; a fresh press on the sheet does (Task 3).
   */
  private readonly down = new Set<string>();
  private stale = new Set<string>();

  constructor(opts: ResourcesOptions) {
    this.opts = opts;
  }

  init(_ctx: EngineContext): void {
    this.injectStyle();
    this.build();
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('blur', this.onBlur);
    this.root?.remove();
    this.root = null;
    this.holdRows = [];
    this.colEls = [];
    this.partsBox = null;
    this.partRows = [];
    this.buildBox = null;
    this.buildRows = [];
    this.printBox = null;
    this.printLines = [];
    this.droneBox = null;
    this.droneRows = [];
    this.noteEl = null;
  }

  update(dt: number, ctx: EngineContext): void {
    if (modes.base === 'flight' && modes.overlay === null && ctx.input.pressed('resources')) this.tryOpen();
    this.fade(dt);
  }

  onModeChange(from: Mode, to: Mode): void {
    if (to === 'resources') {
      this.shot = false;
      this.stale = new Set(this.down);
      this.confirming = false;
      this.render();
    }
    // Back to flight it fades (update ticks there); into a review shot, which
    // it sleeps through, it goes at once — a shot shows its own view.
    if (from === 'resources' && to !== 'flight' && !this.shot) {
      this.amount = 0;
      this.paint();
    }
  }

  /**
   * THE keydown listener (window, capture phase — ahead of Input). Acts only
   * while the screen is open; then no key reaches the flight.
   */
  onKeyDown = (e: KeyboardEvent): void => {
    if (!e.repeat) this.down.add(e.code);
    if (modes.base !== 'resources' || modes.overlay !== null) return;
    if (e.repeat && this.stale.has(e.code)) {
      // Held since before the screen opened: neither the sheet's nor the flight's.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    this.stale.delete(e.code);
    const r = resourcesKey(
      { code: e.code, shift: e.shiftKey, repeat: e.repeat, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey },
      {
        selected: this.selected,
        cargo: this.hold(),
        parts: this.parts(),
        column: this.column,
        part: this.part,
        drones: this.opts.drones?.list() ?? [],
        drone: this.drone,
        recipe: this.recipe,
        known: this.known(),
        unknown: this.unknown(),
      },
    );
    if (r.preventDefault) e.preventDefault();
    // Always, whatever the default: a key on the screen never flies the ship.
    e.stopPropagation();
    if (r.event) this.apply(r.event);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
    this.stale.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.down.clear();
    this.stale.clear();
  };

  // ---------------------------------------------------------------- rules

  /** I in flight: open, or say why not. */
  private tryOpen(): void {
    const { universe, cruise, warp, recovery, emergency } = this.opts;
    // The chart is up over flight: the press is the chart's, not ours.
    if (universe.paused) return;
    // Before `frozen`: the recovery freezes the world too, and it says why.
    if (recovery.active) return this.refuse(OCCUPIED_TEXT.recovery);
    // The pause sheet: it owns the keyboard; nothing to say.
    if (universe.frozen) return;
    if (emergency?.open) return this.refuse(OCCUPIED_TEXT.emergency);
    if (cruise.busy) return this.refuse(OCCUPIED_TEXT.cruise);
    if (warp.phase !== 'idle') return this.refuse(OCCUPIED_TEXT.jump);
    if (!modes.can('resources')) return;
    this.releasePointer();
    // Task 9 (Task 8 review M4): always HOLD, so Enter on opening is the beam's.
    this.column = 'hold';
    modes.go('resources');
  }

  private refuse(text: string): void {
    bus.emit('log', { text, tone: 'warn' });
  }

  private apply(e: ResourcesEvent): void {
    // Asked, then anything but Enter on it again: not confirmed.
    const confirmed = this.confirming && e.kind === 'pack';
    this.confirming = false;
    switch (e.kind) {
      case 'select':
        this.selected = e.resource;
        this.part = null;
        this.drone = null;
        break;
      case 'select-part':
        this.part = e.part;
        this.drone = null;
        break;
      case 'select-drone':
        this.drone = e.drone;
        this.part = null;
        break;
      case 'place': {
        const { mining, drones } = this.opts;
        const no = mining.placeRefusal ? mining.placeRefusal() : 'no-target';
        if (no !== null) this.refuse(placeRefusalText(no, mining.beamResource));
        else if (drones?.place(mining.rockTarget ?? '', mining.beamResource) && !(this.opts.universe.cargo?.parts('drone') ?? 0)) {
          // The last one: its line is gone. The mark goes to what it mines, where Enter changes nothing.
          this.part = null;
          this.selected = mining.beamResource;
        }
        // A part waiting in a printer takes the room.
        this.opts.printer?.settle();
        break;
      }
      case 'pack': {
        const drones = this.opts.drones;
        const d = drones?.list().find((x) => x.id === e.drone);
        if (!drones || !d) break;
        const no = drones.packRefusal(e.drone);
        if (no !== null) this.refuse(packRefusalText(no));
        else if (losesStore(d) && !confirmed) this.confirming = true;
        else if (drones.pack(e.drone)) {
          // The mark goes with it, to the line it became.
          this.drone = null;
          this.part = 'drone';
        }
        break;
      }
      case 'select-recipe':
        this.recipe = e.recipe;
        break;
      case 'column':
        this.column = e.column;
        break;
      case 'beam':
        this.opts.mining.setBeamResource(e.resource);
        break;
      case 'build':
        // The printer answers: it pays and starts, or logs why not (once).
        this.opts.printer?.start(e.recipe);
        break;
      case 'jettison': {
        const cargo = this.opts.universe.cargo;
        if (!cargo) return;
        const res = applyCargoAction(cargo, this.opts.universe.flight.propellant, {
          kind: 'jettison',
          resource: e.resource,
          kg: e.kg,
        });
        if (res.ok) bus.emit('log', { text: jettisonedText(res.kgOut, e.resource), tone: 'normal' });
        // A part waiting in a printer takes the room on this very key.
        this.opts.printer?.settle();
        break;
      }
      case 'jettison-part': {
        const cargo = this.opts.universe.cargo;
        if (!cargo) return;
        const res = applyBuildAction(cargo, { kind: 'jettison-part', part: e.part, count: e.count });
        if (res.ok) bus.emit('log', { text: jettisonedPartsText(res.partsOut, e.part), tone: 'normal' });
        this.opts.printer?.settle();
        break;
      }
      case 'close':
        if (modes.can('flight')) {
          modes.go('flight');
          // After the mode is flight, as the pause sheet's RESUME (Task 9).
          requestPointerLockQuietly(this.opts.canvas ?? null);
        }
        return;
    }
    this.render();
  }

  private hold(): Readonly<Record<Resource, number>> {
    return this.opts.universe.cargo?.snapshot() ?? EMPTY_HOLD;
  }

  private parts(): Readonly<Record<PartId, number>> {
    return this.opts.universe.cargo?.partsSnapshot() ?? NO_PARTS;
  }

  private known(): readonly PrintId[] {
    return this.opts.universe.ship?.known ?? NOTHING_KNOWN;
  }

  /** [v5] What the ship knows it lacks: CORE, until an outpost teaches it. Without a ship: nothing. */
  private unknown(): readonly PrintId[] {
    const ship = this.opts.universe.ship;
    return ship && !ship.known.includes('core') ? CORE_LACKED : NOTHING_KNOWN;
  }

  /** The printer's refusal, asked per row (bound once). Without a printer: blocked, never a false READY. */
  private readonly refusal = (id: PrintId): BuildRefusal | null => {
    const printer = this.opts.printer;
    return printer ? printer.refusal(id) : NO_PRINTER;
  };

  /**
   * What the screen shows now, from the live hold, the beam, Mining's rows and
   * the printer: always with its refusal (Task 7 review M2), so a known recipe
   * that may start reads READY, never UNKNOWN RECIPE.
   */
  private liveView(): ResourcesView {
    const { universe, mining, printer } = this.opts;
    return resourcesView({
      cargo: this.hold(),
      parts: this.parts(),
      capacityKg: universe.cargo?.capacityKg ?? 0,
      selected: this.selected,
      beam: mining.beamResource,
      refine: mining.status('refine'),
      repair: mining.status('repair'),
      column: this.column,
      part: this.part,
      drones: this.opts.drones?.list() ?? [],
      drone: this.drone,
      confirming: this.confirming,
      placeRefusal: mining.placeRefusal?.(),
      packRefusal: this.drone !== null ? this.opts.drones?.packRefusal(this.drone) : undefined,
      recipe: this.recipe,
      known: this.known(),
      unknown: this.unknown(),
      lead: this.opts.sites?.lead() ?? null,
      hasJumpDrive: universe.ship?.stats?.hasJumpDrive,
      ...(printer ? { refusal: this.refusal, printers: printer.slots() } : {}),
    });
  }

  // ------------------------------------------------------------------ DOM

  /**
   * The pointer is freed as the map and the Yard free it: Esc then arrives as a
   * key (it closes the screen), and the lock loss happens in 'resources', where
   * the pause sheet does not take it for an Esc.
   */
  private releasePointer(): void {
    if (!this.root) return;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private fade(dt: number): void {
    if (!this.root || this.shot) return;
    const goal = modes.base === 'resources' ? 1 : 0;
    this.amount += (goal - this.amount) * Math.min(1, dt / FADE);
    if (Math.abs(goal - this.amount) < 0.003) this.amount = goal;
    this.paint();
  }

  private paint(): void {
    if (!this.root) return;
    // Task 4 review fix (M-4): the sheet catches clicks from the frame it opens,
    // not once the fade-in is half done — a click in that window would reach
    // the canvas and lock the pointer under the open sheet. Closed, it lets
    // them through at once (one click on the canvas takes the controls again).
    // A review shot shows it at full strength.
    const live = this.shot ? this.amount > 0.5 : modes.base === 'resources';
    if (this.amount === this.lastAmount && live === this.lastLive) return;
    this.lastAmount = this.amount;
    this.lastLive = live;
    this.root.style.setProperty('--os-res-t', this.amount.toFixed(3));
    this.root.style.display = this.amount > 0 ? 'block' : 'none';
    this.root.classList.toggle('is-live', live);
  }

  private render(fixed: { view: ResourcesView; held: Readonly<Record<Resource, number>> } | null = null): void {
    if (!this.root) return;
    const v = fixed?.view ?? this.liveView();
    const held = fixed?.held ?? this.hold();
    if (this.totalEl) this.totalEl.textContent = v.header;
    if (this.goalEl) {
      this.goalEl.textContent = v.goal ?? '';
      this.goalEl.style.display = v.goal === null ? 'none' : '';
    }
    if (this.leadEl) {
      this.leadEl.textContent = v.lead ?? '';
      this.leadEl.style.display = v.lead === null ? 'none' : '';
    }
    if (this.footEl) this.footEl.textContent = v.footer;
    // The column the mark is in is lit (HOLD and BEAM go together).
    this.colEls.forEach((h, i) => h.classList.toggle('is-active', (i === 2) === (v.column === 'build')));
    let marked: HTMLElement | null = null;
    v.hold.forEach((line, i) => {
      const els = this.holdRows[i];
      if (!els) return;
      // The view's text is "NAME 1 234 KG": the name, then the kilograms.
      const cut = line.text.indexOf(' ');
      els.name.textContent = cut > 0 ? line.text.slice(0, cut) : line.text;
      els.kg.textContent = cut > 0 ? line.text.slice(cut + 1) : '';
      els.mark.textContent = line.selected ? '▸' : '';
      els.beam.textContent = line.beam ? '◉' : '';
      els.row.classList.toggle('is-selected', line.selected);
      els.row.classList.toggle('is-beam', line.beam);
      // Shown as 0 KG (formatKg rounds below 0.5 down): drawn dim.
      els.row.classList.toggle('is-empty', !(held[line.resource] >= 0.5));
      if (line.selected) marked = els.name;
    });

    // PARTS: only with parts aboard; one line per part held.
    this.fitParts(v.parts.length);
    v.parts.forEach((line, i) => {
      const els = this.partRows[i]!;
      els.text.textContent = line.text;
      els.mark.textContent = line.selected ? '▸' : '';
      els.text.classList.toggle('is-selected', line.selected);
      els.mark.classList.toggle('is-selected', line.selected);
      if (line.selected) marked = els.text;
    });

    // BUILD: the hand rows, then the known printer rows.
    this.fitBuild(v.build.length);
    v.build.forEach((row, i) => {
      const els = this.buildRows[i]!;
      els.label.textContent = row.label;
      els.cost.textContent = row.cost;
      els.status.textContent = row.status;
      els.status.dataset.tone = row.tone;
      els.mark.textContent = row.selected ? '▸' : '';
      for (const c of [els.mark, els.label, els.cost, els.status]) c.classList.toggle('is-selected', row.selected);
      if (row.selected) marked = els.label;
    });

    // [v5] Sub-plan 4: the drones at work, and what Enter does with the one marked.
    this.fitDrones(v.drones.length);
    v.drones.forEach((d, i) => {
      const cells = this.droneRows[i]!;
      [d.selected ? '▸' : '', d.name, d.resource, d.store, d.status, d.place].forEach((text, c) => {
        cells[c]!.textContent = text;
        cells[c]!.classList.toggle('is-selected', d.selected);
      });
      cells[4]!.dataset.tone = d.tone;
      if (d.selected) marked = cells[1]!;
    });
    if (this.noteEl) {
      this.noteEl.textContent = v.note ?? '';
      this.noteEl.style.display = v.note === null ? 'none' : '';
    }

    // The printer lines, above the footer.
    this.fitPrinters(v.printers.length);
    v.printers.forEach((text, i) => {
      this.printLines[i]!.textContent = text;
    });

    this.keepInView(v, marked);
  }

  /** The marked row is kept in view when it moved (the sheet scrolls itself). */
  private keepInView(v: ResourcesView, marked: HTMLElement | null): void {
    let at: number;
    if (v.column === 'build') at = v.build.findIndex((r) => r.selected);
    else {
      const part = v.parts.findIndex((p) => p.selected);
      const drone = v.drones.findIndex((d) => d.selected);
      if (drone >= 0) at = v.hold.length + v.parts.length + drone;
      else at = part >= 0 ? v.hold.length + part : v.hold.findIndex((r) => r.selected);
    }
    const mark = `${v.column}:${at}`;
    if (mark === this.lastMark) return;
    this.lastMark = mark;
    const el = marked as (HTMLElement & { scrollIntoView?: (o: ScrollIntoViewOptions) => void }) | null;
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }

  /** A grid cell in `parent`, at `row` and in `cls`'s column. */
  private cell(parent: HTMLElement, cls: string, row: number): HTMLElement {
    const c = document.createElement('span');
    c.className = cls;
    c.style.gridRow = String(row);
    parent.appendChild(c);
    return c;
  }

  /** PARTS: the heading shown only with parts; `n` part lines under it. */
  private fitParts(n: number): void {
    const box = this.partsBox;
    if (!box) return;
    const show = n > 0;
    if (show !== this.partsShown) {
      this.partsShown = show;
      box.style.display = show ? '' : 'none';
    }
    if (n === this.partRows.length) return;
    for (const r of this.partRows) {
      r.mark.remove();
      r.text.remove();
    }
    // Under the four lines and the heading.
    const first = RESOURCE_ORDER.length + 3;
    this.partRows = Array.from({ length: n }, (_, i) => ({
      mark: this.cell(box, 'os-rs-mark', first + i),
      text: this.cell(box, 'os-rs-part', first + i),
    }));
  }

  /** BUILD: `n` rows (mark, label, cost, status), rebuilt when the view's length changes. */
  private fitBuild(n: number): void {
    const box = this.buildBox;
    if (!box || n === this.buildRows.length) return;
    for (const r of this.buildRows) for (const c of [r.mark, r.label, r.cost, r.status]) c.remove();
    this.buildRows = Array.from({ length: n }, (_, i) => ({
      mark: this.cell(box, 'os-rs-use-mark', i + 2),
      label: this.cell(box, 'os-rs-use-label', i + 2),
      cost: this.cell(box, 'os-rs-use-cost', i + 2),
      status: this.cell(box, 'os-rs-use-status', i + 2),
    }));
  }

  /** [v5] DRONES: `n` rows of mark, name, resource, store, state and place; the heading only with some. */
  private fitDrones(n: number): void {
    const box = this.droneBox;
    if (!box || n === this.droneRows.length) return;
    for (const r of this.droneRows) for (const c of r) c.remove();
    box.style.display = n > 0 ? '' : 'none';
    const cols = ['mark', 'name', 'resource', 'store', 'status', 'place'];
    this.droneRows = Array.from({ length: n }, (_, i) => cols.map((c) => this.cell(box, `os-rs-dr-${c}`, i + 2)));
  }

  /** The printer lines: one per slot. */
  private fitPrinters(n: number): void {
    const box = this.printBox;
    if (!box || n === this.printLines.length) return;
    for (const l of this.printLines) l.remove();
    this.printLines = Array.from({ length: n }, () => {
      const l = document.createElement('div');
      l.className = 'os-rs-printer';
      box.appendChild(l);
      return l;
    });
  }

  private build(): void {
    const host = document.getElementById('ui-root') ?? document.body;
    const root = document.createElement('div');
    root.className = 'os-res';
    root.style.display = 'none';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', RESOURCES_TITLE);

    const veil = document.createElement('div');
    veil.className = 'os-rs-veil';
    root.appendChild(veil);

    const sheet = document.createElement('section');
    sheet.className = 'os-rs-sheet';
    root.appendChild(sheet);

    const head = document.createElement('header');
    head.className = 'os-rs-head';
    const title = document.createElement('span');
    title.className = 'os-rs-title';
    title.textContent = RESOURCES_TITLE;
    this.totalEl = document.createElement('span');
    this.totalEl.className = 'os-rs-total';
    head.append(title, this.totalEl);
    sheet.appendChild(head);

    // [v5-1b] What the ship needs to leave, above everything it can build.
    this.goalEl = document.createElement('div');
    this.goalEl.className = 'os-rs-goal';
    sheet.appendChild(this.goalEl);
    this.leadEl = document.createElement('div');
    this.leadEl.className = 'os-rs-goal os-rs-lead';
    sheet.appendChild(this.leadEl);

    // One grid: the hold (mark, name, kg), the beam, then BUILD (mark, label, cost, status).
    const grid = document.createElement('div');
    grid.className = 'os-rs-grid';
    sheet.appendChild(grid);
    const [holdCol, beamCol, buildCol] = RESOURCES_COLUMNS;
    const heading = (text: string | undefined, cls: string): HTMLElement => {
      const h = document.createElement('div');
      h.className = `os-rs-col ${cls}`;
      h.textContent = text ?? '';
      grid.appendChild(h);
      return h;
    };
    this.colEls = [heading(holdCol, 'os-rs-col-hold'), heading(beamCol, 'os-rs-col-beam'), heading(buildCol, 'os-rs-col-build')];

    this.holdRows = RESOURCE_ORDER.map((_, i) => {
      const row = document.createElement('div');
      row.className = 'os-rs-line';
      row.style.gridRow = String(i + 2);
      const cell = (cls: string): HTMLElement => {
        const c = document.createElement('span');
        c.className = cls;
        row.appendChild(c);
        return c;
      };
      const els = { row, mark: cell('os-rs-mark'), name: cell('os-rs-name'), kg: cell('os-rs-kg'), beam: cell('os-rs-beam') };
      grid.appendChild(row);
      return els;
    });

    // PARTS under HOLD: a box that takes no box of its own (display: contents), hidden without parts.
    const parts = document.createElement('div');
    parts.className = 'os-rs-box';
    grid.appendChild(parts);
    const partsHead = document.createElement('div');
    partsHead.className = 'os-rs-col os-rs-col-parts';
    partsHead.style.gridRow = String(RESOURCE_ORDER.length + 2);
    partsHead.textContent = RESOURCES_PARTS_HEADING;
    parts.appendChild(partsHead);
    this.partsBox = parts;
    this.partsShown = true;
    this.partRows = [];

    const build = document.createElement('div');
    build.className = 'os-rs-box';
    grid.appendChild(build);
    this.buildBox = build;
    this.buildRows = [];

    // [v5] Sub-plan 4: DRONES, the width of the sheet, hidden with none at work; under it the note.
    this.droneBox = document.createElement('div');
    this.droneBox.className = 'os-rs-drones';
    this.droneBox.style.display = 'none';
    const dronesHead = document.createElement('div');
    dronesHead.className = 'os-rs-col os-rs-dr-head';
    dronesHead.textContent = RESOURCES_DRONES_HEADING;
    this.droneBox.appendChild(dronesHead);
    sheet.appendChild(this.droneBox);
    this.droneRows = [];
    this.noteEl = document.createElement('div');
    this.noteEl.className = 'os-rs-note';
    sheet.appendChild(this.noteEl);

    // The printer lines, between the grid and the footer.
    this.printBox = document.createElement('div');
    this.printBox.className = 'os-rs-printers';
    sheet.appendChild(this.printBox);
    this.printLines = [];

    this.footEl = document.createElement('footer');
    this.footEl.className = 'os-rs-foot';
    sheet.appendChild(this.footEl);

    host.appendChild(root);
    this.root = root;
    this.lastMark = '';
    this.render();
  }

  private injectStyle(): void {
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  // ---------------------------------------------------------- review shots

  /** A review shot: show a fixed view at once (the module sleeps in review). */
  showShot(input: ResourcesViewInput): void {
    if (!this.root) return;
    this.shot = true;
    this.render({ view: resourcesView(input), held: input.cargo });
    this.amount = 1;
    this.paint();
  }

  hideShot(): void {
    if (!this.root) return;
    this.shot = false;
    this.amount = modes.base === 'resources' ? 1 : 0;
    if (this.amount > 0) this.render();
    this.paint();
  }
}

// ---------------------------------------------------------------------------
// Review shots (DESIGN-6 §7.1): judged at 1280×700 and 1920×1080 — the footer
// must not be clipped, the long statuses must fit.
// ---------------------------------------------------------------------------

const IDLE = { progress: 0, shownKg: 0, leftS: 0, resource: null } as const;
const blocked = (reason: Extract<ActionState, { kind: 'blocked' }>['reason']): ActionState => ({ ...IDLE, kind: 'blocked', reason });
const READY: ActionState = { ...IDLE, kind: 'ready' };
const IDLE_PRINTER = (slot: number): PrinterView => ({ slot, recipe: null, progress: 0, waiting: false });

/**
 * [v5] What a shot's printer rows say: `buildRefusal` for that very hold, its
 * printers and a fit a ship can really have (M-2: a shot shows what a player
 * can see). A part in a printer (running or waiting) counts as building.
 */
function shotRefusal(
  cargo: Readonly<Record<Resource, number>>,
  parts: Readonly<Record<PartId, number>>,
  capacityKg: number,
  printers: readonly PrinterView[],
  installed: Installed,
): (id: PrintId) => BuildRefusal | null {
  const hold: HoldView = { kg: (r) => cargo[r], parts: (p) => parts[p], freeKg: Math.max(0, capacityKg - holdMassKg(cargo, parts)) };
  const building: PrintId[] = [];
  for (const p of printers) if (p.recipe !== null) building.push(p.recipe);
  return (id) => buildRefusal({ id, known: PRINT_IDS, installed, inheritedDrive: false, building, printers: printers.length, hold });
}

/** A shot's view: a new ship's known recipes, its printers, and the rules' refusal for that hold. */
function shotView(
  base: Omit<ResourcesViewInput, 'refusal' | 'known' | 'printers' | 'parts'>,
  parts: Readonly<Record<PartId, number>>,
  printers: readonly PrinterView[],
  installed: Installed = NOTHING_INSTALLED,
): ResourcesViewInput {
  return {
    ...base,
    parts,
    known: PRINT_IDS,
    hasJumpDrive: (installed['jump-drive'] ?? 0) > 0,
    printers,
    refusal: shotRefusal(base.cargo, parts, base.capacityKg, printers, installed),
  };
}

export function registerResourcesShots(screen: Resources): void {
  const teardown = (): void => screen.hideShot();
  registerShot({
    name: 'resources-empty',
    live: true,
    description:
      'The resources screen (I) on an empty hold: all four lines at 0 KG, ▸ and the beam ◉ on ICE, REFINE and REPAIR with nothing to work on, every printer row NEED METAL / NEED SILICATE / NEED FRAME …, PRINTER 1  IDLE. Title RESOURCES, columns HOLD / BEAM / BUILD, the full key footer unclipped.',
    apply() {
      screen.showShot(
        shotView(
          {
            cargo: EMPTY_HOLD,
            capacityKg: DEFAULT_SHIP_STATS.cargoCapacityKg,
            selected: 'ice',
            beam: 'ice',
            refine: blocked('nothing-to-refine'),
            repair: blocked('nothing-to-repair'),
          },
          NO_PARTS,
          [IDLE_PRINTER(0)],
        ),
      );
    },
    teardown,
  });
  registerShot({
    name: 'resources-full',
    live: true,
    description:
      'The resources screen on a full hold (8 000 / 8 000 KG): ▸ on METAL, the beam ◉ on RARE; beside the HUD’s own tank (part full, undamaged) REFINE says ▸ READY and REPAIR TANK UNDAMAGED — what a player really sees with this hold. BUILD lists every recipe with what the printer would answer for this hold (the parts it can pay for ▸ READY, the things NEED FRAME). Nothing may wrap into the next column or clip at 1280×700.',
    apply() {
      screen.showShot(
        shotView(
          {
            cargo: { ice: 5_000, rare: 250, metal: 1_000, silicate: 1_750 },
            capacityKg: DEFAULT_SHIP_STATS.cargoCapacityKg,
            selected: 'metal',
            beam: 'rare',
            // What Mining.status says for this hold beside a part-full, undamaged
            // tank (refineRefusal / repairRefusal) — the tank the HUD behind the
            // shot shows. Never IN CRUISE / IN JUMP / BUSY: the screen cannot open
            // in cruise or a jump, and opening ends an action.
            refine: READY,
            repair: blocked('nothing-to-repair'),
          },
          NO_PARTS,
          [IDLE_PRINTER(0)],
        ),
      );
    },
    teardown,
  });
  registerShot({
    name: 'resources-build',
    live: true,
    description:
      'The resources screen with the mark in BUILD on CIRCUIT: all ten rows (REFINE, REPAIR, FRAME … JUMP DRIVE) with their prices and mixed statuses — PRINTER BUSY where the price is aboard, NEED RARE / NEED COIL / NEED FRAME where it is not — beside a hold with 3 FRAME and 1 CIRCUIT under PARTS, and the printer line PRINTER 1  FRAME  62 % above the footer. The longest price and status must fit at 1280×700; the sheet may scroll, the footer must stay whole.',
    apply() {
      screen.showShot(
        shotView(
          {
            cargo: { ice: 2_400, rare: 30, metal: 900, silicate: 1_200 },
            capacityKg: DEFAULT_SHIP_STATS.cargoCapacityKg,
            selected: 'ice',
            beam: 'ice',
            column: 'build',
            recipe: 'circuit',
            // A half tank, undamaged (as resources-full).
            refine: READY,
            repair: blocked('nothing-to-repair'),
          },
          { frame: 3, circuit: 1, coil: 0, core: 0, drone: 0 },
          [{ slot: 0, recipe: 'frame', progress: 0.625, waiting: false }],
        ),
      );
    },
    teardown,
  });
  registerShot({
    name: 'resources-parts',
    live: true,
    description:
      'The resources screen with all three kinds of parts under PARTS (FRAME 4, CIRCUIT 2, COIL 1) and the mark ▸ on CIRCUIT in HOLD; a nearly full hold (7 940 / 8 000 KG); a ship with two printers: PRINTER 1  COIL  HOLD FULL (done, waiting for room) and PRINTER 2  IDLE. BUILD says what the printer would answer for that hold (PRINTER installed: BUILT).',
    apply() {
      screen.showShot(
        shotView(
          {
            cargo: { ice: 3_000, rare: 60, metal: 1_400, silicate: 900 },
            capacityKg: DEFAULT_SHIP_STATS.cargoCapacityKg,
            selected: 'ice',
            beam: 'ice',
            column: 'hold',
            part: 'circuit',
            refine: READY,
            repair: blocked('nothing-to-repair'),
          },
          { frame: 4, circuit: 2, coil: 1, core: 0, drone: 0 },
          [{ slot: 0, recipe: 'coil', progress: 1, waiting: true }, IDLE_PRINTER(1)],
          { ...NOTHING_INSTALLED, printer: 1 },
        ),
      );
    },
    teardown,
  });
}

const CSS = /* css */ `
.os-res {
  --amber: #ffb454;
  --amber-hi: #ffd49a;
  --t: var(--os-res-t, 0);
  position: absolute; inset: 0; z-index: 30;
  opacity: var(--t);
  pointer-events: none;
  color: #cfd8dc;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-variant-ligatures: none;
  font-variant-numeric: tabular-nums;
}
.os-res.is-live { pointer-events: auto; }
.os-res * { border-radius: 0; box-sizing: border-box; }
/* Lighter than the pause veil: the log in the lower left stays legible, so a
   JETTISONED line is read where every other line is. */
.os-rs-veil {
  position: absolute; inset: 0;
  background: radial-gradient(ellipse 110% 85% at 50% 42%, rgba(2,5,7,0.62) 0%, rgba(1,3,4,0.35) 100%);
}
.os-rs-sheet {
  position: absolute; left: 50%; top: 44%;
  transform: translate(-50%, calc(-50% + (1 - var(--t)) * 12px));
  width: min(860px, calc(100vw - 32px));
  max-height: calc(100vh - 32px); overflow-y: auto;
  padding: 22px 26px 16px;
  background: linear-gradient(180deg, rgba(19,20,20,0.975) 0%, rgba(10,11,12,0.985) 100%);
  border: 1px solid rgba(120,101,74,0.55);
  box-shadow: inset 0 1px 0 rgba(255,180,84,0.07), 0 0 0 1px rgba(0,0,0,0.75), 0 30px 90px rgba(0,0,0,0.8);
}
.os-rs-head {
  display: flex; justify-content: space-between; align-items: baseline; gap: 18px;
  margin-bottom: 18px; flex-wrap: wrap;
}
.os-rs-title { color: var(--amber); font-size: 17px; letter-spacing: 0.2em; }
.os-rs-total { color: #a7b0b5; font-size: 11px; letter-spacing: 0.12em; white-space: nowrap; }
.os-rs-goal {
  margin: -4px 0 18px; color: var(--amber-hi);
  font-size: 11px; letter-spacing: 0.12em; white-space: pre-wrap;
}
.os-rs-grid {
  display: grid;
  /* The kg column has a fixed floor wide enough for 8 000 KG (letter-spacing
     included), so BEAM and BUILD do not jump sideways when the widest number
     changes (a jettison); the names are fixed words. BUILD: mark, label,
     price, status. */
  grid-template-columns: 1.6em max-content minmax(calc(8ch + 0.64em), max-content) 4.5em 1.2em max-content max-content 1fr;
  column-gap: 14px; row-gap: 6px;
  font-size: 11px; letter-spacing: 0.08em;
  align-items: baseline;
}
.os-rs-col {
  grid-row: 1; color: #7d858d; font-size: 10px; letter-spacing: 0.18em;
  padding-bottom: 6px; border-bottom: 1px solid rgba(120,101,74,0.3);
}
.os-rs-col-hold { grid-column: 1 / 4; }
.os-rs-col-beam { grid-column: 4; text-align: center; }
.os-rs-col-build { grid-column: 5 / 9; }
.os-rs-col.is-active { color: var(--amber); border-bottom-color: rgba(255,180,84,0.45); }
/* [v5] PARTS: a sub-heading under the four hold lines, then one line per part. */
.os-rs-box { display: contents; }
/* No taller than a line: the BUILD row beside it keeps the rhythm. */
.os-rs-col-parts { grid-column: 1 / 4; padding-bottom: 2px; line-height: 11px; align-self: end; }
.os-rs-part { grid-column: 2 / 4; color: #a7b0b5; white-space: nowrap; }
.os-rs-part.is-selected { color: var(--amber); text-shadow: 0 0 6px rgba(255,180,84,0.35); }
.os-rs-line { display: contents; color: #a7b0b5; }
.os-rs-line > * { white-space: nowrap; }
.os-rs-mark { grid-column: 1; color: var(--amber); }
.os-rs-name { grid-column: 2; }
.os-rs-kg { grid-column: 3; text-align: right; }
.os-rs-beam { grid-column: 4; text-align: center; color: var(--amber); }
.os-rs-line.is-empty { color: #6a727a; }
.os-rs-line.is-selected { color: var(--amber); }
.os-rs-line.is-selected .os-rs-name, .os-rs-line.is-selected .os-rs-kg { text-shadow: 0 0 6px rgba(255,180,84,0.35); }
.os-rs-use-mark { grid-column: 5; color: var(--amber); }
.os-rs-use-label { grid-column: 6; color: #7d858d; letter-spacing: 0.18em; white-space: nowrap; }
.os-rs-use-cost { grid-column: 7; color: #a7b0b5; white-space: nowrap; }
.os-rs-use-status { grid-column: 8; color: #7d858d; white-space: nowrap; }
.os-rs-use-label.is-selected { color: var(--amber); text-shadow: 0 0 6px rgba(255,180,84,0.35); }
.os-rs-use-cost.is-selected { color: #cfd8dc; }
.os-rs-use-status[data-tone="ready"] { color: var(--amber); }
.os-rs-use-status[data-tone="running"] { color: var(--amber-hi); text-shadow: 0 0 6px rgba(255,180,84,0.4); }
/* [v5] Sub-plan 4: the mine drones at work, and the line that says what Enter does. */
.os-rs-drones {
  margin-top: 16px; display: grid; column-gap: 18px; row-gap: 5px;
  grid-template-columns: 1.6em repeat(4, max-content) 1fr;
  color: #a7b0b5; font-size: 11px; letter-spacing: 0.08em;
}
.os-rs-drones > * { white-space: nowrap; }
.os-rs-dr-head { grid-column: 1 / 7; }
.os-rs-dr-mark { grid-column: 1; color: var(--amber); }
.os-rs-dr-name { grid-column: 2; }
.os-rs-dr-resource { grid-column: 3; }
.os-rs-dr-store { grid-column: 4; text-align: right; }
.os-rs-dr-status { grid-column: 5; color: var(--amber); }
.os-rs-dr-status[data-tone="running"] { color: #a7b0b5; }
.os-rs-dr-place { grid-column: 6; color: #7d858d; overflow: hidden; text-overflow: ellipsis; }
.os-rs-dr-name.is-selected { color: var(--amber); text-shadow: 0 0 6px rgba(255,180,84,0.35); }
.os-rs-note { margin-top: 12px; color: var(--amber-hi); font-size: 11px; letter-spacing: 0.12em; }
/* [v5] The printer lines, above the footer. Two spaces between the words are kept. */
.os-rs-printers { margin-top: 16px; display: grid; row-gap: 4px; }
.os-rs-printer { color: var(--amber); font-size: 11px; letter-spacing: 0.12em; white-space: pre; }
.os-rs-foot {
  margin-top: 20px; padding-top: 12px; border-top: 1px solid rgba(120,101,74,0.3);
  color: #8a9298; font-size: 10px; letter-spacing: 0.08em;
  white-space: pre-wrap;
}
`;
