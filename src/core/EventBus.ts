/**
 * A tiny typed publish/subscribe bus.
 *
 * Subsystems (flight, HUD, audio, director) need to react to each other
 * without importing each other — otherwise the module graph becomes a knot and
 * nothing can be tested or rebuilt in isolation. Everything cross-cutting goes
 * through here.
 */

import type { SiteAction } from '@/gen/siteIds';
import type { GameScale, PlanetSpec, StarSystemSpec, GalaxySpec, ScanResult } from '@/gen/types';
import type { PropellantAction } from '@/ship/travelCost';
import type { BuildAction, BuildResult, CargoAction, CargoResult } from '@/ship/cargo';
import type { Resource } from '@/gen/belt';
import type { DroneAction } from '@/ship/drone';
import type { PrintId } from '@/ship/recipes';
import type { ExtractionEnd } from '@/game/extraction';

export interface GameEvents {
  /** Boot progress, 0..1, plus a status line for the loading veil. */
  'boot:progress': { progress: number; status: string };
  'boot:done': void;

  'scale:changed': { from: GameScale; to: GameScale };

  'galaxy:entered': { galaxy: GalaxySpec };
  'system:entered': { system: StarSystemSpec };
  'system:left': { system: StarSystemSpec };

  'planet:approached': { planet: PlanetSpec; altitudeKm: number };
  'planet:left': { planet: PlanetSpec };
  /** [v5] sub-plan 3: a world scanned or landed on for the first time. */
  'knowledge:gained': { id: string };
  'planet:landed': { planet: PlanetSpec };

  'warp:charging': { progress: number };
  'warp:engaged': { targetName: string };
  'warp:arrived': { targetName: string };
  'warp:aborted': void;

  'scan:started': { targetId: string };
  'scan:complete': ScanResult;

  'throttle:changed': { value: number };
  'target:changed': { id: string | null; name: string | null };

  /** Anything the HUD should print in the message log. */
  'log': { text: string; tone?: 'normal' | 'warn' | 'good' };

  'quality:changed': { tier: string };
  /** The one chart key. Opens the LOCAL chart; SystemMap routes from there. */
  'ui:toggle-map': void;
  /** Show or hide the galactic chart. Owned by MapMode, requested by SystemMap. */
  'ui:toggle-galaxy': void;
  /**
   * Which chart, if any, currently owns the screen.
   *
   * Each chart announces its own state and nothing else's. Anything that has
   * to stand down while a chart is up — the flight HUD, the other chart —
   * listens here rather than to one chart's private open/close events, which
   * is how the local chart first shipped with the HUD showing through it.
   */
  'ui:chart': { chart: 'system' | 'galaxy' | null };
  'ui:toggle-codex': void;

  /** The camera rig changed viewpoint. HUD dims/undims the cockpit chrome on this. */
  'camera:mode': { mode: 'cockpit' | 'chase' | 'cinematic' | 'orbit' };
  /**
   * Request a camera shake. Anything that hits, explodes or drops out of warp
   * emits this rather than importing the rig. `intensity` is 0..1, `duration`
   * is the decay time in seconds.
   */
  'camera:shake': { intensity: number; duration: number };

  /** Ship met the ground softly enough to survive. `vertical` is impact speed along the surface normal, km/s. */
  /** `slip`: horizontal speed against the (turning) ground at first contact, km/s. */
  'ship:touchdown': { speed: number; vertical: number; slip: number; planetId: string | null };
  /** Ship met the ground too fast. The hull is gone. */
  'ship:crashed': { speed: number; planetId: string | null };
  /**
   * The recovery cut has just teleported the ship into a circular orbit
   * (crash, star contact or RETURN TO ORBIT). Anything flying the ship — the
   * cruise drive above all — must let go, or it flies the ship out again.
   */
  'ship:recovered': { cause: 'crash' | 'star' | 'requested' | 'beacon' };

  /** [v4-fuel] The pilot took the emergency exit on an empty tank (sub-plan 3 logs it). */
  'emergency:used': {
    kind: 'cannibalize' | 'cannibalize-cargo' | 'beacon';
    /** Cannibalizations so far, this one included (cannibalize only). */
    timesUsed?: number;
  };

  /**
   * [v4-fuel] A named tank action was applied (P3). `kg`: taken from the tank,
   * or put back for a refund. Cruise legs are announced per leg segment.
   */
  /** [v4-save] R7: `tankDeltaKg` is the signed change the action made to the tank's mass. */
  'propellant:action': { action: PropellantAction; ok: boolean; kg: number; tankDeltaKg: number };

  /** [v4-mining] A named hold action was applied; refusals are announced too. */
  'cargo:action': { action: CargoAction; result: CargoResult };
  /** [v5] One build action on the hold, refusals too (cargo.ts `applyBuildAction`). Never a `cargo:action`. */
  'build:action': { action: BuildAction; result: BuildResult };
  /**
   * [v5] Sub-plan 2: something happened at a site, once (game/Sites.ts). `partsIn`: what it put
   * in the hold (zeros for none); `teaches`: the recipe the ship learned there, or null.
   */
  'site:action': SiteAction;
  /** [v5] Sub-plan 4: a mine drone was set out, collected from or packed down, or its work was booked (game/Drones.ts). */
  'drone:action': DroneAction;
  /** [v5] A build is done: a thing is installed, or a part lies in the hold (Printer.settle). */
  'build:finished': { recipe: PrintId };

  /** [v4-mining] Plan 5: an extraction of one resource began on a rock (B). */
  'mining:started': { asteroidId: string; resource: Resource };
  /** [v4-mining] Plan 5: one bite reached the hold (also a `cargo:action` mine and a recordMined). */
  'mining:bite': { asteroidId: string; resource: Resource; kg: number };
  /** [v4-mining] Plan 5: an extraction ended; `minedKg` is what it put in the hold, kept whatever the end. */
  'mining:ended': { asteroidId: string; resource: Resource; minedKg: number; end: ExtractionEnd };
  /** [v4-mining] Plan 5: the last bite emptied a rock; emitted once, in the frame of that bite. */
  'asteroid:destroyed': { asteroidId: string };
  /** [v4-mining] Plan 5: a refine (U), repair (N) or [v5] a wreck's salvage or a drone's unloading (B) began, in the frame of the accepted press. */
  'action:started': { kind: 'refine' | 'repair' | 'salvage' | 'haul' };
  /** [v4-mining] Plan 5: exactly once per `action:started`, except that `Mining.dispose()` mid-action emits none; `ok` false on every abort or refused completion. */
  'action:ended': { kind: 'refine' | 'repair' | 'salvage' | 'haul'; ok: boolean };

  /** The star map's open transition started/ended. Flight input should stand down. */
  'ui:map-opened': void;
  'ui:map-closed': void;

  /** A course was plotted (or cleared, when `systemId` is null) on the star map. */
  'nav:route-set': { systemId: string | null; name: string | null; distanceLy: number };
  /** The pilot confirmed the jump. The warp drive decides whether it happens. */
  'nav:jump-requested': { systemId: string; name: string; distanceLy: number };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<never>>>();

  on<K extends keyof GameEvents>(event: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  once<K extends keyof GameEvents>(event: K, fn: Handler<GameEvents[K]>): () => void {
    const off = this.on(event, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  emit<K extends keyof GameEvents>(
    event: K,
    ...args: GameEvents[K] extends void ? [] : [GameEvents[K]]
  ): void {
    const set = this.handlers.get(event);
    if (!set) return;
    const payload = args[0] as never;
    // Copy: handlers are allowed to unsubscribe themselves during dispatch.
    for (const fn of [...set]) {
      try {
        (fn as Handler<never>)(payload);
      } catch (err) {
        console.error(`[EventBus] handler for "${String(event)}" threw:`, err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

/** The single bus instance shared by the whole game. */
export const bus = new EventBus();
