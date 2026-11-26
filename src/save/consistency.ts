/**
 * v5 sub-plan 1, Task 5 — does a saved ship hang together? (Review Focus 5)
 *
 * The rules are about the END STATE only, never about how something was
 * acquired (D43): a part, a thing or a build nobody paid for in the log is
 * not this module's business.
 *  - installed ≤ the recipe's cap, per thing;
 *  - an inherited drive ⇒ no JUMP DRIVE installed and none in a printer
 *    (printRules treats the inherited drive as the cap reached);
 *  - builds.length ≤ shipStats(installed, inheritedDrive).printers;
 *  - each build's remainingS ≤ its recipe's seconds;
 *  - installed + in progress ≤ the cap, per thing.
 *
 * `shipConsistencyIssues` lists what is wrong (SaveV3Schema's superRefine
 * turns each into an issue, so `migrate` says `invalid` and the server 400).
 * `consistentFit` is the other side of the same rules: it makes a fit that
 * passes them out of whatever a live game or a merge hands it, so a save the
 * client writes itself never fails its own check.
 *
 * Pure: imports only src/ship/recipes.ts and shipStats.ts.
 */

import { PRINT_IDS, recipe, type PrintId } from '@/ship/recipes';
import { THING_IDS, shipStats, wholeCount, type Installed, type ThingId } from '@/ship/shipStats';

/** One build as a save keeps it (mirrors `SavedBuild`, src/game/Printer.ts). */
export interface FitBuild {
  recipe: PrintId;
  remainingS: number;
}

/** What the rules read of a saved ship. */
export interface ShipFitView {
  readonly installed: Readonly<Record<ThingId, number>>;
  readonly inheritedDrive: boolean;
  readonly builds: ReadonlyArray<{ readonly recipe: PrintId; readonly remainingS: number }>;
}

function isPrintId(v: unknown): v is PrintId {
  return (PRINT_IDS as readonly unknown[]).includes(v);
}

/** The cap of a thing (every thing has one). */
function capOf(t: ThingId): number {
  return recipe(t).cap ?? Number.POSITIVE_INFINITY;
}

/** The thing a print id makes, or null for a part. */
function thingOf(id: PrintId): ThingId | null {
  const r = recipe(id).result;
  return r.kind === 'thing' ? r.thing : null;
}

/** Everything that does not hang together, in words; empty when the ship is consistent. Writes nothing. */
export function shipConsistencyIssues(ship: ShipFitView): string[] {
  const issues: string[] = [];
  const installed = ship.installed;
  for (const t of THING_IDS) {
    if (installed[t] > capOf(t)) issues.push(`installed.${t}: ${installed[t]} is above the cap ${capOf(t)}`);
  }
  if (ship.inheritedDrive && installed['jump-drive'] > 0) {
    issues.push('installed.jump-drive: an inherited drive and a built one');
  }
  const printers = shipStats(installed, ship.inheritedDrive).printers;
  if (ship.builds.length > printers) issues.push(`builds: ${ship.builds.length} builds on ${printers} printer(s)`);

  const inProgress = new Map<ThingId, number>();
  ship.builds.forEach((b, i) => {
    if (!isPrintId(b.recipe)) {
      issues.push(`builds.${i}: unknown recipe`);
      return;
    }
    const seconds = recipe(b.recipe).seconds;
    if (b.remainingS > seconds) issues.push(`builds.${i}.remainingS: ${b.remainingS} is above the recipe's ${seconds} s`);
    const t = thingOf(b.recipe);
    if (t !== null) inProgress.set(t, (inProgress.get(t) ?? 0) + 1);
  });
  for (const [t, n] of inProgress) {
    if (t === 'jump-drive' && ship.inheritedDrive) issues.push('builds: a JUMP DRIVE in progress beside an inherited drive');
    if (installed[t] + n > capOf(t)) issues.push(`builds: ${installed[t]} ${t} installed and ${n} in progress, above the cap ${capOf(t)}`);
  }
  return issues;
}

/**
 * A fit that passes `shipConsistencyIssues`, from anything (a whitelist):
 *  - installed: only the five ids, own properties, whole counts, each clipped
 *    to its cap; with an inherited drive the built JUMP DRIVE count is 0 (the
 *    inherited drive reaches further, so the ship's numbers do not change);
 *  - builds, in order: only print ids; remainingS clipped to
 *    [0, recipe.seconds], one that is not a number (NaN too) is the recipe's
 *    whole time (never early); a thing whose cap is reached by what is
 *    installed and in progress, or a JUMP DRIVE beside an inherited drive, is
 *    dropped; at most `printers` builds.
 */
export function consistentFit(src: {
  readonly installed: unknown;
  readonly inheritedDrive: boolean;
  readonly builds: unknown;
}): { installed: Installed; builds: FitBuild[] } {
  const inheritedDrive = src.inheritedDrive === true;
  const raw = typeof src.installed === 'object' && src.installed !== null ? (src.installed as Record<string, unknown>) : {};
  const installed = {} as Record<ThingId, number>;
  for (const t of THING_IDS) {
    const own = Object.prototype.hasOwnProperty.call(raw, t) ? wholeCount(raw[t]) : 0;
    installed[t] = Math.min(own, capOf(t));
  }
  if (inheritedDrive) installed['jump-drive'] = 0;

  const printers = shipStats(installed, inheritedDrive).printers;
  const builds: FitBuild[] = [];
  const inProgress = new Map<ThingId, number>();
  const list: readonly unknown[] = Array.isArray(src.builds) ? src.builds : [];
  for (const item of list) {
    if (builds.length >= printers) break;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const id = (item as { recipe?: unknown }).recipe;
    if (!isPrintId(id)) continue;
    const t = thingOf(id);
    if (t !== null) {
      if (t === 'jump-drive' && inheritedDrive) continue;
      const n = inProgress.get(t) ?? 0;
      if (installed[t] + n >= capOf(t)) continue;
      inProgress.set(t, n + 1);
    }
    const seconds = recipe(id).seconds;
    const left = (item as { remainingS?: unknown }).remainingS;
    const remainingS = typeof left === 'number' && !Number.isNaN(left) ? Math.min(seconds, Math.max(0, left)) : seconds;
    builds.push({ recipe: id, remainingS });
  }
  return { installed: Object.freeze(installed), builds };
}
