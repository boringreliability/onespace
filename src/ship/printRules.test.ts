/**
 * v5 sub-plan 1, Task 4 (phase A) — the printer's rules, pure (DESIGN-1 §5.5).
 *
 * Assumed surface (src/ship/printRules.ts, from the task brief):
 *
 *   type BuildRefusal =
 *     | { reason: 'unknown' } | { reason: 'cap' }
 *     | { reason: 'need'; item: Resource | PartId }
 *     | { reason: 'hold-full' } | { reason: 'printer-busy' };
 *   buildRefusal(s: {
 *     id: PrintId; known: readonly PrintId[]; installed: Installed;
 *     inheritedDrive: boolean; building: readonly PrintId[]; printers: number;
 *     hold: { kg(r: Resource): number; parts(p: PartId): number; readonly freeKg: number };
 *   }): BuildRefusal | null
 *     // in the order: unknown → cap (installed ≥ the cap; an inherited drive is
 *     // the JUMP DRIVE cap reached) → need (the FIRST item of the price, in the
 *     // price's order, the hold lacks) → hold-full (a part without room after
 *     // the payment) → printer-busy (no free slot, or the thing's last allowed
 *     // copy is in a printer now)
 *   refusalText(r: BuildRefusal): string
 *     // cap 'BUILT', need 'NEED <ITEM_NAME>', 'HOLD FULL', 'PRINTER BUSY',
 *     // 'UNKNOWN RECIPE'
 *
 * Every number and text is written out here (spec §5.4: FRAME 400 metal;
 * CIRCUIT 300 silicate + 20 rare; COIL 300 metal + 40 rare; CARGO BAY 3 FRAME,
 * cap 2; TANK SECTION 3 FRAME + 1 CIRCUIT, cap 2; BEAM EMITTER 2 COIL +
 * 1 CIRCUIT, cap 2; PRINTER 4 FRAME + 2 CIRCUIT + 1 COIL, cap 1; JUMP DRIVE
 * 6 FRAME + 4 COIL + 4 CIRCUIT, cap 1), never read from the table.
 *
 * hold-full at start: a part's price weighs exactly what the part weighs, so
 * with today's numbers a real hold always has room after the payment (the
 * plan says so: unreachable with the provisional numbers). The rule is still
 * there for the day the numbers change, and it is pinned with a hold that
 * reports less room than the payment frees. A part already in a printer does
 * NOT reserve room: a finished part that does not fit waits in its printer.
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs.
 */

import { beforeAll, describe, expect, it } from 'vitest';

type Resource = 'ice' | 'metal' | 'silicate' | 'rare';
type PartId = 'frame' | 'circuit' | 'coil' | 'core';
type ThingId = 'cargo-bay' | 'tank-section' | 'beam-emitter' | 'printer' | 'jump-drive';
type PrintId = PartId | ThingId;
type Installed = Readonly<Record<ThingId, number>>;

type BuildRefusal =
  | { reason: 'unknown' }
  | { reason: 'cap' }
  | { reason: 'need'; item: Resource | PartId }
  | { reason: 'hold-full' }
  | { reason: 'printer-busy' };

interface Hold {
  kg(r: Resource): number;
  parts(p: PartId): number;
  readonly freeKg: number;
}

interface RefusalInput {
  id: PrintId;
  known: readonly PrintId[];
  installed: Installed;
  inheritedDrive: boolean;
  building: readonly PrintId[];
  printers: number;
  hold: Hold;
}

interface PrintRulesModule {
  buildRefusal?: (s: RefusalInput) => BuildRefusal | null;
  refusalText?: (r: BuildRefusal) => string;
}

let mod: PrintRulesModule = {};

beforeAll(async () => {
  const path = './printRules';
  mod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as PrintRulesModule;
});

function need<K extends keyof PrintRulesModule>(name: K): NonNullable<PrintRulesModule[K]> {
  const v = mod[name];
  if (v === undefined) throw new Error(`src/ship/printRules.ts does not export ${String(name)} yet`);
  return v as NonNullable<PrintRulesModule[K]>;
}

const ALL: readonly PrintId[] = Object.freeze([
  'frame',
  'circuit',
  'coil',
  'core',
  'cargo-bay',
  'tank-section',
  'beam-emitter',
  'printer',
  'jump-drive',
]);

const NONE: Installed = Object.freeze({ 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 });

/** A hold as plain data: the amounts and the free kg are given, never derived. */
function hold(raw: Partial<Record<Resource, number>> = {}, parts: Partial<Record<PartId, number>> = {}, freeKg = 6_000): Hold {
  const r = Object.freeze({ ...raw });
  const p = Object.freeze({ ...parts });
  return Object.freeze({
    kg: (x: Resource) => r[x] ?? 0,
    parts: (x: PartId) => p[x] ?? 0,
    freeKg,
  });
}

function input(id: PrintId, over: Partial<Omit<RefusalInput, 'id'>> = {}): RefusalInput {
  return {
    id,
    known: ALL,
    installed: NONE,
    inheritedDrive: false,
    building: [],
    printers: 1,
    hold: hold(),
    ...over,
  };
}

const refusal = (s: RefusalInput): BuildRefusal | null => need('buildRefusal')(s);
const installed = (over: Partial<Record<ThingId, number>>): Installed => Object.freeze({ ...NONE, ...over });

/** Each recipe's whole price, as a hold that has it and plenty of room. */
const PRICE: Readonly<Record<PrintId, Hold>> = {
  frame: hold({ metal: 400 }),
  circuit: hold({ silicate: 300, rare: 20 }),
  coil: hold({ metal: 300, rare: 40 }),
  core: hold({}, { circuit: 4 }),
  'cargo-bay': hold({}, { frame: 3 }),
  'tank-section': hold({}, { frame: 3, circuit: 1 }),
  'beam-emitter': hold({}, { coil: 2, circuit: 1 }),
  printer: hold({}, { frame: 4, circuit: 2, coil: 1 }),
  'jump-drive': hold({}, { frame: 6, coil: 4, core: 1 }),
};

describe('buildRefusal: nothing in the way', () => {
  for (const id of ALL) {
    it(`Given ${id} known, nothing installed, a free printer and the whole price in a roomy hold, When asked, Then null (it may start)`, () => {
      expect(refusal(input(id, { hold: PRICE[id] }))).toBeNull();
    });
  }

  it('Given FRAME with exactly 400 kg metal and a hold with 0 kg free (400 metal + 7 600 ice), When asked, Then null: the payment frees the 400 kg the part needs', () => {
    expect(refusal(input('frame', { hold: hold({ metal: 400, ice: 7_600 }, {}, 0) }))).toBeNull();
  });

  it('Given CARGO BAY with its 3 FRAME and a hold with 0 kg free, When asked, Then null: a thing is installed, not stowed', () => {
    expect(refusal(input('cargo-bay', { hold: hold({ ice: 6_800 }, { frame: 3 }, 0) }))).toBeNull();
  });

  it('Given two printers and one CARGO BAY building (cap 2, none installed), When another CARGO BAY is asked with its price, Then null: the second copy is still allowed', () => {
    expect(refusal(input('cargo-bay', { printers: 2, building: ['cargo-bay'], hold: PRICE['cargo-bay'] }))).toBeNull();
  });

  it('Given more than enough (FRAME with 10 000 kg metal in a bigger hold), When asked, Then null', () => {
    expect(refusal(input('frame', { hold: hold({ metal: 10_000 }, {}, 2_000) }))).toBeNull();
  });
});

describe('buildRefusal: one test per reason', () => {
  it("Given a recipe the ship does not know (known lacks 'coil'), When coil is asked with its price, Then { reason: 'unknown' }", () => {
    const known = ALL.filter((x) => x !== 'coil');
    expect(refusal(input('coil', { known, hold: PRICE.coil }))).toEqual({ reason: 'unknown' });
  });

  it("Given an empty known list, When frame is asked with its price, Then { reason: 'unknown' }", () => {
    expect(refusal(input('frame', { known: [], hold: PRICE.frame }))).toEqual({ reason: 'unknown' });
  });

  it("Given 2 CARGO BAY installed (the cap), When CARGO BAY is asked with its price, Then { reason: 'cap' }", () => {
    expect(refusal(input('cargo-bay', { installed: installed({ 'cargo-bay': 2 }), hold: PRICE['cargo-bay'] }))).toEqual({ reason: 'cap' });
  });

  it("Given 1 PRINTER installed (cap 1), When PRINTER is asked with its price and two free slots, Then { reason: 'cap' }", () => {
    expect(refusal(input('printer', { printers: 2, installed: installed({ printer: 1 }), hold: PRICE.printer }))).toEqual({ reason: 'cap' });
  });

  it("Given 1 JUMP DRIVE installed (cap 1), When JUMP DRIVE is asked with its price, Then { reason: 'cap' }", () => {
    expect(refusal(input('jump-drive', { installed: installed({ 'jump-drive': 1 }), hold: PRICE['jump-drive'] }))).toEqual({ reason: 'cap' });
  });

  it("Given an inherited drive and no JUMP DRIVE installed, When JUMP DRIVE is asked with its price and a free printer, Then { reason: 'cap' } (it counts as the cap reached)", () => {
    expect(refusal(input('jump-drive', { inheritedDrive: true, hold: PRICE['jump-drive'] }))).toEqual({ reason: 'cap' });
  });

  it('Given an inherited drive, When CARGO BAY is asked with its price, Then null: the inherited drive caps only the JUMP DRIVE', () => {
    expect(refusal(input('cargo-bay', { inheritedDrive: true, hold: PRICE['cargo-bay'] }))).toBeNull();
  });

  it('Given 99 of every thing installed, When FRAME is asked with its price, Then null: a part has no cap', () => {
    const lots = installed({ 'cargo-bay': 99, 'tank-section': 99, 'beam-emitter': 99, printer: 99, 'jump-drive': 99 });
    expect(refusal(input('frame', { installed: lots, inheritedDrive: true, hold: PRICE.frame }))).toBeNull();
  });

  it("Given 399 kg metal, When FRAME is asked, Then { reason: 'need', item: 'metal' }", () => {
    expect(refusal(input('frame', { hold: hold({ metal: 399 }) }))).toEqual({ reason: 'need', item: 'metal' });
  });

  it("Given an empty hold, When FRAME is asked, Then { reason: 'need', item: 'metal' }", () => {
    expect(refusal(input('frame', { hold: hold() }))).toEqual({ reason: 'need', item: 'metal' });
  });

  it("Given 400 kg metal and one printer building a FRAME, When FRAME is asked, Then { reason: 'printer-busy' } (no free slot)", () => {
    expect(refusal(input('frame', { building: ['frame'], hold: hold({ metal: 400 }) }))).toEqual({ reason: 'printer-busy' });
  });

  it("Given two printers, both building, When FRAME is asked with its price, Then { reason: 'printer-busy' }", () => {
    expect(refusal(input('frame', { printers: 2, building: ['circuit', 'coil'], hold: PRICE.frame }))).toEqual({ reason: 'printer-busy' });
  });

  it("Given two printers, one building JUMP DRIVE (none installed), When another JUMP DRIVE is asked with its whole price, Then { reason: 'printer-busy' } (its last allowed copy is in a printer)", () => {
    expect(refusal(input('jump-drive', { printers: 2, building: ['jump-drive'], hold: PRICE['jump-drive'] }))).toEqual({ reason: 'printer-busy' });
  });

  it("Given two printers, 1 CARGO BAY installed and one building (cap 2), When another CARGO BAY is asked with its price, Then { reason: 'printer-busy' } (its last allowed copy is in a printer)", () => {
    expect(
      refusal(input('cargo-bay', { printers: 2, installed: installed({ 'cargo-bay': 1 }), building: ['cargo-bay'], hold: PRICE['cargo-bay'] })),
    ).toEqual({ reason: 'printer-busy' });
  });
});

describe('buildRefusal: need names the FIRST missing item, in the price\'s order', () => {
  it("Given 300 kg silicate and no rare, When CIRCUIT is asked, Then { reason: 'need', item: 'rare' }", () => {
    expect(refusal(input('circuit', { hold: hold({ silicate: 300 }) }))).toEqual({ reason: 'need', item: 'rare' });
  });

  it("Given neither silicate nor rare, When CIRCUIT is asked, Then { reason: 'need', item: 'silicate' } (silicate comes first in its price)", () => {
    expect(refusal(input('circuit', { hold: hold({ rare: 0 }) }))).toEqual({ reason: 'need', item: 'silicate' });
  });

  it("Given 40 kg rare and no metal, When COIL is asked, Then { reason: 'need', item: 'metal' }", () => {
    expect(refusal(input('coil', { hold: hold({ rare: 40 }) }))).toEqual({ reason: 'need', item: 'metal' });
  });

  it("Given 300 kg metal and 39 kg rare, When COIL is asked, Then { reason: 'need', item: 'rare' }", () => {
    expect(refusal(input('coil', { hold: hold({ metal: 300, rare: 39 }) }))).toEqual({ reason: 'need', item: 'rare' });
  });

  it("Given 2 FRAME, When CARGO BAY is asked, Then { reason: 'need', item: 'frame' }", () => {
    expect(refusal(input('cargo-bay', { hold: hold({}, { frame: 2 }) }))).toEqual({ reason: 'need', item: 'frame' });
  });

  it("Given 1 200 kg metal but no FRAME, When CARGO BAY is asked, Then { reason: 'need', item: 'frame' } (raw metal is not a part)", () => {
    expect(refusal(input('cargo-bay', { hold: hold({ metal: 1_200 }) }))).toEqual({ reason: 'need', item: 'frame' });
  });

  it("Given 3 FRAME and no CIRCUIT, When TANK SECTION is asked, Then { reason: 'need', item: 'circuit' }", () => {
    expect(refusal(input('tank-section', { hold: hold({}, { frame: 3 }) }))).toEqual({ reason: 'need', item: 'circuit' });
  });

  it("Given nothing, When TANK SECTION is asked, Then { reason: 'need', item: 'frame' } (frame comes first)", () => {
    expect(refusal(input('tank-section', { hold: hold() }))).toEqual({ reason: 'need', item: 'frame' });
  });

  it("Given 1 COIL and 1 CIRCUIT, When BEAM EMITTER is asked, Then { reason: 'need', item: 'coil' }", () => {
    expect(refusal(input('beam-emitter', { hold: hold({}, { coil: 1, circuit: 1 }) }))).toEqual({ reason: 'need', item: 'coil' });
  });

  it("Given 4 FRAME, 1 CIRCUIT and no COIL, When PRINTER is asked, Then { reason: 'need', item: 'circuit' } (circuit comes before coil in its price)", () => {
    expect(refusal(input('printer', { hold: hold({}, { frame: 4, circuit: 1 }) }))).toEqual({ reason: 'need', item: 'circuit' });
  });

  it("Given 6 FRAME, no COIL and no CORE, When JUMP DRIVE is asked, Then { reason: 'need', item: 'coil' } (coil comes before core in its price)", () => {
    expect(refusal(input('jump-drive', { hold: hold({}, { frame: 6 }) }))).toEqual({ reason: 'need', item: 'coil' });
  });

  it("Given 6 FRAME, 4 COIL, 4 CIRCUIT and no CORE, When JUMP DRIVE is asked, Then { reason: 'need', item: 'core' } (its circuits do not pay for it)", () => {
    expect(refusal(input('jump-drive', { hold: hold({}, { frame: 6, coil: 4, circuit: 4 }) }))).toEqual({ reason: 'need', item: 'core' });
  });
});

describe('buildRefusal: the order, one test per neighbouring pair', () => {
  it("Given an unknown recipe whose cap is also reached (CARGO BAY not known, 2 installed), When asked, Then { reason: 'unknown' } (unknown before cap)", () => {
    const known = ALL.filter((x) => x !== 'cargo-bay');
    expect(refusal(input('cargo-bay', { known, installed: installed({ 'cargo-bay': 2 }), hold: PRICE['cargo-bay'] }))).toEqual({ reason: 'unknown' });
  });

  it("Given the cap reached and nothing to pay with (2 CARGO BAY installed, no FRAME, no metal), When CARGO BAY is asked, Then { reason: 'cap' } (cap before need)", () => {
    expect(refusal(input('cargo-bay', { installed: installed({ 'cargo-bay': 2 }), hold: hold() }))).toEqual({ reason: 'cap' });
  });

  it("Given an inherited drive and an empty hold, When JUMP DRIVE is asked, Then { reason: 'cap' } (cap before need)", () => {
    expect(refusal(input('jump-drive', { inheritedDrive: true, hold: hold() }))).toEqual({ reason: 'cap' });
  });

  it("Given no metal and the only printer busy, When FRAME is asked, Then { reason: 'need', item: 'metal' } (need before printer-busy)", () => {
    expect(refusal(input('frame', { building: ['coil'], hold: hold() }))).toEqual({ reason: 'need', item: 'metal' });
  });

  it("Given two printers, one building JUMP DRIVE, and only 5 FRAME, When JUMP DRIVE is asked, Then { reason: 'need', item: 'frame' } (need before printer-busy)", () => {
    expect(refusal(input('jump-drive', { printers: 2, building: ['jump-drive'], hold: hold({}, { frame: 5, coil: 4, core: 1 }) }))).toEqual({
      reason: 'need',
      item: 'frame',
    });
  });

  it("Given the cap reached and the only printer busy, When CARGO BAY is asked with its price, Then { reason: 'cap' } (cap before printer-busy)", () => {
    expect(
      refusal(input('cargo-bay', { installed: installed({ 'cargo-bay': 2 }), building: ['frame'], hold: PRICE['cargo-bay'] })),
    ).toEqual({ reason: 'cap' });
  });

  it("Given an unknown recipe, no price and a busy printer, When asked, Then { reason: 'unknown' } (unknown before everything)", () => {
    expect(refusal(input('frame', { known: [], building: ['frame'], hold: hold({}, {}, 0) }))).toEqual({ reason: 'unknown' });
  });

  it("Given 399 kg metal, a hold with 0 kg free and a FRAME already in the second printer, When FRAME is asked, Then { reason: 'need', item: 'metal' } (need before hold-full)", () => {
    expect(refusal(input('frame', { printers: 2, building: ['frame'], hold: hold({ metal: 399, ice: 7_201 }, {}, 0) }))).toEqual({
      reason: 'need',
      item: 'metal',
    });
  });
});

describe('buildRefusal: hold-full — the part has no room after the payment', () => {
  it("Given 400 kg metal and a hold that reports 100 kg less room than it holds (−100 kg free), When FRAME is asked, Then { reason: 'hold-full' }: the payment frees 400 kg, 300 are left, the FRAME weighs 400", () => {
    expect(refusal(input('frame', { hold: hold({ metal: 400 }, {}, -100) }))).toEqual({ reason: 'hold-full' });
  });

  it("Given the same hold and the one printer busy, When FRAME is asked, Then { reason: 'hold-full' } (hold-full before printer-busy)", () => {
    expect(refusal(input('frame', { building: ['coil'], hold: hold({ metal: 400 }, {}, -100) }))).toEqual({ reason: 'hold-full' });
  });

  it("Given the same hold but only 399 kg metal, When FRAME is asked, Then { reason: 'need', item: 'metal' } (need before hold-full)", () => {
    expect(refusal(input('frame', { hold: hold({ metal: 399 }, {}, -100) }))).toEqual({ reason: 'need', item: 'metal' });
  });

  it('Given the same hold and 3 FRAME, When CARGO BAY is asked, Then null: a thing is installed, not stowed', () => {
    expect(refusal(input('cargo-bay', { hold: hold({}, { frame: 3 }, -100) }))).toBeNull();
  });

  it('Given two printers, a FRAME building in one, 400 kg metal and 0 kg free, When FRAME is asked, Then null: the part in the printer reserves no room (it waits if it does not fit)', () => {
    expect(refusal(input('frame', { printers: 2, building: ['frame'], hold: hold({ metal: 400, ice: 7_200 }, {}, 0) }))).toBeNull();
  });
});

describe('buildRefusal: an id that cannot be printed', () => {
  for (const id of ['refine', 'repair', 'gold', '', '__proto__', 'constructor']) {
    it(`Given every recipe known, When ${JSON.stringify(id)} is asked, Then { reason: 'unknown' } and nothing is thrown`, () => {
      expect(refusal(input(id as PrintId))).toEqual({ reason: 'unknown' });
    });
  }
});

describe('buildRefusal is pure', () => {
  it('Given one frozen input, When asked twice, Then the same answer both times and the input is unchanged', () => {
    const known = Object.freeze([...ALL]);
    const building = Object.freeze(['frame'] as PrintId[]);
    const s = Object.freeze(input('cargo-bay', { known, building, printers: 2, hold: hold({ metal: 50 }, { frame: 2 }, 1_234) }));
    const before = JSON.stringify({ ...s, hold: { metal: s.hold.kg('metal'), frame: s.hold.parts('frame'), free: s.hold.freeKg } });
    const a = refusal(s);
    const b = refusal(s);
    expect(a).toEqual({ reason: 'need', item: 'frame' });
    expect(b).toEqual(a);
    const after = JSON.stringify({ ...s, hold: { metal: s.hold.kg('metal'), frame: s.hold.parts('frame'), free: s.hold.freeKg } });
    expect(after).toBe(before);
    expect(known).toEqual(ALL);
    expect(building).toEqual(['frame']);
  });

  it('Given a refused answer, When the caller writes to it, Then a second call still answers the same (no shared object leaks state)', () => {
    const s = input('frame', { hold: hold() });
    const a = refusal(s) as { reason: string; item?: string } | null;
    expect(a).toEqual({ reason: 'need', item: 'metal' });
    if (a && !Object.isFrozen(a)) {
      a.reason = 'cap';
      a.item = 'ice';
    }
    expect(refusal(s)).toEqual({ reason: 'need', item: 'metal' });
  });
});

describe('refusalText: the words on the screen and in the log', () => {
  it("Given { reason: 'cap' }, Then 'BUILT'", () => {
    expect(need('refusalText')({ reason: 'cap' })).toBe('BUILT');
  });

  const items: Array<[Resource | PartId, string]> = [
    ['metal', 'NEED METAL'],
    ['frame', 'NEED FRAME'],
    ['silicate', 'NEED SILICATE'],
    ['rare', 'NEED RARE'],
    ['ice', 'NEED ICE'],
    ['circuit', 'NEED CIRCUIT'],
    ['coil', 'NEED COIL'],
    ['core', 'NEED CORE'],
  ];
  for (const [item, text] of items) {
    it(`Given { reason: 'need', item: '${item}' }, Then '${text}'`, () => {
      expect(need('refusalText')({ reason: 'need', item })).toBe(text);
    });
  }

  it("Given { reason: 'hold-full' }, Then 'HOLD FULL'", () => {
    expect(need('refusalText')({ reason: 'hold-full' })).toBe('HOLD FULL');
  });

  it("Given { reason: 'printer-busy' }, Then 'PRINTER BUSY'", () => {
    expect(need('refusalText')({ reason: 'printer-busy' })).toBe('PRINTER BUSY');
  });

  it("Given { reason: 'unknown' }, Then 'UNKNOWN RECIPE'", () => {
    expect(need('refusalText')({ reason: 'unknown' })).toBe('UNKNOWN RECIPE');
  });

  it("Given buildRefusal's answer for 399 kg metal, When it is put into words, Then 'NEED METAL' (the two agree)", () => {
    const r = refusal(input('frame', { hold: hold({ metal: 399 }) }));
    expect(r).not.toBeNull();
    expect(need('refusalText')(r!)).toBe('NEED METAL');
  });
});
