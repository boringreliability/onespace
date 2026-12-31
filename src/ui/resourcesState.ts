/**
 * v4 sub-plan 6, Task 3 — the resources screen as rules (DESIGN-6 §7.1, §7.3,
 * §7.6); v5 sub-plan 1, Task 7 — PARTS, the BUILD column and the printer
 * lines (DESIGN-1 §5.6). Pure: no DOM, no three.js, no bus. The DOM
 * (src/ui/Resources.ts) and the mode, gating and the key's binding in flight
 * are the screen's.
 *
 * `resourcesView(state)` is what the screen shows: the header (raw kilograms
 * and the parts' weight), all four hold lines in RESOURCE_ORDER (zero lines
 * too), the parts held (count > 0, PART_IDS order), the BUILD rows (REFINE,
 * REPAIR, then the known printer rows in RECIPES' order), the printer lines,
 * the column and the footer. A hold line's `text` is the name and the
 * kilograms only; the ▸ (selected) and ◉ (beam) marks are its flags, for the
 * DOM to draw. Exactly one row in all is `selected`.
 *
 * `resourcesKey(key, state)` turns a keydown into an event:
 *  - ← / → change the column (HOLD ↔ BUILD); standing there, or held: nothing.
 *  - ↑ / ↓ move the selection (a held arrow repeats); at either end nothing.
 *    In HOLD they run over the four resources, the parts shown, then the
 *    drones at work; in BUILD
 *    over the rows shown. From a mark that is not shown (a corrupt resource
 *    counts as ice, a part not shown as silicate, a recipe not shown as
 *    REFINE) the event names the row it lands on, so the stale mark is
 *    replaced.
 *  - Enter (or NumpadEnter, the same key: open choice 3): on a resource the
 *    beam takes it; on a part nothing, but a MINING DRONE is set out (`place`),
 *    and on a drone at work `pack` (the screen asks first when its store is lost); on a printer row `build` (also when it
 *    would be refused: the printer answers); on REFINE / REPAIR nothing.
 *    Held: nothing. Neither is bound in flight (D14).
 *  - O: a resource: throw out JETTISON_STEP_KG of it — always the step; the
 *    cargo rule throws out min(kg, held) and its result's kgOut is what the
 *    log reports. Shift+O: exactly what is held. Nothing of it (below what the
 *    line shows as 1 KG: dust, NaN, negative) gives no event. A part: one of
 *    it, Shift+O the whole count. In BUILD: nothing. Held: nothing.
 *  - I (RESOURCES_KEY) or Esc: close (held: nothing). Shift changes only O.
 *  - Ctrl / Meta / Alt chords, and the function keys the game does not bind
 *    (all but F2, the screenshot), are the browser's: no event, default kept.
 *  - Every other key: no event, kept from the browser — and the DOM keeps it
 *    from the flight (Review Focus 5).
 *
 * Every new field is optional: without them the screen behaves as v4's.
 * `known` omitted is nothing known (BUILD is REFINE and REPAIR); it is read
 * as a whitelist of print ids. A `column` that is neither counts as HOLD.
 */

import { RESOURCES_KEY, actionForKey } from '@/core/Input';
import type { Resource } from '@/gen/belt';
import type { ActionState } from '@/game/Mining';
import type { PrinterView } from '@/game/Printer';
import type { DroneRefusal, DroneView } from '@/game/Drones';
import { MINE_MIN_KG, OCCUPIED_TEXT, formatKg, refusalText as missText, type MiningRefusal } from '@/game/miningRules';
import { DRONE_STATUS_TEXT } from '@/game/places';
import { DRONE_STORE_KG } from '@/ship/drone';
import { JETTISON_STEP_KG } from '@/ship/cargo';
import { isBuildRefusal, isPartId, isPrintId, refusalText, type BuildRefusal } from '@/ship/printRules';
import { ITEM_NAME, PART_IDS, RECIPES, costText, partWeightKg, recipe, type PartId, type PrintId, type RecipeId } from '@/ship/recipes';
import type { Lead } from '@/game/Sites';
import { wholeCount } from '@/ship/shipStats';
import { READY_TEXT, actionRow, type ActionTone } from './actionRows';
import { printStatusText } from './printRows';

/** The screen's line order: the beam's old order (DESIGN-6 §7.1). The HUD keeps its own. */
export const RESOURCE_ORDER: readonly Resource[] = Object.freeze(['ice', 'rare', 'metal', 'silicate'] as const);

/** The default selection and beam, and what a value outside the four counts as. */
const DEFAULT_RESOURCE: Resource = 'ice';

/** What a part mark that is not shown counts as (Review Focus 13): the last resource line. */
const PART_FALLBACK: Resource = 'silicate';

/** What a recipe mark that is omitted or not shown counts as. */
const DEFAULT_RECIPE: RecipeId = 'refine';

const NAME: Readonly<Record<Resource, string>> = { ice: 'ICE', rare: 'RARE', metal: 'METAL', silicate: 'SILICATE' };

/** Throws out the step (Shift: all) of the selected resource. Only on this screen, never in flight (§7.3). */
const JETTISON_CODE = 'KeyO';

/** The keys as the footer prints them. */
const RESOURCES_LETTER = RESOURCES_KEY.replace(/^Key/, '');
const JETTISON_LETTER = JETTISON_CODE.replace(/^Key/, '');

/**
 * Below this an amount shows as 0 KG (formatKg rounds 0.5 up to 1): "nothing
 * of it", so O and Shift+O do nothing.
 */
const SHOWN_MIN_KG = 0.5;

export const RESOURCES_FOOTER =
  `↑↓ SELECT   ←→ COLUMN   ENTER BEAM / BUILD   ${JETTISON_LETTER} JETTISON   ` +
  `SHIFT+${JETTISON_LETTER} ALL   ${RESOURCES_LETTER} CLOSE`;

/** [v5] A row whose recipe the ship has not found. */
export const UNKNOWN_TEXT = 'UNKNOWN';

/** [v5] Sub-plan 4: a drone's state as this screen words it, and why one cannot be set out or packed down. */
const PACK_REFUSAL: Readonly<Record<DroneRefusal, string>> = {
  elsewhere: 'NOT IN THIS SYSTEM',
  range: 'OUT OF RANGE',
  speed: 'MATCH SPEED',
  'hold-full': 'HOLD FULL',
};

export function packRefusalText(r: DroneRefusal): string {
  return `CANNOT PACK DOWN — ${PACK_REFUSAL[r]}`;
}

export function placeRefusalText(r: MiningRefusal | 'cruise' | 'jump', beam: Resource): string {
  return `CANNOT SET OUT — ${r === 'cruise' || r === 'jump' ? OCCUPIED_TEXT[r] : missText(r, beam)}`;
}

export type ResourcesColumn = 'hold' | 'build';

/** What a printer row says when the screen is given no refusal rule: never a false READY. */
const NO_RULE: BuildRefusal = Object.freeze({ reason: 'unknown' as const });

/**
 * A refusal as the rules give it, or NO_RULE for anything else (Task 7 review
 * M3): a whitelist (`isBuildRefusal`), so a value that is not a known refusal
 * never throws in `refusalText` and never reads READY — it is blocked.
 */
function knownRefusal(r: unknown): BuildRefusal {
  return isBuildRefusal(r) ? r : NO_RULE;
}

export interface ResourcesView {
  header: string;
  /** [v5-1b] What the ship needs to leave; null with a drive. */
  goal: string | null;
  /** [v5] Sub-plan 2: where to look for what is unknown; null when nothing is. */
  lead: string | null;
  hold: ReadonlyArray<{ resource: Resource; text: string; selected: boolean; beam: boolean }>;
  parts: ReadonlyArray<{ part: PartId; text: string; selected: boolean }>;
  build: ReadonlyArray<{ id: RecipeId; label: string; cost: string; status: string; tone: ActionTone; selected: boolean }>;
  printers: readonly string[];
  /** [v5] Sub-plan 4: the mine drones at work, and what Enter does with the drone marked (null: none is). */
  drones: ReadonlyArray<{ id: string; name: string; resource: string; store: string; status: string; place: string; tone: ActionTone; selected: boolean }>;
  note: string | null;
  column: ResourcesColumn;
  footer: string;
}

/** The screen's marks, shared by the view and the keys. All optional (v4's screen without them). */
interface Marks {
  readonly parts?: Readonly<Record<PartId, number>>;
  /** Default 'hold'; anything else counts as 'hold'. */
  readonly column?: ResourcesColumn;
  /** The part marked in HOLD; a part not shown counts as silicate. */
  readonly part?: PartId | null;
  /** [v5] Sub-plan 4: the mine drones at work, rows under PARTS in the HOLD column's order, and the one marked. */
  readonly drones?: readonly DroneView[];
  readonly drone?: string | null;
  /** The row marked in BUILD; omitted or not shown counts as REFINE. */
  readonly recipe?: RecipeId;
  /** The print recipes known; omitted is none. A whitelist of print ids. */
  readonly known?: readonly PrintId[];
  /** [v5] Sub-plan 2: recipes the ship lacks but knows it lacks (CORE): a row that says UNKNOWN. */
  readonly unknown?: readonly PrintId[];
}

export interface ResourcesViewInput extends Marks {
  /** [v5-1b] False draws the goal line; true or omitted: none. */
  readonly hasJumpDrive?: boolean;
  /** [v5] The next step towards CORE (`Sites.lead`). */
  readonly lead?: Lead | null;
  readonly cargo: Readonly<Record<Resource, number>>;
  readonly capacityKg: number;
  readonly selected: Resource;
  readonly beam: Resource;
  readonly refine: ActionState;
  readonly repair: ActionState;
  /** Why a print recipe may not start now; null when it may. */
  readonly refusal?: (id: PrintId) => BuildRefusal | null;
  readonly printers?: readonly PrinterView[];
  /** [v5] Why the drone in the hold cannot be set out now, why the marked one cannot be packed down; null: it can. */
  readonly placeRefusal?: MiningRefusal | 'cruise' | 'jump' | null;
  readonly packRefusal?: DroneRefusal | null;
  /** The marked drone's store would be lost and Enter has been pressed once. */
  readonly confirming?: boolean;
}

export type ResourcesEvent =
  | { kind: 'select'; resource: Resource }
  | { kind: 'beam'; resource: Resource }
  | { kind: 'jettison'; resource: Resource; kg: number }
  | { kind: 'close' }
  | { kind: 'column'; column: ResourcesColumn }
  | { kind: 'select-part'; part: PartId }
  | { kind: 'select-recipe'; recipe: RecipeId }
  | { kind: 'build'; recipe: PrintId }
  | { kind: 'jettison-part'; part: PartId; count: number }
  | { kind: 'select-drone'; drone: string }
  | { kind: 'place' }
  | { kind: 'pack'; drone: string };

export interface ResourcesKeyInput {
  readonly code: string;
  readonly shift: boolean;
  readonly repeat: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly alt?: boolean;
}

export interface ResourcesKeyState extends Marks {
  readonly selected: Resource;
  readonly cargo: Readonly<Record<Resource, number>>;
}

export interface ResourcesKeyResult {
  event: ResourcesEvent | null;
  preventDefault: boolean;
}

/** The index in RESOURCE_ORDER; a value outside the four counts as ice. */
function indexOf(r: Resource): number {
  const i = RESOURCE_ORDER.indexOf(r);
  return i >= 0 ? i : RESOURCE_ORDER.indexOf(DEFAULT_RESOURCE);
}

/** One of the four: the value itself, or ice for anything else. */
function oneOfFour(r: Resource): Resource {
  return RESOURCE_ORDER[indexOf(r)]!;
}

/** What the hold holds of it: a finite amount above zero, or 0. */
function heldKg(cargo: Readonly<Record<Resource, number>>, r: Resource): number {
  const kg = cargo[r];
  return Number.isFinite(kg) && kg > 0 ? kg : 0;
}

/** How many of a part are held: a whole count, or 0 (NaN, negative, Infinity: none, A7). */
function heldCount(parts: Readonly<Record<PartId, number>> | undefined, p: PartId): number {
  return wholeCount(parts?.[p]);
}

/**
 * What the hold weighs: the four resources (finite, above zero) and the parts
 * held (DESIGN-1 §5.4: a part weighs its raw price). The sheet's header and
 * the review shots' free room both read it.
 */
export function holdMassKg(cargo: Readonly<Record<Resource, number>>, parts?: Readonly<Record<PartId, number>>): number {
  let total = 0;
  for (const r of RESOURCE_ORDER) total += heldKg(cargo, r);
  for (const p of PART_IDS) total += heldCount(parts, p) * partWeightKg(p);
  return total;
}

function columnOf(m: Marks): ResourcesColumn {
  return m.column === 'build' ? 'build' : 'hold';
}

/** The parts shown, in PART_IDS order. */
function shownParts(m: Marks): PartId[] {
  return PART_IDS.filter((p) => heldCount(m.parts, p) > 0);
}

/** The BUILD rows shown: the hand rows, then the known print rows, in RECIPES' order. */
function shownRecipes(m: Marks): RecipeId[] {
  const known: readonly unknown[] = [...(Array.isArray(m.known) ? m.known : []), ...(Array.isArray(m.unknown) ? m.unknown : [])];
  return RECIPES.filter((r) => r.by === 'hand' || (isPrintId(r.id) && known.includes(r.id))).map((r) => r.id);
}

/** A HOLD row: a resource line, a part line or a mine drone at work. */
type HoldRow = { kind: 'resource'; resource: Resource } | { kind: 'part'; part: PartId } | { kind: 'drone'; drone: string };

/** The HOLD rows in key order: the four resources, the parts shown, the drones. */
function holdRows(parts: readonly PartId[], drones: readonly DroneView[]): HoldRow[] {
  return [
    ...RESOURCE_ORDER.map((resource): HoldRow => ({ kind: 'resource', resource })),
    ...parts.map((part): HoldRow => ({ kind: 'part', part })),
    ...drones.map((d): HoldRow => ({ kind: 'drone', drone: d.id })),
  ];
}

/** Whether a part is marked at all (shown or not). */
function partMarked(m: Marks): boolean {
  return m.part !== null && m.part !== undefined;
}

function droneMarked(m: Marks): boolean {
  return m.drone !== null && m.drone !== undefined;
}

/** Where the HOLD mark stands: a drone or a shown part; silicate for one not shown; else the resource (ice for a corrupt one). */
function holdIndex(m: Marks & { readonly selected: Resource }, parts: readonly PartId[]): number {
  if (droneMarked(m)) {
    const at = (m.drones ?? []).findIndex((d) => d.id === m.drone);
    return at >= 0 ? RESOURCE_ORDER.length + parts.length + at : RESOURCE_ORDER.indexOf(PART_FALLBACK);
  }
  if (partMarked(m)) {
    const at = isPartId(m.part) ? parts.indexOf(m.part) : -1;
    return at >= 0 ? RESOURCE_ORDER.length + at : RESOURCE_ORDER.indexOf(PART_FALLBACK);
  }
  return indexOf(m.selected);
}

/** Where the BUILD mark stands: a shown row, else REFINE. */
function buildIndex(m: Marks, recipes: readonly RecipeId[]): number {
  const at = (recipes as readonly unknown[]).indexOf(m.recipe);
  return at >= 0 ? at : recipes.indexOf(DEFAULT_RECIPE);
}

/**
 * [v5-1b] The way out, in one line: the parts aboard against the drive's
 * price, read from its recipe (a part added to the price joins by itself).
 * While the drive prints its parts are spent, so the line says how far it is.
 */
export function goalText(
  s: Pick<ResourcesViewInput, 'hasJumpDrive' | 'parts' | 'printers' | 'unknown'>,
): string | null {
  if (s.hasJumpDrive !== false) return null;
  const printing = (s.printers ?? []).find((p) => p.recipe === 'jump-drive');
  if (printing) return `TO LEAVE: ${printStatusText(printing)}`;
  const drive = recipe('jump-drive');
  const parts = drive.cost.flatMap((c) =>
    isPartId(c.item)
      ? [isUnknown(s, c.item) && heldCount(s.parts, c.item) === 0 ? `${ITEM_NAME[c.item]} ?` : `${ITEM_NAME[c.item]} ${Math.min(heldCount(s.parts, c.item), c.n)}/${c.n}`]
      : [],
  );
  return `TO LEAVE: ${drive.name}   ${parts.join(' · ')}`;
}

/**
 * [v5] Sub-plan 2, S6: the one next step towards CORE, with its key, in the
 * order the trail is walked. Shown with a drive too: the part is still unknown.
 */
export function leadText(lead: Lead | null | undefined): string | null {
  if (!lead) return null;
  const world = 'world' in lead ? lead.world.toUpperCase() : '';
  switch (lead.step) {
    case 'belt':
      return 'CORE IS UNKNOWN — SEARCH THE BELT: FLY TO ANY FIELD';
    case 'contact':
      return 'CORE IS UNKNOWN — FLY TO THE CONTACT IN THE BELT AND SCAN IT (T)';
    case 'world':
      return `CORE IS UNKNOWN — FLY TO ${world} AND SCAN IT (T)`;
    case 'outpost':
      return `CORE IS UNKNOWN — LAND AT THE OUTPOST ON ${world} (L) AND SCAN IT (T)`;
  }
}

function isUnknown(m: Pick<Marks, 'unknown'>, id: RecipeId): boolean {
  return Array.isArray(m.unknown) && (m.unknown as readonly unknown[]).includes(id);
}

export function resourcesView(s: ResourcesViewInput): ResourcesView {
  const column = columnOf(s);
  const beam = oneOfFour(s.beam);
  const parts = shownParts(s);
  const recipes = shownRecipes(s);
  const holdAt = column === 'hold' ? holdIndex(s, parts) : -1;
  const buildAt = column === 'build' ? buildIndex(s, recipes) : -1;

  const hold = RESOURCE_ORDER.map((resource, i) => {
    const kg = heldKg(s.cargo, resource);
    return { resource, text: `${NAME[resource]} ${formatKg(kg)} KG`, selected: i === holdAt, beam: resource === beam };
  });
  // The parts weigh in the hold too.
  const total = holdMassKg(s.cargo, s.parts);
  const partLines = parts.map((part, i) => ({
    part,
    text: `${ITEM_NAME[part]} ${heldCount(s.parts, part)}`,
    selected: RESOURCE_ORDER.length + i === holdAt,
  }));

  const build = recipes.map((id, i) => {
    const r = recipe(id);
    let status: string;
    let tone: ActionTone;
    if (isUnknown(s, id)) return { id, label: r.name, cost: '?', status: UNKNOWN_TEXT, tone: 'blocked' as const, selected: i === buildAt };
    if (id === 'refine' || id === 'repair') {
      // The HUD's own rule (actionRow), so the screen and the HUD cannot say different things.
      const kind = id;
      const row = actionRow(kind, kind === 'refine' ? s.refine : s.repair);
      status = row.text;
      tone = row.tone;
    } else {
      const refusal = s.refusal ? s.refusal(id) : NO_RULE;
      status = refusal === null ? READY_TEXT : refusalText(knownRefusal(refusal));
      tone = refusal === null ? 'ready' : 'blocked';
    }
    return { id, label: r.name, cost: costText(r), status, tone, selected: i === buildAt };
  });

  const droneRows = (s.drones ?? []).map((d, i) => ({
    id: d.id,
    name: d.name,
    resource: NAME[d.resource],
    store: `${formatKg(d.storeKg)} / ${formatKg(DRONE_STORE_KG)} KG`,
    status: DRONE_STATUS_TEXT[d.status],
    place: d.place.toUpperCase(),
    tone: d.status === 'mining' ? ('running' as const) : ('ready' as const),
    selected: RESOURCE_ORDER.length + parts.length + i === holdAt,
  }));

  // The same words as the HUD's PRINT rows (printStatusText, one source).
  const printers = (s.printers ?? []).map((v, i) => `PRINTER ${i + 1}  ${printStatusText(v) || 'IDLE'}`);

  return {
    header: `HOLD ${formatKg(total)} / ${formatKg(s.capacityKg)} KG`,
    goal: goalText(s),
    lead: leadText(s.lead),
    hold,
    parts: partLines,
    build,
    printers,
    drones: droneRows,
    note: noteText(s, parts[holdAt - RESOURCE_ORDER.length] ?? null, (s.drones ?? [])[holdAt - RESOURCE_ORDER.length - parts.length] ?? null, beam),
    column,
    footer: RESOURCES_FOOTER,
  };
}

/** [v5] Sub-plan 4: what Enter does with the drone marked, or why it does nothing. */
function noteText(s: ResourcesViewInput, part: PartId | null, drone: DroneView | null, beam: Resource): string | null {
  if (part === 'drone') {
    const no = s.placeRefusal === undefined ? 'no-target' : s.placeRefusal;
    return no === null ? `ENTER SETS IT OUT AT THIS ASTEROID TO MINE ${NAME[beam]}` : placeRefusalText(no, beam);
  }
  if (!drone) return null;
  const no = s.packRefusal === undefined ? 'range' : s.packRefusal;
  if (no !== null) return packRefusalText(no);
  if (s.confirming) return `${formatKg(drone.storeKg)} KG ${NAME[drone.resource]} WILL BE LOST — ENTER AGAIN TO PACK DOWN`;
  return losesStore(drone) ? `ENTER PACKS IT DOWN — ITS STORE WILL BE LOST` : 'ENTER PACKS IT DOWN';
}

/** Packed down now, it would leave something behind. */
export function losesStore(d: Pick<DroneView, 'storeKg'>): boolean {
  return d.storeKg >= MINE_MIN_KG;
}

const NONE: Readonly<ResourcesKeyResult> = Object.freeze({ event: null, preventDefault: true });
const BROWSER: Readonly<ResourcesKeyResult> = Object.freeze({ event: null, preventDefault: false });

const FUNCTION_KEY = /^F(?:[1-9]|1[0-2])$/;

function act(event: ResourcesEvent): ResourcesKeyResult {
  return { event, preventDefault: true };
}

/** ↑ / ↓ one step within `length` rows from `i`; it stays at either end. */
function step(code: string, i: number, length: number): number {
  return Math.min(Math.max(code === 'ArrowDown' ? i + 1 : i - 1, 0), length - 1);
}

// The arrows send an event whenever the target differs from the mark given,
// so a stale or corrupt mark is replaced on either arrow (A5).

function holdArrow(k: ResourcesKeyInput, s: ResourcesKeyState): ResourcesKeyResult {
  const parts = shownParts(s);
  const rows = holdRows(parts, s.drones ?? []);
  const target = rows[step(k.code, holdIndex(s, parts), rows.length)]!;
  const marked = partMarked(s) || droneMarked(s);
  if (target.kind === 'drone') {
    if (target.drone === s.drone) return { ...NONE };
    return act({ kind: 'select-drone', drone: target.drone });
  }
  if (target.kind === 'part') {
    if (!droneMarked(s) && target.part === s.part) return { ...NONE };
    return act({ kind: 'select-part', part: target.part });
  }
  if (!marked && target.resource === s.selected) return { ...NONE };
  return act({ kind: 'select', resource: target.resource });
}

function buildArrow(k: ResourcesKeyInput, s: ResourcesKeyState): ResourcesKeyResult {
  const recipes = shownRecipes(s);
  const target = recipes[step(k.code, buildIndex(s, recipes), recipes.length)]!;
  const given = s.recipe === undefined ? DEFAULT_RECIPE : s.recipe;
  if (target === given) return { ...NONE };
  return act({ kind: 'select-recipe', recipe: target });
}

export function resourcesKey(k: ResourcesKeyInput, s: ResourcesKeyState): ResourcesKeyResult {
  // The browser's shortcuts keep working: chords, and the function keys the game does not bind.
  if (k.ctrl || k.meta || k.alt) return { ...BROWSER };
  if (FUNCTION_KEY.test(k.code) && actionForKey(k.code) === undefined) return { ...BROWSER };

  const column = columnOf(s);
  if (k.code === 'ArrowDown' || k.code === 'ArrowUp') {
    // A held arrow repeats; at either end it stays (no event).
    return column === 'build' ? buildArrow(k, s) : holdArrow(k, s);
  }
  // A held key never acts (a held ← / → included).
  if (k.repeat) return { ...NONE };

  if (k.code === 'ArrowRight') return column === 'hold' ? act({ kind: 'column', column: 'build' }) : { ...NONE };
  if (k.code === 'ArrowLeft') return column === 'build' ? act({ kind: 'column', column: 'hold' }) : { ...NONE };
  if (k.code === RESOURCES_KEY || k.code === 'Escape') return act({ kind: 'close' });

  if (column === 'build') {
    // Only Enter acts here: a printer row asks the printer (a refused one too); REFINE / REPAIR do nothing.
    if (k.code !== 'Enter' && k.code !== 'NumpadEnter') return { ...NONE };
    const recipes = shownRecipes(s);
    const id = recipes[buildIndex(s, recipes)]!;
    return isPrintId(id) ? act({ kind: 'build', recipe: id }) : { ...NONE };
  }

  const parts = shownParts(s);
  const row = holdRows(parts, s.drones ?? [])[holdIndex(s, parts)]!;
  switch (k.code) {
    case 'Enter':
    case 'NumpadEnter':
      if (row.kind === 'resource') return act({ kind: 'beam', resource: row.resource });
      if (row.kind === 'drone') return act({ kind: 'pack', drone: row.drone });
      return row.part === 'drone' ? act({ kind: 'place' }) : { ...NONE };
    case JETTISON_CODE: {
      if (row.kind === 'drone') return { ...NONE };
      if (row.kind === 'part') {
        return act({ kind: 'jettison-part', part: row.part, count: k.shift ? heldCount(s.parts, row.part) : 1 });
      }
      const held = heldKg(s.cargo, row.resource);
      if (held < SHOWN_MIN_KG) return { ...NONE };
      return act({ kind: 'jettison', resource: row.resource, kg: k.shift ? held : JETTISON_STEP_KG });
    }
    default:
      return { ...NONE };
  }
}
