/**
 * v5 sub-plan 1 (stranded) — the printer's rules, pure (DESIGN-1 §5.5).
 *
 * Whether a recipe may start now, and the words for why not. The printer
 * (src/game/Printer.ts) asks before it pays; the screen asks to grey a row.
 * cargo.ts's `build-start` uses `firstMissing` too, so the screen, the
 * printer and the hold can never disagree about "enough".
 *
 * Pure: imports only recipes.ts (and the `Resource` type from gen/belt).
 * Never cargo.ts, never anything under src/game/ (import direction:
 * propellant ← shipStats ← recipes ← printRules ← cargo).
 */

import type { Resource } from '@/gen/belt';
import { ITEM_NAME, MAX_DRONES, PART_IDS, PRINT_IDS, partWeightKg, recipe, type PartId, type PrintId, type Recipe } from './recipes';
import type { Installed } from './shipStats';

export type BuildRefusal =
  | { reason: 'unknown' }
  | { reason: 'cap' }
  /** v5 sub-plan 4: MAX_DRONES drones exist. */
  | { reason: 'fleet' }
  | { reason: 'need'; item: Resource | PartId }
  | { reason: 'hold-full' }
  | { reason: 'printer-busy' };

/** What the rules read of the hold. `Cargo` fits it. */
export interface HoldView {
  kg(r: Resource): number;
  parts(p: PartId): number;
  readonly freeKg: number;
}

export interface RefusalInput {
  id: PrintId;
  known: readonly PrintId[];
  installed: Installed;
  inheritedDrive: boolean;
  /** What stands in a printer now, building or waiting. */
  building: readonly PrintId[];
  printers: number;
  hold: HoldView;
  /** v5 sub-plan 4: mine drones at work outside the ship. Absent: none. */
  dronesOut?: number;
}

/** A whitelist: only the eight print ids, compared by value (never a property lookup). */
export function isPrintId(v: unknown): v is PrintId {
  return (PRINT_IDS as readonly unknown[]).includes(v);
}

export function isPartId(v: unknown): v is PartId {
  return (PART_IDS as readonly unknown[]).includes(v);
}

/** Every item a recipe can need: the four resources and the parts, by value. */
const NEED_ITEMS: readonly unknown[] = Object.keys(ITEM_NAME);

/**
 * A whitelist (Task 7 review M3): true only for a refusal these rules give —
 * one of the five reasons, and for `need` an item that exists. Anything else
 * (an unknown reason, a missing or made-up item, a non-object) is not one.
 */
export function isBuildRefusal(x: unknown): x is BuildRefusal {
  if (typeof x !== 'object' || x === null) return false;
  const reason = (x as { reason?: unknown }).reason;
  switch (reason) {
    case 'unknown':
    case 'cap':
    case 'fleet':
    case 'hold-full':
    case 'printer-busy':
      return true;
    case 'need':
      return NEED_ITEMS.includes((x as { item?: unknown }).item);
    default:
      return false;
  }
}

/** How much of `item` the hold has: whole parts for a part, kg for a resource. */
export function amountHeld(hold: HoldView, item: Resource | PartId): number {
  return isPartId(item) ? hold.parts(item) : hold.kg(item);
}

/**
 * The first item of the price, in the price's order, the hold has too little
 * of; null when the whole price is there. The one comparison (`held < n`, no
 * epsilon) that both `buildRefusal` and cargo.ts's `build-start` use.
 */
export function firstMissing(cost: Recipe['cost'], hold: HoldView): Resource | PartId | null {
  for (const c of cost) if (amountHeld(hold, c.item) < c.n) return c.item;
  return null;
}

/** What the price weighs, kg: what paying it frees in the hold. */
function priceKg(cost: Recipe['cost']): number {
  let kg = 0;
  for (const c of cost) kg += isPartId(c.item) ? c.n * partWeightKg(c.item) : c.n;
  return kg;
}

function countOf(list: readonly PrintId[], id: PrintId): number {
  let n = 0;
  for (const x of list) if (x === id) n += 1;
  return n;
}

/**
 * Why `id` may not start now, or null if it may. In the order: unknown → cap
 * (installed ≥ the cap; an inherited drive is the JUMP DRIVE cap reached; MAX_DRONES drones: `fleet`) →
 * need (the first item of the price the hold lacks) → hold-full (a part with
 * no room after the payment; a part already in a printer reserves none) →
 * printer-busy (no free slot, or the thing's last allowed copy is in a
 * printer now). Never throws; a fresh object every call.
 */
export function buildRefusal(s: RefusalInput): BuildRefusal | null {
  const id = s.id;
  if (!isPrintId(id) || !s.known.includes(id)) return { reason: 'unknown' };
  const r = recipe(id);

  let have = 0;
  if (r.result.kind === 'thing') {
    have = s.installed[r.result.thing];
    if (r.result.thing === 'jump-drive' && s.inheritedDrive) return { reason: 'cap' };
    if (r.cap !== null && have >= r.cap) return { reason: 'cap' };
  }

  // Counted in one place: a drone at work, in the hold or in a printer is a drone.
  if (id === 'drone' && s.hold.parts('drone') + countOf(s.building, id) + (s.dronesOut ?? 0) >= MAX_DRONES) {
    return { reason: 'fleet' };
  }

  const missing = firstMissing(r.cost, s.hold);
  if (missing !== null) return { reason: 'need', item: missing };

  if (r.result.kind === 'part' && s.hold.freeKg + priceKg(r.cost) < partWeightKg(r.result.part)) {
    return { reason: 'hold-full' };
  }

  if (s.building.length >= s.printers) return { reason: 'printer-busy' };
  if (r.result.kind === 'thing' && r.cap !== null && have + countOf(s.building, id) >= r.cap) {
    return { reason: 'printer-busy' };
  }
  return null;
}

/** The words on the screen and in the log. */
export function refusalText(r: BuildRefusal): string {
  switch (r.reason) {
    case 'cap':
      return 'BUILT';
    case 'fleet':
      return `${MAX_DRONES} DRONES AT MOST`;
    case 'need':
      return `NEED ${ITEM_NAME[r.item]}`;
    case 'hold-full':
      return 'HOLD FULL';
    case 'printer-busy':
      return 'PRINTER BUSY';
    case 'unknown':
      return 'UNKNOWN RECIPE';
  }
}
