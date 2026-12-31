/**
 * v4 sub-plan 6, Task 3 (phase A) — the resources screen as rules
 * (DESIGN-6 §7.1, §7.3, §7.6). Pure: no DOM, no bus. The screen's state
 * becomes lines (`resourcesView`), a key becomes an event (`resourcesKey`).
 * The DOM (src/ui/Resources.ts) is Task 4's.
 *
 * Assumed surface (src/ui/resourcesState.ts):
 *
 *   RESOURCE_ORDER: readonly Resource[]           // ['ice', 'rare', 'metal', 'silicate']
 *   (v5 sub-plan 1, Task 7: USES is gone — its rows are RECIPES' hand rows —
 *   and the view's `uses` is `build`; see the v5 sections at the end.)
 *   USES: ReadonlyArray<{ label: string; cost: string; … }>
 *      // [ { REFINE, 'ICE → PROPELLANT' }, { REPAIR, '600 METAL + 400 SIL' } ],
 *      // the numbers read from REPAIR_METAL_KG / REPAIR_SILICATE_KG
 *   interface ResourcesView {
 *     header: string;                              // `HOLD 6 250 / 8 000 KG`
 *     hold: ReadonlyArray<{ resource; text; selected; beam }>;
 *     uses: ReadonlyArray<{ label; cost; status; tone: 'ready' | 'blocked' | 'running' }>;
 *     footer: string;
 *   }
 *   resourcesView(s: { cargo; capacityKg; selected; beam; refine: ActionState; repair: ActionState }): ResourcesView
 *   type ResourcesEvent =
 *     | { kind: 'select'; resource } | { kind: 'beam'; resource }
 *     | { kind: 'jettison'; resource; kg } | { kind: 'close' }
 *   resourcesKey(k: { code; shift; repeat; ctrl?; meta?; alt? }, s: { selected; cargo }):
 *     { event: ResourcesEvent | null; preventDefault: boolean }
 *
 * Choices this file pins (phase A, for the owner's approval):
 *  - A hold line's `text` is the name and the kilograms only (`ICE  5 000 KG`,
 *    spacing free); the ▸ and ◉ marks are the `selected` / `beam` flags.
 *  - An arrow that cannot move (down from silicate, up from ice) gives no event.
 *  - `KeyO` always carries JETTISON_STEP_KG, also when less is held: the cargo
 *    rule throws out min(kg, held), and the log reports what really left.
 *    `Shift+KeyO` carries exactly what is held.
 *  - "Nothing of it" means what the line shows: below what formatKg prints as
 *    1 (dust, NaN, negative) O and Shift+O give no event.
 *  - Shift changes only O. A held key (repeat) still moves the selection, but
 *    never beams, jettisons or closes.
 *  - Ctrl / Meta / Alt chords and the function keys other than the game's F2
 *    are the browser's: no event, preventDefault false (as titleKey /
 *    conflictKey do for chords). Every other key gives no event but is kept
 *    from the browser — and the DOM keeps it from the flight (Review Focus 5).
 *  - A selection or beam outside the four counts as ice, the default.
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs, so a failure
 * says what is missing and `npm run typecheck` stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import type { Resource } from '@/gen/belt';
import type { ActionState } from '@/game/Mining';
import { formatKg } from '@/game/miningRules';
import { CARGO_CAPACITY_KG, JETTISON_STEP_KG, REPAIR_METAL_KG, REPAIR_SILICATE_KG } from '@/ship/cargo';
import { actionRow } from './actionRows';
// v5 sub-plan 1, Task 7: the types and tables these sections read (all exist since Tasks 3–4).
import type { PrinterView } from '@/game/Printer';
import { refusalText, type BuildRefusal } from '@/ship/printRules';
import { PART_IDS, PRINT_IDS, RECIPES, costText, partWeightKg, type PartId, type PrintId, type RecipeId } from '@/ship/recipes';
import { READY_TEXT } from './actionRows';

// -----------------------------------------------------------------------------
// The module under test, loaded without the type checker following the path.

type Cargo4 = Readonly<Record<Resource, number>>;
type Tone = 'ready' | 'blocked' | 'running';

interface HoldLine {
  resource: Resource;
  text: string;
  selected: boolean;
  beam: boolean;
}
interface UseLine {
  label: string;
  cost: string;
  status: string;
  tone: Tone;
}
interface View {
  header: string;
  hold: readonly HoldLine[];
  build: readonly UseLine[]; // v5 Task 7: was `uses`
  footer: string;
}
interface ViewInput {
  cargo: Cargo4;
  capacityKg: number;
  selected: Resource;
  beam: Resource;
  refine: ActionState;
  repair: ActionState;
}
type Event =
  | { kind: 'select'; resource: Resource }
  | { kind: 'beam'; resource: Resource }
  | { kind: 'jettison'; resource: Resource; kg: number }
  | { kind: 'close' };
interface KeyIn {
  code: string;
  shift: boolean;
  repeat: boolean;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
}
interface KeyOut {
  event: Event | null;
  preventDefault: boolean;
}

interface Mod {
  RESOURCE_ORDER?: readonly Resource[];
  USES?: ReadonlyArray<{ label: string; cost: string }>;
  resourcesView?: (s: ViewInput) => View;
  resourcesKey?: (k: KeyIn, s: { selected: Resource; cargo: Cargo4 }) => KeyOut;
}

const MODULE = './resourcesState';
let mod: Mod = {};
let loadError: unknown = null;

beforeAll(async () => {
  try {
    mod = (await import(/* @vite-ignore */ MODULE)) as Mod;
  } catch (e) {
    loadError = e;
  }
});

function need<K extends keyof Mod>(name: K): NonNullable<Mod[K]> {
  expect(loadError, 'src/ui/resourcesState.ts must exist').toBeNull();
  expect(mod[name], `resourcesState must export ${name}`).toBeDefined();
  return mod[name] as NonNullable<Mod[K]>;
}

// -----------------------------------------------------------------------------
// Helpers.

const SCREEN_ORDER: readonly Resource[] = ['ice', 'rare', 'metal', 'silicate'];
const NAME: Readonly<Record<Resource, string>> = { ice: 'ICE', rare: 'RARE', metal: 'METAL', silicate: 'SILICATE' };

const FOOTER = '↑↓ SELECT   ←→ COLUMN   ENTER BEAM / BUILD   O JETTISON   SHIFT+O ALL   I CLOSE';

const idle = { progress: 0, shownKg: 0, leftS: 0, resource: null } as const;
const ready: ActionState = { kind: 'ready', ...idle };
const blocked = (reason: Extract<ActionState, { kind: 'blocked' }>['reason']): ActionState => ({ kind: 'blocked', reason, ...idle });
const timed = (leftS: number, progress: number): ActionState => ({ kind: 'running', progress, shownKg: 0, leftS, resource: null });

const cargo = (o: Partial<Record<Resource, number>> = {}): Cargo4 => ({ ice: 0, rare: 0, metal: 0, silicate: 0, ...o });

/** The sketch in DESIGN-6 §7.1. */
const SKETCH = cargo({ ice: 5000, rare: 250, metal: 1000, silicate: 0 });

const input = (o: Partial<ViewInput> = {}): ViewInput => ({
  cargo: cargo(),
  capacityKg: CARGO_CAPACITY_KG,
  selected: 'ice',
  beam: 'ice',
  refine: ready,
  repair: ready,
  ...o,
});

const key = (code: string, o: Partial<KeyIn> = {}): KeyIn => ({ code, shift: false, repeat: false, ...o });
const NONE: KeyOut = { event: null, preventDefault: true };
const BROWSER: KeyOut = { event: null, preventDefault: false };

/** `^ NAME  1 234 KG $`, spacing free. */
const lineRe = (r: Resource, kg: number): RegExp => new RegExp(`^\\s*${NAME[r]}\\s+${formatKg(kg)} KG\\s*$`);

/** A resource that is not one of the four (a corrupt value from outside the types). */
const GOLD = 'gold' as unknown as Resource;

// Key codes built, not typed, so no binding is spelled out here.
const letter = (c: string): string => `Key${c}`;
const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
const SCREEN_LETTERS = ['I', 'O'];
const OTHER_KEYS: readonly string[] = [
  ...LETTERS.filter((c) => !SCREEN_LETTERS.includes(c)).map(letter),
  ...Array.from({ length: 10 }, (_, i) => `Digit${i}`),
  'Space',
  'Tab',
  'ShiftLeft',
  'Comma',
  'Period',
  'F2',
];
/** Function keys left to the browser (reload, fullscreen, devtools …); F2 is the game's screenshot. */
const BROWSER_F_KEYS: readonly string[] = Array.from({ length: 12 }, (_, i) => `F${i + 1}`).filter((f) => f !== 'F2');

// =============================================================================
//  The order and the table
// =============================================================================

describe('RESOURCE_ORDER and the hand rows', () => {
  it('Given the screen, Then the order is ice, rare, metal, silicate (the beam\'s old order)', () => {
    expect(need('RESOURCE_ORDER')).toEqual(['ice', 'rare', 'metal', 'silicate']);
  });

  it('Given RECIPES\' two hand rows, Then they keep USES\' labels and prices: REFINE / ICE → PROPELLANT and REPAIR / 600 METAL + 400 SIL, the numbers read from the repair constants', () => {
    // Preconditions: the spec's numbers are today's constants.
    expect(REPAIR_METAL_KG).toBe(600);
    expect(REPAIR_SILICATE_KG).toBe(400);
    const hand = RECIPES.filter((r) => r.by === 'hand');
    expect(hand).toHaveLength(2);
    expect(hand[0]!.name).toBe('REFINE');
    expect(costText(hand[0]!)).toBe('ICE → PROPELLANT');
    expect(hand[1]!.name).toBe('REPAIR');
    expect(costText(hand[1]!)).toBe(`${formatKg(REPAIR_METAL_KG)} METAL + ${formatKg(REPAIR_SILICATE_KG)} SIL`);
    expect(costText(hand[1]!)).toBe('600 METAL + 400 SIL');
  });
});

// =============================================================================
//  resourcesView — what the screen shows
// =============================================================================

describe('resourcesView — HOLD', () => {
  it('Given the sketch\'s hold (silicate 0 kg), Then all four resources are shown in RESOURCE_ORDER, with their kilograms', () => {
    const v = need('resourcesView')(input({ cargo: SKETCH }));
    expect(SKETCH.silicate).toBe(0); // precondition: a zero line is in it
    expect(v.hold.map((l) => l.resource)).toEqual(SCREEN_ORDER);
    for (const l of v.hold) expect(l.text, l.resource).toMatch(lineRe(l.resource, SKETCH[l.resource]));
    expect(v.hold[0]!.text).toMatch(/^\s*ICE\s+5 000 KG\s*$/);
    expect(v.hold[1]!.text).toMatch(/^\s*RARE\s+250 KG\s*$/);
    expect(v.hold[2]!.text).toMatch(/^\s*METAL\s+1 000 KG\s*$/);
    expect(v.hold[3]!.text).toMatch(/^\s*SILICATE\s+0 KG\s*$/);
  });

  it('Given an empty hold, Then all four lines are still there, each at 0 KG', () => {
    const v = need('resourcesView')(input());
    expect(v.hold.map((l) => l.resource)).toEqual(SCREEN_ORDER);
    for (const l of v.hold) expect(l.text, l.resource).toMatch(lineRe(l.resource, 0));
  });

  it('Given a hold line, Then its text carries no ▸ or ◉: the marks are the selected / beam flags', () => {
    const v = need('resourcesView')(input({ cargo: SKETCH, selected: 'metal', beam: 'metal' }));
    for (const l of v.hold) expect(l.text, l.resource).not.toMatch(/[▸◉]/);
  });

  it.each([
    ['ice', 'ice'],
    ['metal', 'rare'],
    ['silicate', 'ice'],
    ['rare', 'silicate'],
  ] as const)('Given selected %s and beam %s, Then exactly one line is selected and exactly one is the beam, each the named one', (selected, beam) => {
    const v = need('resourcesView')(input({ cargo: SKETCH, selected, beam }));
    const sel = v.hold.filter((l) => l.selected);
    const bm = v.hold.filter((l) => l.beam);
    expect(sel).toHaveLength(1);
    expect(bm).toHaveLength(1);
    expect(sel[0]!.resource).toBe(selected);
    expect(bm[0]!.resource).toBe(beam);
  });

  it('Given the beam on a resource the hold has none of (rare, 0 kg), Then that line is still the beam', () => {
    const v = need('resourcesView')(input({ cargo: cargo({ ice: 3000 }), beam: 'rare' }));
    const rare = v.hold.find((l) => l.resource === 'rare')!;
    expect(rare.text).toMatch(lineRe('rare', 0));
    expect(rare.beam).toBe(true);
  });

  it('Given a selection and a beam outside the four (a corrupt value), Then the one selected line and the one beam line are ice, the default', () => {
    const v = need('resourcesView')(input({ cargo: SKETCH, selected: GOLD, beam: GOLD }));
    expect(v.hold.filter((l) => l.selected).map((l) => l.resource)).toEqual(['ice']);
    expect(v.hold.filter((l) => l.beam).map((l) => l.resource)).toEqual(['ice']);
  });

  it('Given cargo values that are NaN or negative, Then those lines show 0 KG and the header does not count them', () => {
    const v = need('resourcesView')(input({ cargo: cargo({ ice: Number.NaN, rare: -50, metal: 1000, silicate: -0.4 }) }));
    expect(v.hold.find((l) => l.resource === 'ice')!.text).toMatch(lineRe('ice', 0));
    expect(v.hold.find((l) => l.resource === 'rare')!.text).toMatch(lineRe('rare', 0));
    expect(v.hold.find((l) => l.resource === 'silicate')!.text).toMatch(lineRe('silicate', 0));
    expect(v.hold.find((l) => l.resource === 'metal')!.text).toMatch(lineRe('metal', 1000));
    expect(v.header).toBe('HOLD 1 000 / 8 000 KG');
  });

  it('Given dust (0.3 kg ice), Then the line shows 0 KG, as formatKg prints it', () => {
    expect(formatKg(0.3)).toBe('0'); // precondition
    const v = need('resourcesView')(input({ cargo: cargo({ ice: 0.3 }) }));
    expect(v.hold[0]!.text).toMatch(/^\s*ICE\s+0 KG\s*$/);
  });
});

describe('resourcesView — header and footer', () => {
  it('Given the sketch\'s hold, Then the header is HOLD 6 250 / 8 000 KG', () => {
    expect(CARGO_CAPACITY_KG).toBe(8000); // precondition
    expect(need('resourcesView')(input({ cargo: SKETCH })).header).toBe('HOLD 6 250 / 8 000 KG');
  });

  it('Given an empty hold, Then the header is HOLD 0 / 8 000 KG', () => {
    expect(need('resourcesView')(input()).header).toBe('HOLD 0 / 8 000 KG');
  });

  it('Given a full hold, Then the header is HOLD 8 000 / 8 000 KG', () => {
    const full = cargo({ ice: 5000, rare: 500, metal: 1500, silicate: 1000 });
    expect(full.ice + full.rare + full.metal + full.silicate).toBe(CARGO_CAPACITY_KG); // precondition
    expect(need('resourcesView')(input({ cargo: full })).header).toBe('HOLD 8 000 / 8 000 KG');
  });

  it('Given another capacity, Then the header reads the capacity it is handed, not the constant', () => {
    expect(need('resourcesView')(input({ capacityKg: 4000, cargo: cargo({ metal: 250 }) })).header).toBe('HOLD 250 / 4 000 KG');
  });

  it('Given any state, Then the footer is the spec\'s line, word for word', () => {
    expect(JETTISON_STEP_KG).toBe(250); // precondition
    const view = need('resourcesView');
    for (const s of [input(), input({ cargo: SKETCH, selected: 'silicate', beam: 'rare', refine: timed(3, 0.5) })]) {
      const v = view(s);
      expect(v.footer).toBe(FOOTER);
    }
  });
});

describe('resourcesView — BUILD\'s hand rows have the HUD\'s status', () => {
  /** One example per tone, per row. */
  const EXAMPLES: ReadonlyArray<{ tone: Tone; refine: ActionState; repair: ActionState }> = [
    { tone: 'ready', refine: ready, repair: ready },
    { tone: 'blocked', refine: blocked('tank-full'), repair: blocked('insufficient') },
    { tone: 'running', refine: timed(5.2, 0.35), repair: timed(9.01, 0.1) },
  ];

  it.each(EXAMPLES)('Given refine and repair $tone, Then each hand row\'s status and tone are what actionRow gives the HUD for the same state', ({ tone, refine, repair }) => {
    // Preconditions: the example is the tone it claims.
    expect(actionRow('refine', refine).tone).toBe(tone);
    expect(actionRow('repair', repair).tone).toBe(tone);
    const v = need('resourcesView')(input({ refine, repair }));
    expect(v.build.slice(0, 2).map((b) => b.label)).toEqual(['REFINE', 'REPAIR']);
    expect(v.build[0]!.label).toBe('REFINE');
    expect(v.build[0]!.status).toBe(actionRow('refine', refine).text);
    expect(v.build[0]!.tone).toBe(actionRow('refine', refine).tone);
    expect(v.build[1]!.label).toBe('REPAIR');
    expect(v.build[1]!.status).toBe(actionRow('repair', repair).text);
    expect(v.build[1]!.tone).toBe(actionRow('repair', repair).tone);
  });

  it('Given the sketch\'s states (refine TANK FULL, repair ready), Then the rows say TANK FULL and ▸ READY, as the sketch does', () => {
    expect(actionRow('refine', blocked('tank-full')).text).toBe('TANK FULL'); // precondition: the HUD says it
    const v = need('resourcesView')(input({ cargo: SKETCH, refine: blocked('tank-full'), repair: ready }));
    expect(v.build.map((u) => [u.label, u.status, u.tone])).toEqual([
      ['REFINE', 'TANK FULL', 'blocked'],
      ['REPAIR', '▸ READY', 'ready'],
    ]);
  });

  it('Given refine and repair in different states, Then each row reads its own action (no swap)', () => {
    const refine = blocked('nothing-to-refine');
    const repair = timed(4, 0.6);
    expect(actionRow('refine', refine).text).not.toBe(actionRow('repair', repair).text); // precondition
    const v = need('resourcesView')(input({ refine, repair }));
    expect(v.build[0]!.status).toBe(actionRow('refine', refine).text);
    expect(v.build[1]!.status).toBe(actionRow('repair', repair).text);
    expect(v.build[0]!.tone).toBe('blocked');
    expect(v.build[1]!.tone).toBe('running');
  });

  it.each([
    ['refine', 'tank-full'],
    ['refine', 'nothing-to-refine'],
    ['refine', 'no-tank'],
    ['refine', 'busy'],
    ['refine', 'cruise'],
    ['refine', 'jump'],
    ['repair', 'insufficient'],
    ['repair', 'nothing-to-repair'],
    ['repair', 'no-tank'],
    ['repair', 'busy'],
  ] as const)('Given %s blocked by %s, Then the hand row says what the HUD row says', (kind, reason) => {
    const st = blocked(reason);
    const v = need('resourcesView')(input(kind === 'refine' ? { refine: st } : { repair: st }));
    const row = v.build[kind === 'refine' ? 0 : 1]!;
    expect(row.status).toBe(actionRow(kind, st).text);
    expect(row.tone).toBe('blocked');
  });

  it('Given any state (no recipe known), Then the BUILD rows\' labels and costs are RECIPES\' hand rows\', in its order', () => {
    const uses = RECIPES.filter((r) => r.by === 'hand').map((r) => ({ label: r.name, cost: costText(r) }));
    const v = need('resourcesView')(input({ cargo: SKETCH, refine: timed(1, 0.9), repair: blocked('busy') }));
    expect(v.build.map((u) => [u.label, u.cost])).toEqual(uses.map((u) => [u.label, u.cost]));
  });
});

describe('resourcesView — pure', () => {
  it('Given frozen input, When the view is built twice, Then it does not throw, changes nothing, and gives equal views', () => {
    const view = need('resourcesView');
    const s = Object.freeze(input({ cargo: Object.freeze({ ...SKETCH }), selected: 'metal', beam: 'rare', refine: blocked('tank-full'), repair: timed(2, 0.8) }));
    const before = JSON.stringify(s);
    const a = view(s);
    const b = view(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(a).toEqual(b);
  });
});

// =============================================================================
//  resourcesKey — what each key does
// =============================================================================

describe('resourcesKey — ↑↓ select', () => {
  const hold = SKETCH;

  it.each([
    ['ice', 'rare'],
    ['rare', 'metal'],
    ['metal', 'silicate'],
  ] as const)('Given %s selected, When ArrowDown, Then select %s', (from, to) => {
    expect(need('resourcesKey')(key('ArrowDown'), { selected: from, cargo: hold })).toEqual({ event: { kind: 'select', resource: to }, preventDefault: true });
  });

  it.each([
    ['silicate', 'metal'],
    ['metal', 'rare'],
    ['rare', 'ice'],
  ] as const)('Given %s selected, When ArrowUp, Then select %s', (from, to) => {
    expect(need('resourcesKey')(key('ArrowUp'), { selected: from, cargo: hold })).toEqual({ event: { kind: 'select', resource: to }, preventDefault: true });
  });

  it('Given silicate selected (the last), When ArrowDown, Then it stays on silicate: no event, kept from the browser', () => {
    expect(need('resourcesKey')(key('ArrowDown'), { selected: 'silicate', cargo: hold })).toEqual(NONE);
  });

  it('Given ice selected (the first), When ArrowUp, Then it stays on ice: no event, kept from the browser', () => {
    expect(need('resourcesKey')(key('ArrowUp'), { selected: 'ice', cargo: hold })).toEqual(NONE);
  });

  it('Given a held arrow (repeat) or Shift with an arrow, Then the selection still moves', () => {
    const k = need('resourcesKey');
    expect(k(key('ArrowDown', { repeat: true }), { selected: 'ice', cargo: hold })).toEqual({ event: { kind: 'select', resource: 'rare' }, preventDefault: true });
    expect(k(key('ArrowUp', { shift: true }), { selected: 'silicate', cargo: hold })).toEqual({ event: { kind: 'select', resource: 'metal' }, preventDefault: true });
  });

  it('Given a selection outside the four (a corrupt value), Then it counts as ice: ArrowDown selects rare, ArrowUp selects ice', () => {
    const k = need('resourcesKey');
    expect(k(key('ArrowDown'), { selected: GOLD, cargo: hold })).toEqual({ event: { kind: 'select', resource: 'rare' }, preventDefault: true });
    expect(k(key('ArrowUp'), { selected: GOLD, cargo: hold })).toEqual({ event: { kind: 'select', resource: 'ice' }, preventDefault: true });
  });
});

describe('resourcesKey — Enter: the beam takes this', () => {
  it.each(SCREEN_ORDER)('Given %s selected and an empty hold, When Enter, Then beam %s (the choice does not depend on the hold)', (r) => {
    expect(need('resourcesKey')(key('Enter'), { selected: r, cargo: cargo() })).toEqual({ event: { kind: 'beam', resource: r }, preventDefault: true });
  });

  it('Given a held Enter (repeat), Then no event — a held key never acts — but it is kept from the browser', () => {
    expect(need('resourcesKey')(key('Enter', { repeat: true }), { selected: 'rare', cargo: SKETCH })).toEqual(NONE);
  });

  it('Given a selection outside the four, When Enter, Then beam ice', () => {
    expect(need('resourcesKey')(key('Enter'), { selected: GOLD, cargo: SKETCH })).toEqual({ event: { kind: 'beam', resource: 'ice' }, preventDefault: true });
  });
});

describe('resourcesKey — O jettisons', () => {
  const O = letter('O');

  it.each(SCREEN_ORDER)('Given 5 000 kg %s selected, When O, Then jettison JETTISON_STEP_KG (250) of it', (r) => {
    expect(JETTISON_STEP_KG).toBe(250); // precondition
    expect(need('resourcesKey')(key(O), { selected: r, cargo: cargo({ [r]: 5000 }) })).toEqual({
      event: { kind: 'jettison', resource: r, kg: JETTISON_STEP_KG },
      preventDefault: true,
    });
  });

  it('Given less than the step held (100 kg metal), When O, Then the event still carries the step: the cargo rule throws out min(kg, held)', () => {
    expect(100).toBeLessThan(JETTISON_STEP_KG); // precondition
    expect(need('resourcesKey')(key(O), { selected: 'metal', cargo: cargo({ metal: 100 }) })).toEqual({
      event: { kind: 'jettison', resource: 'metal', kg: JETTISON_STEP_KG },
      preventDefault: true,
    });
  });

  it.each([
    [5000, 5000],
    [100, 100],
    [1234.5, 1234.5],
  ])('Given %d kg ice selected, When Shift+O, Then jettison exactly what is held (%d kg)', (held, kg) => {
    expect(need('resourcesKey')(key(O, { shift: true }), { selected: 'ice', cargo: cargo({ ice: held }) })).toEqual({
      event: { kind: 'jettison', resource: 'ice', kg },
      preventDefault: true,
    });
  });

  it('Given 0 kg of the selected resource and plenty of the others, When O or Shift+O, Then no event (the selected one is judged, not the hold)', () => {
    const hold = cargo({ ice: 3000, metal: 2000, silicate: 1000 });
    expect(hold.rare).toBe(0); // precondition
    const k = need('resourcesKey');
    expect(k(key(O), { selected: 'rare', cargo: hold })).toEqual(NONE);
    expect(k(key(O, { shift: true }), { selected: 'rare', cargo: hold })).toEqual(NONE);
  });

  it('Given dust below what the line shows (0.3 kg silicate, shown as 0 KG), When O or Shift+O, Then no event', () => {
    expect(formatKg(0.3)).toBe('0'); // precondition: the line says 0 KG
    const k = need('resourcesKey');
    const hold = cargo({ silicate: 0.3 });
    expect(k(key(O), { selected: 'silicate', cargo: hold })).toEqual(NONE);
    expect(k(key(O, { shift: true }), { selected: 'silicate', cargo: hold })).toEqual(NONE);
  });

  it('Given just enough to show (0.6 kg silicate, shown as 1 KG), When O / Shift+O, Then the step / exactly 0.6 kg', () => {
    expect(formatKg(0.6)).toBe('1'); // precondition: the line says 1 KG
    const k = need('resourcesKey');
    const hold = cargo({ silicate: 0.6 });
    expect(k(key(O), { selected: 'silicate', cargo: hold })).toEqual({ event: { kind: 'jettison', resource: 'silicate', kg: JETTISON_STEP_KG }, preventDefault: true });
    expect(k(key(O, { shift: true }), { selected: 'silicate', cargo: hold })).toEqual({ event: { kind: 'jettison', resource: 'silicate', kg: 0.6 }, preventDefault: true });
  });

  it.each([
    ['NaN', Number.NaN],
    ['negative', -50],
  ])('Given a %s amount of the selected resource, When O or Shift+O, Then no event', (_label, held) => {
    const k = need('resourcesKey');
    const hold = cargo({ ice: held });
    expect(k(key(O), { selected: 'ice', cargo: hold })).toEqual(NONE);
    expect(k(key(O, { shift: true }), { selected: 'ice', cargo: hold })).toEqual(NONE);
  });

  it('Given a held O or Shift+O (repeat), Then never a jettison — but kept from the browser', () => {
    const k = need('resourcesKey');
    const hold = cargo({ ice: 5000 });
    expect(k(key(O, { repeat: true }), { selected: 'ice', cargo: hold })).toEqual(NONE);
    expect(k(key(O, { repeat: true, shift: true }), { selected: 'ice', cargo: hold })).toEqual(NONE);
  });
});

describe('resourcesKey — I and Esc close', () => {
  const I = letter('I');

  it.each([
    ['I', key(I)],
    ['Escape', key('Escape')],
    ['Shift+I', key(I, { shift: true })],
  ])('Given %s, Then close', (_label, k) => {
    expect(need('resourcesKey')(k, { selected: 'metal', cargo: SKETCH })).toEqual({ event: { kind: 'close' }, preventDefault: true });
  });

  it('Given a held I or Escape (repeat), Then never close — but kept from the browser', () => {
    const k = need('resourcesKey');
    expect(k(key(I, { repeat: true }), { selected: 'ice', cargo: SKETCH })).toEqual(NONE);
    expect(k(key('Escape', { repeat: true }), { selected: 'ice', cargo: SKETCH })).toEqual(NONE);
  });
});

describe('resourcesKey — nothing else reaches the flight (Review Focus 5)', () => {
  it('Given the list of other keys, Then it is broad and holds none of the screen\'s own keys (precondition)', () => {
    expect(OTHER_KEYS).toHaveLength(24 + 10 + 6);
    for (const own of [letter('I'), letter('O'), 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape']) expect(OTHER_KEYS).not.toContain(own);
    expect(OTHER_KEYS).toContain(letter('J')); // the jump key
    expect(OTHER_KEYS).toContain(letter('W')); // thrust
  });

  it.each(OTHER_KEYS)('Given %s — plain, with Shift, or held — Then no event, but kept from the browser', (code) => {
    const k = need('resourcesKey');
    const s = { selected: 'ice' as Resource, cargo: SKETCH };
    expect(k(key(code), s)).toEqual(NONE);
    expect(k(key(code, { shift: true }), s)).toEqual(NONE);
    expect(k(key(code, { repeat: true }), s)).toEqual(NONE);
  });
});

describe('resourcesKey — the browser keeps its own shortcuts', () => {
  it.each([
    ['Ctrl+O', key(letter('O'), { ctrl: true })],
    ['Meta+O', key(letter('O'), { meta: true })],
    ['Ctrl+Shift+O', key(letter('O'), { ctrl: true, shift: true })],
    ['Meta+I', key(letter('I'), { meta: true })],
    ['Ctrl+R', key(letter('R'), { ctrl: true })],
    ['Meta+R', key(letter('R'), { meta: true })],
    ['Meta+W', key(letter('W'), { meta: true })],
    ['Ctrl+Enter', key('Enter', { ctrl: true })],
    ['Alt+ArrowDown', key('ArrowDown', { alt: true })],
    ['Alt+Escape', key('Escape', { alt: true })],
  ])('Given the browser chord %s, Then no event and the browser keeps its default (no jettison, no close, no move)', (_label, k) => {
    expect(need('resourcesKey')(k, { selected: 'ice', cargo: cargo({ ice: 5000 }) })).toEqual(BROWSER);
  });

  it.each(BROWSER_F_KEYS)('Given %s (a browser function key), Then no event and the browser keeps its default', (code) => {
    expect(need('resourcesKey')(key(code), { selected: 'ice', cargo: SKETCH })).toEqual(BROWSER);
  });
});

describe('resourcesKey — the selection is always one of the four, and the input is not touched', () => {
  const SELECTIONS: readonly Resource[] = [...SCREEN_ORDER, GOLD, '' as unknown as Resource, 'ICE' as unknown as Resource];
  const CODES: readonly KeyIn[] = [key('ArrowUp'), key('ArrowDown'), key('Enter'), key(letter('O')), key(letter('O'), { shift: true })];

  it('Given every selection (valid or corrupt) and every key that names a resource, Then any resource in the event is one of the four', () => {
    const k = need('resourcesKey');
    const full = cargo({ ice: 2000, rare: 2000, metal: 2000, silicate: 2000 });
    let named = 0;
    for (const selected of SELECTIONS) {
      for (const c of CODES) {
        const out = k(c, { selected, cargo: full });
        if (out.event && 'resource' in out.event) {
          named++;
          expect(SCREEN_ORDER, `${String(selected)} / ${c.code}`).toContain(out.event.resource);
        }
      }
    }
    expect(named).toBeGreaterThan(0); // precondition: the loop judged something
  });

  it('Given frozen input, When a key is read, Then nothing in it is changed', () => {
    const k = need('resourcesKey');
    const s = Object.freeze({ selected: 'metal' as Resource, cargo: Object.freeze({ ...SKETCH }) });
    const before = JSON.stringify(s);
    for (const c of CODES) k(Object.freeze(c), s);
    expect(JSON.stringify(s)).toBe(before);
  });
});

// =============================================================================
// v4 sub-plan 6 — open choice 3 (phase A, for the owner's approval; Task 3
// review m-5): Enter on the numpad (`NumpadEnter`) does exactly what Enter
// does on the screen — the beam takes the selected line, the default is
// prevented, a held key does nothing, and the Ctrl / Meta / Alt chords stay
// the browser's. No approved test pins NumpadEnter today (it is in no key list
// above), so nothing above changes.
// =============================================================================

describe('open choice 3 — NumpadEnter sets the beam too', () => {
  const NUMPAD_ENTER = 'NumpadEnter';

  it.each(SCREEN_ORDER)('Given %s selected, When NumpadEnter, Then the beam takes that line, default prevented', (r) => {
    expect(need('resourcesKey')(key(NUMPAD_ENTER), { selected: r, cargo: cargo() })).toEqual({ event: { kind: 'beam', resource: r }, preventDefault: true });
  });

  it('Given a held NumpadEnter (repeat), Then no event, but kept from the browser (as a held Enter)', () => {
    expect(need('resourcesKey')(key(NUMPAD_ENTER, { repeat: true }), { selected: 'rare', cargo: SKETCH })).toEqual(NONE);
  });

  it('Given a selection outside the four, When NumpadEnter, Then beam ice', () => {
    expect(need('resourcesKey')(key(NUMPAD_ENTER), { selected: GOLD, cargo: SKETCH })).toEqual({ event: { kind: 'beam', resource: 'ice' }, preventDefault: true });
  });

  it.each([
    ['Ctrl', { ctrl: true }],
    ['Meta', { meta: true }],
    ['Alt', { alt: true }],
    ['Ctrl+Shift', { ctrl: true, shift: true }],
  ] as const)('Given %s+NumpadEnter, Then no event and the browser keeps its default, as with Enter', (_label, mods) => {
    expect(need('resourcesKey')(key(NUMPAD_ENTER, mods), { selected: 'metal', cargo: SKETCH })).toEqual(BROWSER);
  });

  it('Given every selection (valid or corrupt) and every modifier combination, plain or held, Then NumpadEnter gives exactly what Enter gives', () => {
    const k = need('resourcesKey');
    const selections: readonly Resource[] = [...SCREEN_ORDER, GOLD];
    const flags = [false, true];
    let n = 0;
    for (const selected of selections) {
      for (const shift of flags) for (const repeat of flags) for (const ctrl of flags) for (const meta of flags) for (const alt of flags) {
        const mods = { shift, repeat, ctrl, meta, alt };
        const s = { selected, cargo: SKETCH };
        expect(k(key(NUMPAD_ENTER, mods), s), `${String(selected)} ${JSON.stringify(mods)}`).toEqual(k(key('Enter', mods), s));
        n++;
      }
    }
    expect(n).toBe(5 * 32); // precondition: the loop judged every combination
  });
});

// =============================================================================
// v5 sub-plan 1, Task 7 (phase A) — the screen's rules: PARTS, the BUILD
// column and the printer lines (DESIGN-1 §5.6; Review Focus 13).
//
// Assumed surface, beside today's (all new fields optional, so every key and
// view test above runs unchanged without them):
//
//   ResourcesViewInput / ResourcesKeyState += {
//     parts?: Record<PartId, number>; column?: 'hold' | 'build' (default 'hold');
//     part?: PartId | null; recipe?: RecipeId; known?: readonly PrintId[];
//   }
//   ResourcesViewInput += { refusal?: (id: PrintId) => BuildRefusal | null; printers?: readonly PrinterView[] }
//   ResourcesView = {
//     header; hold;                                   // header counts the parts' weight too
//     parts: { part; text: 'FRAME 1'; selected }[];   // count > 0 only, PART_IDS order
//     build: { id; label; cost; status; tone; selected }[]; // REFINE, REPAIR, then the known printer rows
//     printers: string[];                             // 'PRINTER 1  FRAME  62 %' / 'PRINTER 2  IDLE'
//     column; footer;
//   }
//   ResourcesEvent += column | select-part | select-recipe | build | jettison-part
//
// Rules chosen here where the brief is silent (assumptions for the owner):
//  A1. `known` omitted counts as nothing known: BUILD is REFINE and REPAIR only.
//  A2. `known` is read as a whitelist of PRINT_IDS: the rows follow RECIPES'
//      order, once each, whatever order or repeats `known` has; a hand id or a
//      value outside PRINT_IDS in it shows no extra row and never throws.
//  A3. A `column` that is neither 'hold' nor 'build' counts as 'hold'; `recipe`
//      omitted counts as REFINE (as a recipe that is not shown does).
//  A4. Exactly one row is selected in all (the brief: at most one) — the
//      fallbacks (silicate, REFINE) always leave the cursor on a shown row.
//  A5. An arrow from a part or recipe that is not shown sends the event to the
//      row it lands on even when that row is the fallback itself (as today's
//      corrupt selection becomes one of the four on either arrow): the stale
//      value is replaced, never kept.
//  A6. A held ↑/↓ moves as today (in PARTS and BUILD too); a held ←/→ does
//      nothing (the brief).
//  A7. A part count that is NaN, negative or Infinity is not shown and not
//      weighed in the header.
// =============================================================================

type Column = 'hold' | 'build';
type Parts = Readonly<Record<PartId, number>>;

interface V5ViewInput extends ViewInput {
  parts?: Parts;
  column?: Column;
  part?: PartId | null;
  recipe?: RecipeId;
  known?: readonly PrintId[];
  refusal?: (id: PrintId) => BuildRefusal | null;
  printers?: readonly PrinterView[];
}
interface PartLine {
  part: PartId;
  text: string;
  selected: boolean;
}
interface BuildLine {
  id: RecipeId;
  label: string;
  cost: string;
  status: string;
  tone: Tone;
  selected: boolean;
}
interface V5View {
  header: string;
  hold: readonly HoldLine[];
  parts: readonly PartLine[];
  build: readonly BuildLine[];
  printers: readonly string[];
  column: Column;
  footer: string;
}
type V5Event =
  | Event
  | { kind: 'column'; column: Column }
  | { kind: 'select-part'; part: PartId }
  | { kind: 'select-recipe'; recipe: RecipeId }
  | { kind: 'build'; recipe: PrintId }
  | { kind: 'jettison-part'; part: PartId; count: number };
interface V5KeyState {
  selected: Resource;
  cargo: Cargo4;
  parts?: Parts;
  column?: Column;
  part?: PartId | null;
  recipe?: RecipeId;
  known?: readonly PrintId[];
}
interface V5KeyOut {
  event: V5Event | null;
  preventDefault: boolean;
}

const NEW_FOOTER = '↑↓ SELECT   ←→ COLUMN   ENTER BEAM / BUILD   O JETTISON   SHIFT+O ALL   I CLOSE';

/** The view without a shape check: for the header, which exists today. */
function viewAny(s: V5ViewInput): V5View {
  return need('resourcesView')(s) as unknown as V5View;
}

/** The view, with the new fields checked first so a failure names what is missing. */
function view5(s: V5ViewInput): V5View {
  const v = viewAny(s) as Partial<V5View>;
  for (const f of ['parts', 'build', 'printers'] as const) {
    if (!Array.isArray(v[f])) throw new Error(`resourcesView does not return ${f} yet (Task 7)`);
  }
  if (v.column === undefined) throw new Error('resourcesView does not return column yet (Task 7)');
  return v as V5View;
}

function key5(k: KeyIn, s: V5KeyState): V5KeyOut {
  return need('resourcesKey')(k, s) as unknown as V5KeyOut;
}

// printRows.ts (Task 7) — the one source of a printer's words.
interface PrintRowsMod {
  printStatusText?: (v: PrinterView) => string;
}
let printRowsMod: PrintRowsMod = {};
beforeAll(async () => {
  const path = './printRows';
  printRowsMod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as PrintRowsMod;
});
function printStatusText(v: PrinterView): string {
  if (printRowsMod.printStatusText === undefined) throw new Error('src/ui/printRows.ts does not export printStatusText yet');
  return printRowsMod.printStatusText(v);
}

const parts = (o: Partial<Record<PartId, number>> = {}): Parts => ({ frame: 0, circuit: 0, coil: 0, core: 0, drone: 0, ...o });
const input5 = (o: Partial<V5ViewInput> = {}): V5ViewInput => ({ ...input(), ...o });
const printer = (o: Partial<PrinterView> = {}): PrinterView => ({ slot: 0, recipe: null, progress: 0, waiting: false, ...o });
const allowAll = (): BuildRefusal | null => null;

/** The sketch in DESIGN-1 §5.6. */
const SKETCH_V5 = {
  cargo: cargo({ ice: 1000, rare: 0, metal: 1800, silicate: 400 }),
  parts: parts({ frame: 1 }),
};
const SKETCH_REFUSALS: Readonly<Record<PrintId, BuildRefusal | null>> = {
  frame: { reason: 'printer-busy' },
  circuit: { reason: 'need', item: 'rare' },
  coil: { reason: 'need', item: 'rare' },
  core: { reason: 'need', item: 'circuit' },
  drone: { reason: 'need', item: 'frame' },
  'cargo-bay': { reason: 'need', item: 'frame' },
  'tank-section': { reason: 'need', item: 'frame' },
  'beam-emitter': { reason: 'need', item: 'coil' },
  printer: { reason: 'need', item: 'frame' },
  'jump-drive': { reason: 'need', item: 'frame' },
};

function selectedRows(v: V5View): string[] {
  return [
    ...v.hold.filter((l) => l.selected).map((l) => `hold:${l.resource}`),
    ...v.parts.filter((l) => l.selected).map((l) => `part:${l.part}`),
    ...v.build.filter((l) => l.selected).map((l) => `build:${l.id}`),
  ];
}

const O = letter('O');
const I = letter('I');
const ev = (event: V5Event): V5KeyOut => ({ event, preventDefault: true });

describe('v5 Task 7 — the sketch (DESIGN-1 §5.6)', () => {
  it('Given the sketch\'s state, Then the header is HOLD 3 600 / 8 000 KG, PARTS has FRAME 1, BUILD has the twelve RECIPES rows with label and price, the printer line is PRINTER 1  FRAME  62 %, and the footer is word for word', () => {
    expect(partWeightKg('frame')).toBe(400); // precondition: 3 200 raw + one FRAME
    expect(RECIPES).toHaveLength(12); // precondition
    expect(actionRow('repair', blocked('nothing-to-repair')).text).toBe('TANK UNDAMAGED'); // precondition: the sketch's REPAIR
    const v = view5(
      input5({
        ...SKETCH_V5,
        known: PRINT_IDS,
        refusal: (id) => SKETCH_REFUSALS[id],
        printers: [printer({ recipe: 'frame', progress: 0.629 })],
        refine: ready,
        repair: blocked('nothing-to-repair'),
      }),
    );
    expect(v.header).toBe('HOLD 3 600 / 8 000 KG');
    expect(v.parts.map((p) => [p.part, p.text])).toEqual([['frame', 'FRAME 1']]);
    expect(v.build.map((b) => b.id)).toEqual(RECIPES.map((r) => r.id));
    expect(v.build.map((b) => [b.label, b.cost])).toEqual(RECIPES.map((r) => [r.name, costText(r)]));
    expect(v.build.map((b) => [b.label, b.status])).toEqual([
      ['REFINE', '▸ READY'],
      ['REPAIR', 'TANK UNDAMAGED'],
      ['FRAME', 'PRINTER BUSY'],
      ['CIRCUIT', 'NEED RARE'],
      ['COIL', 'NEED RARE'],
      ['CORE', 'NEED CIRCUIT'],
      ['MINING DRONE', 'NEED FRAME'],
      ['CARGO BAY', 'NEED FRAME'],
      ['TANK SECTION', 'NEED FRAME'],
      ['BEAM EMITTER', 'NEED COIL'],
      ['PRINTER', 'NEED FRAME'],
      ['JUMP DRIVE', 'NEED FRAME'],
    ]);
    expect(v.printers).toEqual(['PRINTER 1  FRAME  62 %']);
    expect(v.column).toBe('hold');
    expect(v.footer).toBe(NEW_FOOTER);
  });
});

describe('v5 Task 7 — the HOLD header weighs the parts too (review note: today it sums the raw snapshot only)', () => {
  it('Given 3 200 kg raw and one FRAME (400 kg), Then the header is HOLD 3 600 / 8 000 KG', () => {
    expect(partWeightKg('frame')).toBe(400); // precondition
    expect(viewAny(input5({ cargo: SKETCH_V5.cargo, parts: parts({ frame: 1 }) })).header).toBe('HOLD 3 600 / 8 000 KG');
  });

  it('Given no raw and two CIRCUIT and one COIL, Then the header is their weight, read from partWeightKg (HOLD 980 / 8 000 KG)', () => {
    expect(2 * partWeightKg('circuit') + partWeightKg('coil')).toBe(980); // precondition
    expect(viewAny(input5({ parts: parts({ circuit: 2, coil: 1 }) })).header).toBe('HOLD 980 / 8 000 KG');
  });

  it.each([
    ['NaN', Number.NaN],
    ['negative', -2],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('Given a FRAME count that is %s, Then the header does not weigh it (A7)', (_label, n) => {
    expect(viewAny(input5({ cargo: cargo({ metal: 1000 }), parts: parts({ frame: n, coil: 1 }) })).header).toBe(
      `HOLD ${formatKg(1000 + partWeightKg('coil'))} / 8 000 KG`,
    );
  });
});

describe('v5 Task 7 — PARTS', () => {
  it('Given parts in the hold, Then PARTS lists only counts above 0, in PART_IDS order, as NAME COUNT', () => {
    expect(PART_IDS).toEqual(['frame', 'circuit', 'coil', 'core', 'drone']); // precondition
    const v = view5(input5({ parts: parts({ core: 4, coil: 2, frame: 1, circuit: 3 }) }));
    expect(v.parts.map((p) => [p.part, p.text])).toEqual([
      ['frame', 'FRAME 1'],
      ['circuit', 'CIRCUIT 3'],
      ['coil', 'COIL 2'],
      ['core', 'CORE 4'],
    ]);
    const w = view5(input5({ parts: parts({ coil: 2 }) }));
    expect(w.parts.map((p) => p.text)).toEqual(['COIL 2']);
  });

  it('Given no parts (omitted, or all 0), Then PARTS is empty', () => {
    expect(view5(input5()).parts).toEqual([]);
    expect(view5(input5({ parts: parts() })).parts).toEqual([]);
  });

  it.each([
    ['NaN', Number.NaN],
    ['negative', -1],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('Given a FRAME count that is %s, Then no FRAME line is shown (A7)', (_label, n) => {
    expect(view5(input5({ parts: parts({ frame: n }) })).parts).toEqual([]);
  });
});

describe('v5 Task 7 — BUILD rows', () => {
  it.each<BuildRefusal>([
    { reason: 'unknown' },
    { reason: 'cap' },
    { reason: 'need', item: 'metal' },
    { reason: 'need', item: 'frame' },
    { reason: 'hold-full' },
    { reason: 'printer-busy' },
  ])('Given the refusal $reason for every printer row, Then each printer row says refusalText of it, tone blocked', (r) => {
    const v = view5(input5({ known: PRINT_IDS, refusal: () => r }));
    const rows = v.build.filter((b) => (PRINT_IDS as readonly string[]).includes(b.id));
    expect(rows).toHaveLength(PRINT_IDS.length);
    for (const b of rows) {
      expect(b.status, b.id).toBe(refusalText(r));
      expect(b.tone, b.id).toBe('blocked');
    }
  });

  it('Given refusal null, Then a printer row says ▸ READY (READY_TEXT), tone ready', () => {
    expect(READY_TEXT).toBe('▸ READY'); // precondition
    const v = view5(input5({ known: ['frame'], refusal: allowAll }));
    const frame = v.build.find((b) => b.id === 'frame')!;
    expect([frame.status, frame.tone]).toEqual([READY_TEXT, 'ready']);
  });

  it('Given a refusal that differs per recipe, Then each printer row reads refusal(its own id) — no swap', () => {
    const byId = (id: PrintId): BuildRefusal | null => (PRINT_IDS.indexOf(id) % 2 === 0 ? null : { reason: 'need', item: 'metal' });
    const v = view5(input5({ known: PRINT_IDS, refusal: byId }));
    for (const id of PRINT_IDS) {
      const row = v.build.find((b) => b.id === id)!;
      const r = byId(id);
      expect(row.status, id).toBe(r === null ? READY_TEXT : refusalText(r));
      expect(row.tone, id).toBe(r === null ? 'ready' : 'blocked');
    }
  });

  it.each([
    { tone: 'ready' as Tone, refine: ready, repair: ready },
    { tone: 'blocked' as Tone, refine: blocked('tank-full'), repair: blocked('insufficient') },
    { tone: 'running' as Tone, refine: timed(5.2, 0.35), repair: timed(9.01, 0.1) },
  ])('Given refine and repair $tone and every printer row refused, Then REFINE and REPAIR still say what actionRow says (text and tone)', ({ refine, repair, tone }) => {
    expect(actionRow('refine', refine).tone).toBe(tone); // precondition
    const v = view5(input5({ refine, repair, known: PRINT_IDS, refusal: () => ({ reason: 'printer-busy' }) }));
    expect(v.build.slice(0, 2).map((b) => [b.id, b.label, b.status, b.tone])).toEqual([
      ['refine', 'REFINE', actionRow('refine', refine).text, actionRow('refine', refine).tone],
      ['repair', 'REPAIR', actionRow('repair', repair).text, actionRow('repair', repair).tone],
    ]);
  });

  it('Given only FRAME and JUMP DRIVE known, Then BUILD is REFINE, REPAIR, FRAME, JUMP DRIVE: an unknown recipe is not shown', () => {
    const v = view5(input5({ known: ['jump-drive', 'frame'], refusal: allowAll }));
    expect(v.build.map((b) => b.id)).toEqual(['refine', 'repair', 'frame', 'jump-drive']);
  });

  it('Given known empty, or omitted (A1), Then BUILD is REFINE and REPAIR only', () => {
    expect(view5(input5({ known: [], refusal: allowAll })).build.map((b) => b.id)).toEqual(['refine', 'repair']);
    expect(view5(input5()).build.map((b) => b.id)).toEqual(['refine', 'repair']);
  });

  it('Given known with repeats, a hand id and values outside PRINT_IDS (A2), Then the rows follow RECIPES\' order once each, and nothing throws', () => {
    const known = ['coil', 'frame', 'frame', 'refine', 'warp', '__proto__', 'coil'] as unknown as readonly PrintId[];
    const v = view5(input5({ known, refusal: allowAll }));
    expect(v.build.map((b) => b.id)).toEqual(['refine', 'repair', 'frame', 'coil']);
  });

  it('Given column build and a recipe that is not known (COIL with only FRAME known), Then it cannot be marked: REFINE is the one selected row', () => {
    const v = view5(input5({ column: 'build', recipe: 'coil', known: ['frame'], refusal: allowAll }));
    expect(v.build.some((b) => b.id === 'coil')).toBe(false);
    expect(selectedRows(v)).toEqual(['build:refine']);
  });
});

describe('v5 Task 7 — printer lines', () => {
  it('Given printer 1 at FRAME 0.629 and printer 2 idle, Then PRINTER 1  FRAME  62 % and PRINTER 2  IDLE', () => {
    const v = view5(input5({ printers: [printer({ recipe: 'frame', progress: 0.629 }), printer({ slot: 1 })] }));
    expect(v.printers).toEqual(['PRINTER 1  FRAME  62 %', 'PRINTER 2  IDLE']);
  });

  it('Given printer 1 waiting with a finished COIL, Then PRINTER 1  COIL  HOLD FULL — from PrinterView.waiting, not from a log line', () => {
    const v = view5(input5({ printers: [printer({ recipe: 'coil', progress: 1, waiting: true })] }));
    expect(v.printers).toEqual(['PRINTER 1  COIL  HOLD FULL']);
    const w = view5(input5({ printers: [printer({ recipe: 'coil', progress: 1, waiting: false })] }));
    expect(w.printers[0]).not.toContain('HOLD FULL');
  });

  it('Given printStatusText for 0.629, Then it is FRAME  62 %', () => {
    expect(printStatusText(printer({ recipe: 'frame', progress: 0.629 }))).toBe('FRAME  62 %');
  });

  it('Given any printer, Then its line is PRINTER n plus printStatusText (one source), or IDLE when that is empty', () => {
    const slots = [
      printer({ slot: 0, recipe: 'circuit', progress: 0.25 }),
      printer({ slot: 1, recipe: 'frame', progress: 1, waiting: true }),
      printer({ slot: 2 }),
    ];
    const v = view5(input5({ printers: slots }));
    expect(v.printers).toEqual(slots.map((s) => `PRINTER ${s.slot + 1}  ${printStatusText(s) || 'IDLE'}`));
  });

  it('Given no printers (omitted or empty), Then no printer lines', () => {
    expect(view5(input5()).printers).toEqual([]);
    expect(view5(input5({ printers: [] })).printers).toEqual([]);
  });
});

describe('v5 Task 7 — column and the one selected row', () => {
  it('Given column omitted, build, or a corrupt value (A3), Then the view\'s column is hold, build, hold', () => {
    expect(view5(input5()).column).toBe('hold');
    expect(view5(input5({ column: 'build' })).column).toBe('build');
    expect(view5(input5({ column: 'gold' as unknown as Column })).column).toBe('hold');
  });

  it.each<[string, string, Partial<V5ViewInput>]>([
    ['hold, metal', 'hold:metal', { column: 'hold', selected: 'metal', part: null, parts: parts({ frame: 1 }) }],
    ['hold, CIRCUIT shown', 'part:circuit', { column: 'hold', selected: 'metal', part: 'circuit', parts: parts({ circuit: 2 }) }],
    ['hold, FRAME with 0 FRAME (Review Focus 13)', 'hold:silicate', { column: 'hold', selected: 'ice', part: 'frame', parts: parts({ coil: 1 }) }],
    ['build, CARGO BAY known', 'build:cargo-bay', { column: 'build', recipe: 'cargo-bay', known: PRINT_IDS }],
    ['build, COIL not known', 'build:refine', { column: 'build', recipe: 'coil', known: ['frame'] }],
    ['build, recipe omitted (A3)', 'build:refine', { column: 'build', known: PRINT_IDS }],
    ['build, a part marked in HOLD', 'build:repair', { column: 'build', recipe: 'repair', selected: 'metal', part: 'frame', parts: parts({ frame: 2 }), known: PRINT_IDS }],
  ])('Given %s, Then exactly one row in all is selected (A4): %s', (_label, want, o) => {
    const v = view5(input5({ refusal: allowAll, ...o }));
    expect(selectedRows(v)).toEqual([want]);
  });
});

describe('v5 Task 7 — keys: ←→ column', () => {
  const s = (o: Partial<V5KeyState> = {}): V5KeyState => ({ selected: 'ice', cargo: SKETCH, ...o });

  it('Given HOLD (default or named), When ArrowRight (plain or with Shift), Then column build', () => {
    expect(key5(key('ArrowRight'), s())).toEqual(ev({ kind: 'column', column: 'build' }));
    expect(key5(key('ArrowRight'), s({ column: 'hold' }))).toEqual(ev({ kind: 'column', column: 'build' }));
    expect(key5(key('ArrowRight', { shift: true }), s({ column: 'hold' }))).toEqual(ev({ kind: 'column', column: 'build' }));
  });

  it('Given BUILD, When ArrowLeft, Then column hold', () => {
    expect(key5(key('ArrowLeft'), s({ column: 'build' }))).toEqual(ev({ kind: 'column', column: 'hold' }));
  });

  it('Given a corrupt column (A3), When ArrowRight, Then column build (it counted as hold)', () => {
    expect(key5(key('ArrowRight'), s({ column: 'gold' as unknown as Column }))).toEqual(ev({ kind: 'column', column: 'build' }));
  });

  // Lock tests: these pass today and must keep passing.
  it('Given BUILD, When ArrowRight, Then nothing (it stands there) — kept from the browser', () => {
    expect(key5(key('ArrowRight'), s({ column: 'build' }))).toEqual(NONE);
  });

  it('Given HOLD, When ArrowLeft, Then nothing (it stands there) — kept from the browser', () => {
    expect(key5(key('ArrowLeft'), s({ column: 'hold' }))).toEqual(NONE);
  });

  it('Given a held ArrowRight from HOLD or a held ArrowLeft from BUILD, Then nothing — kept from the browser', () => {
    expect(key5(key('ArrowRight', { repeat: true }), s({ column: 'hold' }))).toEqual(NONE);
    expect(key5(key('ArrowLeft', { repeat: true }), s({ column: 'build' }))).toEqual(NONE);
  });

  it('Given Alt+ArrowRight or Ctrl+ArrowLeft, Then the browser\'s: no event, default kept', () => {
    expect(key5(key('ArrowRight', { alt: true }), s())).toEqual(BROWSER);
    expect(key5(key('ArrowLeft', { ctrl: true }), s({ column: 'build' }))).toEqual(BROWSER);
  });
});

describe('v5 Task 7 — keys: ↑↓ in HOLD runs on into the shown parts', () => {
  const withParts = (o: Partial<V5KeyState> = {}): V5KeyState => ({ selected: 'silicate', cargo: SKETCH, parts: parts({ frame: 1, coil: 2 }), part: null, ...o });

  it('Given FRAME and COIL in the hold, When ArrowDown from silicate, Then select-part frame; from FRAME, coil (CIRCUIT, not held, is skipped); from COIL, nothing', () => {
    expect(key5(key('ArrowDown'), withParts())).toEqual(ev({ kind: 'select-part', part: 'frame' }));
    expect(key5(key('ArrowDown'), withParts({ part: 'frame' }))).toEqual(ev({ kind: 'select-part', part: 'coil' }));
    expect(key5(key('ArrowDown'), withParts({ part: 'coil' }))).toEqual(NONE);
  });

  it('Given FRAME and COIL in the hold, When ArrowUp from COIL, Then select-part frame; from FRAME, select silicate', () => {
    expect(key5(key('ArrowUp'), withParts({ part: 'coil' }))).toEqual(ev({ kind: 'select-part', part: 'frame' }));
    expect(key5(key('ArrowUp'), withParts({ part: 'frame', selected: 'ice' }))).toEqual(ev({ kind: 'select', resource: 'silicate' }));
  });

  it('Given a held ArrowDown from silicate with FRAME in the hold (A6), Then it moves on: select-part frame', () => {
    expect(key5(key('ArrowDown', { repeat: true }), withParts())).toEqual(ev({ kind: 'select-part', part: 'frame' }));
  });

  // Lock test: passes today.
  it('Given no parts, When ArrowDown from silicate, Then it stays on silicate', () => {
    expect(key5(key('ArrowDown'), { selected: 'silicate', cargo: SKETCH, parts: parts(), part: null })).toEqual(NONE);
    expect(key5(key('ArrowDown'), { selected: 'silicate', cargo: SKETCH })).toEqual(NONE);
  });

  it('Given FRAME marked with 0 FRAME held (it counts as silicate, A5), When ArrowDown, Then select silicate (the stale mark is replaced); When ArrowUp, Then select metal', () => {
    const st = { selected: 'ice' as Resource, cargo: SKETCH, parts: parts({ coil: 0 }), part: 'frame' as PartId };
    expect(key5(key('ArrowDown'), st)).toEqual(ev({ kind: 'select', resource: 'silicate' }));
    expect(key5(key('ArrowUp'), st)).toEqual(ev({ kind: 'select', resource: 'metal' }));
  });
});

describe('v5 Task 7 — keys: ↑↓ in BUILD runs over the shown rows', () => {
  const b = (o: Partial<V5KeyState> = {}): V5KeyState => ({ selected: 'ice', cargo: SKETCH, column: 'build', recipe: 'refine', known: PRINT_IDS, ...o });

  it('Given every recipe known, When ArrowDown again and again from REFINE, Then each next row in RECIPES\' order down to JUMP DRIVE, and no further', () => {
    const seen: RecipeId[] = [];
    let at: RecipeId = 'refine';
    for (let i = 0; i < 20; i++) {
      const out = key5(key('ArrowDown'), b({ recipe: at }));
      if (out.event === null) break;
      expect(out.event.kind).toBe('select-recipe');
      at = (out.event as { recipe: RecipeId }).recipe;
      seen.push(at);
    }
    expect(seen).toEqual(RECIPES.slice(1).map((r) => r.id));
    expect(key5(key('ArrowDown'), b({ recipe: 'jump-drive' }))).toEqual(NONE);
  });

  it('Given BUILD, When ArrowUp from REFINE, Then nothing; from FRAME, REPAIR', () => {
    expect(key5(key('ArrowUp'), b())).toEqual(NONE);
    expect(key5(key('ArrowUp'), b({ recipe: 'frame' }))).toEqual(ev({ kind: 'select-recipe', recipe: 'repair' }));
  });

  it('Given only FRAME and JUMP DRIVE known, When ArrowDown from REPAIR and from FRAME, Then FRAME, then JUMP DRIVE (the unknown are skipped)', () => {
    const st = (recipe: RecipeId) => b({ recipe, known: ['frame', 'jump-drive'] });
    expect(key5(key('ArrowDown'), st('repair'))).toEqual(ev({ kind: 'select-recipe', recipe: 'frame' }));
    expect(key5(key('ArrowDown'), st('frame'))).toEqual(ev({ kind: 'select-recipe', recipe: 'jump-drive' }));
    expect(key5(key('ArrowDown'), st('jump-drive'))).toEqual(NONE);
  });

  it('Given known omitted (A1), When ArrowDown from REFINE, Then REPAIR; from REPAIR, nothing', () => {
    const st = (recipe: RecipeId): V5KeyState => ({ selected: 'ice', cargo: SKETCH, column: 'build', recipe });
    expect(key5(key('ArrowDown'), st('refine'))).toEqual(ev({ kind: 'select-recipe', recipe: 'repair' }));
    expect(key5(key('ArrowDown'), st('repair'))).toEqual(NONE);
  });

  it('Given COIL marked but only FRAME known (it counts as REFINE, A5), When ArrowDown, Then REPAIR; When ArrowUp, Then select-recipe refine (the stale mark is replaced)', () => {
    const st = b({ recipe: 'coil', known: ['frame'] });
    expect(key5(key('ArrowDown'), st)).toEqual(ev({ kind: 'select-recipe', recipe: 'repair' }));
    expect(key5(key('ArrowUp'), st)).toEqual(ev({ kind: 'select-recipe', recipe: 'refine' }));
  });

  it('Given a held ArrowDown in BUILD (A6), Then it moves as a plain one', () => {
    expect(key5(key('ArrowDown', { repeat: true }), b({ recipe: 'repair' }))).toEqual(ev({ kind: 'select-recipe', recipe: 'frame' }));
  });

  it('Given BUILD with FRAME marked in HOLD, When ArrowDown or ArrowUp, Then the event is about BUILD only (never select or select-part)', () => {
    for (const code of ['ArrowDown', 'ArrowUp']) {
      const out = key5(key(code), b({ recipe: 'frame', selected: 'metal', part: 'frame', parts: parts({ frame: 2 }) }));
      expect(out.event?.kind, code).toBe('select-recipe');
    }
  });
});

describe('v5 Task 7 — keys: Enter', () => {
  const b = (recipe: RecipeId, o: Partial<V5KeyState> = {}): V5KeyState => ({ selected: 'ice', cargo: SKETCH, column: 'build', recipe, known: PRINT_IDS, ...o });

  it('Given BUILD on FRAME, When Enter or NumpadEnter, Then build frame', () => {
    expect(key5(key('Enter'), b('frame'))).toEqual(ev({ kind: 'build', recipe: 'frame' }));
    expect(key5(key('NumpadEnter'), b('frame'))).toEqual(ev({ kind: 'build', recipe: 'frame' }));
  });

  it.each(PRINT_IDS)('Given BUILD on the known printer row %s, When Enter, Then build it (also when it would be refused: the printer answers)', (id) => {
    expect(key5(key('Enter'), b(id))).toEqual(ev({ kind: 'build', recipe: id }));
  });

  it.each(['refine', 'repair'] as const)('Given BUILD on %s, When Enter, Then nothing — kept from the browser', (id) => {
    expect(key5(key('Enter'), b(id))).toEqual(NONE);
    expect(key5(key('NumpadEnter'), b(id))).toEqual(NONE);
  });

  it('Given BUILD on FRAME, When Enter is held, Then nothing', () => {
    expect(key5(key('Enter', { repeat: true }), b('frame'))).toEqual(NONE);
  });

  it('Given BUILD on a recipe that is not known (COIL, only FRAME known), When Enter, Then nothing (Review Focus 13)', () => {
    expect(key5(key('Enter'), b('coil', { known: ['frame'] }))).toEqual(NONE);
  });

  it('Given HOLD on the FRAME part row, When Enter, Then nothing — kept from the browser', () => {
    expect(key5(key('Enter'), { selected: 'metal', cargo: SKETCH, parts: parts({ frame: 1 }), part: 'frame', column: 'hold' })).toEqual(NONE);
  });

  it('Given HOLD on metal with the new fields given, When Enter, Then beam metal, as today', () => {
    expect(key5(key('Enter'), { selected: 'metal', cargo: SKETCH, parts: parts({ frame: 1 }), part: null, column: 'hold', recipe: 'frame', known: PRINT_IDS })).toEqual(
      ev({ kind: 'beam', resource: 'metal' }),
    );
  });

  it('Review Focus 13: Given FRAME marked with 0 FRAME held, When Enter, Then the beam is set to silicate', () => {
    expect(key5(key('Enter'), { selected: 'ice', cargo: SKETCH, parts: parts(), part: 'frame' })).toEqual(ev({ kind: 'beam', resource: 'silicate' }));
  });
});

describe('v5 Task 7 — keys: O jettisons a part', () => {
  const p = (o: Partial<V5KeyState> = {}): V5KeyState => ({ selected: 'ice', cargo: cargo({ ice: 5000, silicate: 500 }), parts: parts({ frame: 3 }), part: 'frame', column: 'hold', ...o });

  it('Given HOLD on FRAME (3 held), When O, Then jettison-part frame 1', () => {
    expect(key5(key(O), p())).toEqual(ev({ kind: 'jettison-part', part: 'frame', count: 1 }));
  });

  it('Given HOLD on FRAME (3 held), When Shift+O, Then jettison-part frame 3 (the whole count)', () => {
    expect(key5(key(O, { shift: true }), p())).toEqual(ev({ kind: 'jettison-part', part: 'frame', count: 3 }));
  });

  it('Given HOLD on FRAME, When O is held, Then nothing', () => {
    expect(key5(key(O, { repeat: true }), p())).toEqual(NONE);
    expect(key5(key(O, { repeat: true, shift: true }), p())).toEqual(NONE);
  });

  it('Given BUILD (ice with 5 000 kg marked in HOLD), When O or Shift+O, Then nothing', () => {
    const st = p({ part: null, column: 'build', recipe: 'frame', known: PRINT_IDS });
    expect(key5(key(O), st)).toEqual(NONE);
    expect(key5(key(O, { shift: true }), st)).toEqual(NONE);
  });

  it('Review Focus 13: Given FRAME marked with 0 FRAME held and 500 kg silicate, When O / Shift+O, Then silicate is jettisoned (the step / all 500 kg) — never a part', () => {
    const st = p({ parts: parts() });
    expect(key5(key(O), st)).toEqual(ev({ kind: 'jettison', resource: 'silicate', kg: JETTISON_STEP_KG }));
    expect(key5(key(O, { shift: true }), st)).toEqual(ev({ kind: 'jettison', resource: 'silicate', kg: 500 }));
  });

  it('Given FRAME marked with 0 FRAME held and no silicate, When Shift+O, Then nothing (nothing of silicate)', () => {
    expect(key5(key(O, { shift: true }), p({ parts: parts(), cargo: cargo({ ice: 5000 }) }))).toEqual(NONE);
  });

  it('Given HOLD on ice with the new fields given, When O, Then jettison ice as today', () => {
    expect(key5(key(O), p({ part: null }))).toEqual(ev({ kind: 'jettison', resource: 'ice', kg: JETTISON_STEP_KG }));
  });
});

describe('v5 Task 7 — keys: the rest is unchanged in BUILD', () => {
  const st: V5KeyState = { selected: 'ice', cargo: SKETCH, column: 'build', recipe: 'frame', known: PRINT_IDS };

  // Lock tests: pass today.
  it.each([
    ['I', key(I)],
    ['Escape', key('Escape')],
  ])('Given BUILD, When %s, Then close', (_label, k) => {
    expect(key5(k, st)).toEqual(ev({ kind: 'close' }));
  });

  it('Given BUILD, Then every other key (no arrows) gives no event, kept from the browser', () => {
    for (const code of OTHER_KEYS.filter((c) => !c.startsWith('Arrow'))) expect(key5(key(code), st), code).toEqual(NONE);
  });

  it('Given the new fields at their defaults, Then every key but ArrowRight answers exactly as without them', () => {
    const codes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'Enter', 'NumpadEnter', O, I, 'Escape', letter('J'), 'F5'];
    let n = 0;
    for (const selected of [...SCREEN_ORDER, GOLD]) {
      for (const code of codes) {
        for (const shift of [false, true]) {
          const k = key(code, { shift });
          const plain = { selected, cargo: SKETCH };
          const full: V5KeyState = { ...plain, parts: parts(), part: null, column: 'hold', recipe: 'refine', known: [] };
          expect(key5(k, full), `${String(selected)} ${code} ${shift}`).toEqual(key5(k, plain));
          n++;
        }
      }
    }
    expect(n).toBe(5 * codes.length * 2); // precondition: every combination judged
  });

  it('Given frozen state with the new fields, When every screen key is read, Then nothing in it is changed', () => {
    const s = Object.freeze({
      selected: 'metal' as Resource,
      cargo: Object.freeze({ ...SKETCH }),
      parts: Object.freeze(parts({ frame: 2 })),
      part: 'frame' as PartId,
      column: 'build' as Column,
      recipe: 'coil' as RecipeId,
      known: Object.freeze([...PRINT_IDS]),
    });
    const before = JSON.stringify(s);
    for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', O]) {
      key5(key(code), s);
      key5(key(code, { shift: true }), s);
    }
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('v5 Task 7 — keys: every event names a row that is shown (Review Focus 13, whitelist)', () => {
  it('Given valid and corrupt marks in both columns, Then a part in an event is a held part of PART_IDS, and a recipe is REFINE, REPAIR or a known print id', () => {
    const k = need('resourcesKey');
    const held = parts({ frame: 2 });
    const known: readonly PrintId[] = ['frame', 'jump-drive'];
    const partsMarks = ['frame', 'circuit', 'gold', '__proto__', null] as unknown as readonly (PartId | null)[];
    const recipeMarks = ['refine', 'frame', 'coil', 'warp', 'constructor'] as unknown as readonly RecipeId[];
    const codes = [key('ArrowUp'), key('ArrowDown'), key('ArrowLeft'), key('ArrowRight'), key('Enter'), key(O), key(O, { shift: true })];
    let partEvents = 0;
    let recipeEvents = 0;
    for (const column of ['hold', 'build'] as const) {
      for (const part of partsMarks) {
        for (const recipe of recipeMarks) {
          for (const c of codes) {
            const s: V5KeyState = { selected: 'silicate', cargo: SKETCH, parts: held, part, column, recipe, known };
            const out = k(c, s) as unknown as V5KeyOut;
            const e = out.event as Record<string, unknown> | null;
            const where = `${column} ${String(part)} ${String(recipe)} ${c.code}${c.shift ? '+shift' : ''}`;
            if (e && 'part' in e) {
              partEvents++;
              expect(e.part, where).toBe('frame');
            }
            if (e && 'recipe' in e) {
              recipeEvents++;
              expect(['refine', 'repair', ...known], where).toContain(e.recipe);
              if (e.kind === 'build') expect(known, where).toContain(e.recipe);
            }
          }
        }
      }
    }
    expect(partEvents, 'precondition: some events named a part').toBeGreaterThan(0);
    expect(recipeEvents, 'precondition: some events named a recipe').toBeGreaterThan(0);
  });
});

describe('v5 Task 7 — USES and Use are gone', () => {
  it('Given resourcesState, Then it no longer exports USES (BUILD reads RECIPES)', () => {
    need('resourcesView'); // the module loaded
    expect(mod.USES, 'USES must be removed (Task 7)').toBeUndefined();
  });
});
