/**
 * v5 sub-plan 1 (stranded) — what is installed on the ship, and the numbers
 * that follow from it (DESIGN-1 §5.2 "Én sandhed").
 *
 * The count is the only state; `stats` is derived from it on every change.
 * `onChange` hears every change, so whoever owns the hold and the tank can
 * set their capacities on the same call (Universe does). [v5] It also keeps
 * which printable recipes the ship knows (§5.4); that is not a number, so it
 * never calls onChange.
 */

import { PRINT_IDS, recipe, type PrintId } from './recipes';
import { NOTHING_INSTALLED, THING_IDS, shipStats, wholeCount, type Installed, type ShipStats, type ThingId } from './shipStats';

/** What a save keeps of the ship's fit. */
export interface ShipFit {
  readonly installed: Partial<Record<ThingId, number>>;
  readonly inheritedDrive: boolean;
}

/** Only the five ids, each read as an own property: nothing else gets through (whitelist). */
function cleanInstalled(src: unknown): Installed {
  const out = { ...NOTHING_INSTALLED } as Record<ThingId, number>;
  if (typeof src === 'object' && src !== null) {
    for (const id of THING_IDS) {
      if (Object.prototype.hasOwnProperty.call(src, id)) out[id] = wholeCount((src as Record<string, unknown>)[id]);
    }
  }
  return Object.freeze(out);
}

function isThingId(v: unknown): v is ThingId {
  return (THING_IDS as readonly unknown[]).includes(v);
}

/** What a new ship knows: the table's knownFromStart, in table order. */
const KNOWN_FROM_START: readonly PrintId[] = Object.freeze(PRINT_IDS.filter((id) => recipe(id).knownFromStart));

export class ShipState {
  private _installed: Installed = NOTHING_INSTALLED;
  private _inheritedDrive = false;
  private _stats: ShipStats = shipStats(NOTHING_INSTALLED, false);
  private _known: readonly PrintId[] = KNOWN_FROM_START;

  constructor(private readonly onChange?: (s: ShipStats) => void) {}

  /** Frozen: writing to it never changes the ship. */
  get installed(): Installed {
    return this._installed;
  }

  get inheritedDrive(): boolean {
    return this._inheritedDrive;
  }

  get stats(): ShipStats {
    return this._stats;
  }

  /** The printable recipes the ship knows, in table order. Frozen. */
  get known(): readonly PrintId[] {
    return this._known;
  }

  knows(id: PrintId): boolean {
    return this._known.includes(id);
  }

  /** v5 sub-plan 2: the ship learns a recipe, for good. True when it did not know it. Never calls onChange. */
  learn(id: PrintId): boolean {
    if (!(PRINT_IDS as readonly unknown[]).includes(id) || this.knows(id)) return false;
    this._known = Object.freeze(PRINT_IDS.filter((x) => x === id || this._known.includes(x)));
    return true;
  }

  /**
   * Put the saved known recipes back, replacing what was known. Only print
   * ids survive, once each, in table order; not an array → knows nothing.
   * Never calls onChange: the ship's numbers did not change.
   */
  restoreKnown(ids: readonly unknown[]): void {
    const src: readonly unknown[] = Array.isArray(ids) ? ids : [];
    this._known = Object.freeze(PRINT_IDS.filter((id) => src.includes(id)));
  }

  /** One more of `thing`. An id that is not a thing changes nothing. */
  install(thing: ThingId): void {
    if (!isThingId(thing)) return;
    this.set(Object.freeze({ ...this._installed, [thing]: this._installed[thing] + 1 }), this._inheritedDrive);
  }

  /**
   * Put a saved fit back. Sets the whole record (an id left out is 0); only
   * the five ids and only integers ≥ 0 survive; the drive is inherited only
   * when the save says exactly `true`. One change: onChange once.
   */
  restore(s: ShipFit): void {
    const src = typeof s === 'object' && s !== null ? s : ({} as Partial<ShipFit>);
    this.set(cleanInstalled(src.installed), src.inheritedDrive === true);
  }

  private set(installed: Installed, inheritedDrive: boolean): void {
    this._installed = installed;
    this._inheritedDrive = inheritedDrive;
    this._stats = shipStats(installed, inheritedDrive);
    this.onChange?.(this._stats);
  }
}
