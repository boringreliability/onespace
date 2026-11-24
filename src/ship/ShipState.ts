/**
 * v5 sub-plan 1 (stranded) — what is installed on the ship, and the numbers
 * that follow from it (DESIGN-1 §5.2 "Én sandhed").
 *
 * The count is the only state; `stats` is derived from it on every change.
 * `onChange` hears every change, so whoever owns the hold and the tank can
 * set their capacities on the same call (Universe does).
 */

import { NOTHING_INSTALLED, THING_IDS, shipStats, type Installed, type ShipStats, type ThingId } from './shipStats';

/** What a save keeps of the ship's fit. */
export interface ShipFit {
  readonly installed: Partial<Record<ThingId, number>>;
  readonly inheritedDrive: boolean;
}

/** An integer ≥ 0, else 0. Strings, NaN, ±Infinity, fractions and negatives all collapse to 0; −0 to 0. */
function count(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
}

/** Only the five ids, each read as an own property: nothing else gets through (whitelist). */
function cleanInstalled(src: unknown): Installed {
  const out = { ...NOTHING_INSTALLED } as Record<ThingId, number>;
  if (typeof src === 'object' && src !== null) {
    for (const id of THING_IDS) {
      if (Object.prototype.hasOwnProperty.call(src, id)) out[id] = count((src as Record<string, unknown>)[id]);
    }
  }
  return Object.freeze(out);
}

function isThingId(v: unknown): v is ThingId {
  return (THING_IDS as readonly unknown[]).includes(v);
}

export class ShipState {
  private _installed: Installed = NOTHING_INSTALLED;
  private _inheritedDrive = false;
  private _stats: ShipStats = shipStats(NOTHING_INSTALLED, false);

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
