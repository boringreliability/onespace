/**
 * v5 sub-plan 1 (stranded), Task 4 — the printer builds over play time
 * (DESIGN-1 §5.5).
 *
 * - `start(id)` asks `buildRefusal` first (printRules.ts); a refusal is one
 *   `warn` log line (`refusalText`) and changes nothing — no payment, no
 *   `build:action`. Otherwise the whole price leaves the hold through
 *   `applyBuildAction(build-start)`, `onPaid()` is called, and the build
 *   stands in the first free slot until `playSeconds + recipe.seconds`.
 * - `settle()` (every `update()`) walks the slots in order. A build is done
 *   when less than DONE_EPS_S of play time remains. A thing is installed at
 *   once; a part goes in the hold if it fits (`freeKg ≥ its weight`, the
 *   comparison `build-finish` makes), else it waits in its printer and is
 *   tried again on the next settle — silently: nothing is announced per
 *   frame. A part in a printer reserves no room in the hold.
 * - Done: `build-finish` → `ship.install` (a thing) → `BUILT · <NAME>` (good)
 *   → `build:finished { recipe }`, so a listener sees the new ship.
 * - Only `playSeconds` counts: never the wall clock, `simulatedSeconds` or
 *   the orbit clock. A clock that runs backwards finishes nothing.
 * - No cancel, no queue, no `onModeChange`: nothing interrupts a build.
 *
 * Nothing a player can reach calls `start` yet (a later task). The save
 * holds `snapshot()` as `ship.builds` (format 3) and a load puts it back with
 * `restore`; `onPaid` is SaveGame's `criticalActions`, so a paid build is in
 * the WAL at once (registry.ts).
 */

import type { EngineContext, GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import type { Resource } from '@/gen/belt';
import { applyBuildAction, type Cargo } from '@/ship/cargo';
import { buildRefusal, isPrintId, refusalText, type BuildRefusal, type HoldView } from '@/ship/printRules';
import { partWeightKg, recipe, type PartId, type PrintId } from '@/ship/recipes';
import type { ShipState } from '@/ship/ShipState';

/** A build is done when less than this many play seconds remain (as Mining's DONE_EPS_S). */
const DONE_EPS_S = 1e-6;

/** What a save keeps of one build. */
export interface SavedBuild {
  recipe: PrintId;
  remainingS: number;
}

/** One printer slot, as the screen shows it. 0-based `slot`; `progress` 0..1, 1 while waiting. */
export interface PrinterView {
  readonly slot: number;
  readonly recipe: PrintId | null;
  readonly progress: number;
  readonly waiting: boolean;
}

export interface PrinterWorld {
  readonly playSeconds: number;
  readonly cargo: Cargo | null;
  readonly ship: ShipState;
}

interface Build {
  readonly recipe: PrintId;
  /** Play second the build began (or would have, for a restored one). */
  readonly startS: number;
  /** Play second it is due. */
  readonly doneS: number;
  /** Done, a part, and no room in the hold. */
  waiting: boolean;
}

/** A missing hold reads as an empty one. */
const NO_HOLD: HoldView = Object.freeze({
  kg: (_r: Resource) => 0,
  parts: (_p: PartId) => 0,
  freeKg: 0,
});

export class Printer implements GameModule {
  readonly name = 'printer';
  private readonly universe: PrinterWorld;
  private readonly onPaid: (() => void) | undefined;
  /** Index = slot. A slot past `stats.printers` keeps its build (never lost) but takes no new one. */
  private builds: Array<Build | null> = [];
  /** [v5] Task 8 review M3: the last `slots()` answer, handed out again while it still says the same. */
  private lastSlots: readonly PrinterView[] = Object.freeze([]);

  /** v5 sub-plan 4: the mine drones at work count towards MAX_DRONES. */
  private readonly dronesOut: (() => number) | undefined;

  constructor(opts: { universe: PrinterWorld; onPaid?: () => void; dronesOut?: () => number }) {
    this.dronesOut = opts.dronesOut;
    this.universe = opts.universe;
    this.onPaid = opts.onPaid;
  }

  update(_dt: number, _ctx: EngineContext): void {
    this.settle();
  }

  /** Why `id` may not start now, or null. No side effect. */
  refusal(id: PrintId): BuildRefusal | null {
    const ship = this.universe.ship;
    return buildRefusal({
      id,
      known: ship.known,
      installed: ship.installed,
      inheritedDrive: ship.inheritedDrive,
      building: this.building(),
      printers: ship.stats.printers,
      hold: this.universe.cargo ?? NO_HOLD,
      dronesOut: this.dronesOut?.() ?? 0,
    });
  }

  /** Start `id`: null = started and paid; else the refusal, logged once as a warning. */
  start(id: PrintId): BuildRefusal | null {
    const no = this.refusal(id);
    if (no) {
      this.log(refusalText(no), 'warn');
      return no;
    }
    const cargo = this.universe.cargo;
    const slot = this.freeSlot();
    // buildRefusal said yes, so both exist; a guard, not a path.
    if (!cargo || slot < 0) return this.refuseAnyway(id);
    const paid = applyBuildAction(cargo, { kind: 'build-start', recipe: id });
    if (!paid.ok) return this.refuseAnyway(id);
    const now = this.universe.playSeconds;
    this.builds[slot] = { recipe: id, startS: now, doneS: now + recipe(id).seconds, waiting: false };
    this.onPaid?.();
    return null;
  }

  /** Finish what is due, in slot order. Allocates nothing on a frame where nothing finishes. */
  settle(): void {
    const now = this.universe.playSeconds;
    for (let i = 0; i < this.builds.length; i++) {
      const b = this.builds[i];
      if (!b) continue;
      if (!b.waiting && b.doneS - now >= DONE_EPS_S) continue;
      this.finish(i, b);
    }
  }

  /**
   * One view per printer the ship has. The same frozen array as last time
   * while every slot still reads the same (recipe, progress, waiting), so a
   * frame with nothing building allocates nothing.
   */
  slots(): readonly PrinterView[] {
    const n = this.universe.ship.stats.printers;
    const now = this.universe.playSeconds;
    if (this.sameSlots(n, now)) return this.lastSlots;
    const out: PrinterView[] = [];
    for (let i = 0; i < n; i++) {
      const b = this.builds[i] ?? null;
      out.push(
        Object.freeze({
          slot: i,
          recipe: b ? b.recipe : null,
          progress: b ? progressOf(b, now) : 0,
          waiting: b ? b.waiting : false,
        }),
      );
    }
    this.lastSlots = Object.freeze(out);
    return this.lastSlots;
  }

  /** Does `lastSlots` still say what `slots()` would for `n` printers at `now`? Allocation-free. */
  private sameSlots(n: number, now: number): boolean {
    const last = this.lastSlots;
    if (last.length !== n) return false;
    for (let i = 0; i < n; i++) {
      const b = this.builds[i] ?? null;
      const v = last[i]!;
      if (b === null) {
        if (v.recipe !== null) return false;
      } else if (v.recipe !== b.recipe || v.waiting !== b.waiting || v.progress !== progressOf(b, now)) {
        return false;
      }
    }
    return true;
  }

  /** The builds in slot order, as a save keeps them. A fresh copy. */
  snapshot(): SavedBuild[] {
    const now = this.universe.playSeconds;
    const out: SavedBuild[] = [];
    for (const b of this.builds) {
      if (!b) continue;
      const left = b.waiting ? 0 : Math.min(recipe(b.recipe).seconds, Math.max(0, b.doneS - now));
      out.push({ recipe: b.recipe, remainingS: left });
    }
    return out;
  }

  /**
   * Replace every build with the saved ones, counted from `playSeconds` now.
   * A whitelist: only print ids survive (dropped before the printers are
   * counted), at most `stats.printers`; `remainingS` is clipped to
   * [0, recipe.seconds], and one that is not a number (NaN too) is the
   * recipe's whole time — never early, never a lost price. Charges nothing,
   * announces nothing.
   */
  restore(saved: readonly SavedBuild[]): void {
    const now = this.universe.playSeconds;
    const max = this.universe.ship.stats.printers;
    const next: Build[] = [];
    if (Array.isArray(saved)) {
      for (const item of saved as readonly unknown[]) {
        if (next.length >= max) break;
        if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
        const id = (item as { recipe?: unknown }).recipe;
        if (!isPrintId(id)) continue;
        const seconds = recipe(id).seconds;
        const raw = (item as { remainingS?: unknown }).remainingS;
        const left = typeof raw === 'number' && !Number.isNaN(raw) ? Math.min(seconds, Math.max(0, raw)) : seconds;
        next.push({ recipe: id, startS: now - (seconds - left), doneS: now + left, waiting: false });
      }
    }
    this.builds = next;
  }

  private finish(slot: number, b: Build): void {
    const r = recipe(b.recipe);
    const cargo = this.universe.cargo;
    if (r.result.kind === 'part') {
      // Same comparison as build-finish: a part that does not fit waits, silently.
      if (!cargo || cargo.freeKg < partWeightKg(r.result.part)) {
        b.waiting = true;
        return;
      }
    }
    // The slot is free before anyone hears of it: `build-finish` announces
    // `build:action`, and a listener that settles again must not find the same
    // build still due (it would be delivered twice).
    this.builds[slot] = null;
    if (cargo) {
      const done = applyBuildAction(cargo, { kind: 'build-finish', recipe: b.recipe });
      if (!done.ok && r.result.kind === 'part') {
        // Refused (no room after all): the build goes back and waits.
        b.waiting = true;
        if (this.builds[slot] === null) this.builds[slot] = b;
        return;
      }
    }
    if (r.result.kind === 'thing') this.universe.ship.install(r.result.thing);
    this.log(`BUILT · ${r.name}`, 'good');
    bus.emit('build:finished', { recipe: b.recipe });
  }

  private building(): PrintId[] {
    const out: PrintId[] = [];
    for (const b of this.builds) if (b) out.push(b.recipe);
    return out;
  }

  private freeSlot(): number {
    const n = this.universe.ship.stats.printers;
    for (let i = 0; i < n; i++) if (!this.builds[i]) return i;
    return -1;
  }

  /** A yes from buildRefusal that the hold then refused: cannot happen (one comparison); logged as a refusal. */
  private refuseAnyway(id: PrintId): BuildRefusal {
    const no: BuildRefusal = this.refusal(id) ?? { reason: 'printer-busy' };
    this.log(refusalText(no), 'warn');
    return no;
  }

  private log(text: string, tone: 'normal' | 'warn' | 'good'): void {
    bus.emit('log', { text, tone });
  }
}

function progressOf(b: Build, now: number): number {
  if (b.waiting) return 1;
  const p = (now - b.startS) / recipe(b.recipe).seconds;
  return p <= 0 ? 0 : p >= 1 ? 1 : p;
}
