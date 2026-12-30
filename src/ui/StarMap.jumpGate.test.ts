/**
 * v5 sub-plan 1, Task 6 (phase A) — the galaxy chart asks the jump gate.
 *
 *  - `jumpCostCell(p, distanceLy, isOrigin, gate?)`: the origin `--`;
 *    otherwise without a drive `NO DRIVE`; otherwise out of range the gate's
 *    `OUT OF RANGE — n LY` (both in the warning tone); otherwise the price as
 *    today. The fourth argument absent: today's cell.
 *  - `StarMap.setJumpGate(fn | null)`, fn: (sel: { id, distanceLy } | null) => JumpGate.
 *  - `confirmJump` without a selection and without a drive logs NO JUMP DRIVE
 *    (warn). With a selection it sends the request as today (MapMode refuses
 *    and says why) and does not close the chart when the gate says no.
 *  - Enter on the chart without a selection and without a drive: exactly one
 *    line NO JUMP DRIVE, the chart stays open (Review Focus 11).
 *  - `fuelKey` carries the gate's answer: the key changes when the drive is
 *    built, so the cached info row / confirm panel are rewritten.
 *
 * Rule chosen here (assumption for the owner):
 *   S1. A hull without a tank and without a drive reads NO DRIVE (the brief's
 *       order: origin, then NO DRIVE, then OUT OF RANGE, then the price —
 *       which is `--` for a hull without a tank).
 *   S2. With a selection and the gate saying no, the chart itself logs
 *       nothing: MapMode logs the refusal, so the pilot reads exactly one line.
 *
 * Rig: StarMap's constructor builds DOM, which node has not; the methods under
 * test are called on an object made from StarMap's prototype with only the
 * fields they read (`selectedId`, `originId`, `openTarget`, `searchInput`,
 * `query`, `matchCount`, `count`, `entries`), `findEntry` and `setOpen`
 * replaced by fakes. No DOM is touched. `setJumpGate`, the gate-aware
 * `jumpCostCell` and the jumpGate module are reached through casts and a
 * dynamic import, so typecheck stays clean.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { bus } from '@/core/EventBus';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { StarMap, jumpCostCell } from './StarMap';

type JumpGate = { ok: true; warning?: { text: string; asked: boolean } } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string };
type GateFn = (sel: { id: string; distanceLy: number } | null) => JumpGate;
type Cell = { text: string; warn: boolean };

const cell = jumpCostCell as unknown as (p: Propellant | null, distanceLy: number, isOrigin: boolean, gate?: JumpGate) => Cell;

let gateMod: { outOfRangeText?: (rangeLy: number) => string; NO_JUMP_DRIVE_TEXT?: string; NO_DRIVE_CELL_TEXT?: string } = {};
beforeAll(async () => {
  const path = '../game/jumpGate';
  gateMod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as typeof gateMod;
});

function outOfRangeText(ly: number): string {
  if (!gateMod.outOfRangeText) throw new Error('src/game/jumpGate.ts does not export outOfRangeText yet');
  return gateMod.outOfRangeText(ly);
}

const NO_JUMP_DRIVE = 'NO JUMP DRIVE — PRINT ONE: I';
const NO_DRIVE_GATE: JumpGate = { ok: false, reason: 'no-drive', text: NO_JUMP_DRIVE };
const OUT_12: JumpGate = { ok: false, reason: 'out-of-range', text: 'OUT OF RANGE — 12 LY' };
const OK: JumpGate = { ok: true };

const CAP = PROBE_TANK_CAPACITY_KG;

// -----------------------------------------------------------------------------

describe('jumpCostCell with the gate — the PROPELLANT cell', () => {
  it('Given the origin selected and no drive, When the cell is drawn, Then it reads -- (the origin first)', () => {
    expect(cell(new Propellant(CAP, 1), 0, true, NO_DRIVE_GATE)).toEqual({ text: '--', warn: false });
  });

  it('Given no drive, When the cell for a system 5 ly away is drawn, Then it reads NO DRIVE in the warning tone', () => {
    expect(cell(new Propellant(CAP, 1), 5, false, NO_DRIVE_GATE)).toEqual({ text: 'NO DRIVE', warn: true });
    expect(gateMod.NO_DRIVE_CELL_TEXT).toBe('NO DRIVE');
  });

  it("Given a drive and a system out of range, When the cell is drawn, Then it reads the gate's OUT OF RANGE text in the warning tone", () => {
    expect(cell(new Propellant(CAP, 1), 20, false, OUT_12)).toEqual({ text: outOfRangeText(12), warn: true });
    expect(outOfRangeText(12)).toBe('OUT OF RANGE — 12 LY');
  });

  it("Given a drive and a system in range, When the cell is drawn, Then it is today's price — the same as without a gate", () => {
    for (const fill of [1, 0.05]) {
      const p = new Propellant(CAP, fill);
      expect(cell(p, 5, false, OK)).toEqual(jumpCostCell(p, 5, false));
    }
    expect(cell(new Propellant(CAP, 1), 5, false, OK)).toEqual({ text: 'PROPELLANT 6 %', warn: false });
  });

  it("Given no gate (the fourth argument absent), When the cell is drawn, Then it is today's cell — lock", () => {
    expect(cell(new Propellant(CAP, 0.05), 5, false)).toEqual({ text: 'PROPELLANT 6 %', warn: true });
    expect(cell(null, 5, false)).toEqual({ text: '--', warn: false });
  });

  it('Given a hull without a tank and no drive, When the cell is drawn, Then it reads NO DRIVE (S1)', () => {
    expect(cell(null, 5, false, NO_DRIVE_GATE)).toEqual({ text: 'NO DRIVE', warn: true });
  });

  it('Given a hull without a tank and a drive in range, When the cell is drawn, Then it reads -- as today', () => {
    expect(cell(null, 5, false, OK)).toEqual({ text: '--', warn: false });
  });
});

// -----------------------------------------------------------------------------
// The chart's Enter and confirm, on a prototype-made StarMap.

interface Entry {
  id: string;
  name: string;
  distanceLy: number;
}

interface FakeMap {
  selectedId: string | null;
  originId: string | null;
  openTarget: boolean;
  searchInput: null;
  query: string;
  matchCount: number;
  count: number;
  entries: Entry[];
  findEntry(id: string): Entry | null;
  setOpen: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
}

const proto = StarMap.prototype as unknown as {
  setJumpGate?: (fn: GateFn | null) => void;
  confirmJump(): void;
  onKeyDown(ev: unknown): void;
  setPropellantSource(fn: (() => Propellant | null) | null): void;
  fuelKey(distanceLy: number, sel?: unknown): string;
};

const ENTRIES: Entry[] = [
  { id: 'sys-o', name: 'Origo', distanceLy: 0 },
  { id: 'sys-b', name: 'Vassa', distanceLy: 5 },
  { id: 'sys-far', name: 'Kessa', distanceLy: 40 },
];

function chart(selectedId: string | null): FakeMap {
  const m = Object.create(StarMap.prototype) as FakeMap;
  Object.assign(m, {
    selectedId,
    originId: 'sys-o',
    openTarget: true,
    searchInput: null,
    query: '',
    matchCount: 0,
    count: 0,
    entries: [],
    findEntry: (id: string) => ENTRIES.find((e) => e.id === id) ?? null,
    setOpen: vi.fn(),
    select: vi.fn(),
  });
  return m;
}

function setGate(m: FakeMap, fn: GateFn | null): void {
  if (!proto.setJumpGate) throw new Error('StarMap has no setJumpGate yet');
  proto.setJumpGate.call(m, fn);
}

/** The gate a ship of `range` ly gives (no nearest list: distance only). */
const gateFor =
  (drive: { has: boolean; range: number }): GateFn =>
  (sel) => {
    if (!drive.has) return NO_DRIVE_GATE;
    if (sel && sel.distanceLy > drive.range) return { ok: false, reason: 'out-of-range', text: `OUT OF RANGE — ${drive.range} LY` };
    return OK;
  };

const enter = { code: 'Enter', key: 'Enter', target: null, preventDefault: () => undefined, stopPropagation: () => undefined };

const logs: Array<{ text: string; tone: string }> = [];
const requests: string[] = [];
const offs: Array<() => void> = [];
beforeEach(() => {
  logs.length = 0;
  requests.length = 0;
  offs.push(
    bus.on('log', (e) => logs.push({ text: e.text, tone: e.tone ?? 'normal' })),
    bus.on('nav:jump-requested', (r) => requests.push(r.systemId)),
  );
});
afterEach(() => {
  while (offs.length) offs.pop()!();
});

describe('StarMap.confirmJump with the gate', () => {
  it('Given no selection and no drive, When confirmJump runs, Then NO JUMP DRIVE (warn) is logged once, nothing is requested, the chart stays open', () => {
    const m = chart(null);
    setGate(m, gateFor({ has: false, range: 0 }));
    proto.confirmJump.call(m);
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(requests).toEqual([]);
    expect(m.setOpen).not.toHaveBeenCalled();
  });

  it('Given no selection and a drive, When confirmJump runs, Then nothing happens, as today', () => {
    const m = chart(null);
    setGate(m, gateFor({ has: true, range: 15 }));
    proto.confirmJump.call(m);
    expect(logs).toEqual([]);
    expect(requests).toEqual([]);
    expect(m.setOpen).not.toHaveBeenCalled();
  });

  it('Given a selection and no drive, When confirmJump runs, Then the request is sent as today (MapMode refuses), the chart does NOT close and the chart logs nothing itself (S2)', () => {
    const m = chart('sys-b');
    setGate(m, gateFor({ has: false, range: 0 }));
    proto.confirmJump.call(m);
    expect(requests).toEqual(['sys-b']);
    expect(m.setOpen).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it('Given a selection out of range, When confirmJump runs, Then the request is sent and the chart does NOT close', () => {
    const m = chart('sys-far');
    setGate(m, gateFor({ has: true, range: 15 }));
    proto.confirmJump.call(m);
    expect(requests).toEqual(['sys-far']);
    expect(m.setOpen).not.toHaveBeenCalled();
  });

  it('Given a selection in range, When confirmJump runs, Then the request is sent and the chart closes, as today', () => {
    const m = chart('sys-b');
    setGate(m, gateFor({ has: true, range: 15 }));
    proto.confirmJump.call(m);
    expect(requests).toEqual(['sys-b']);
    expect(m.setOpen).toHaveBeenCalledWith(false);
  });

  it('Given no gate set (null), When confirmJump runs with a selection, Then the request is sent and the chart closes, as today', () => {
    const m = chart('sys-far');
    setGate(m, null);
    proto.confirmJump.call(m);
    expect(requests).toEqual(['sys-far']);
    expect(m.setOpen).toHaveBeenCalledWith(false);
  });

  it('Given the origin selected and a drive, When confirmJump runs, Then the request is sent and the chart stays open, as today (I2)', () => {
    const m = chart('sys-o');
    setGate(m, gateFor({ has: true, range: 15 }));
    proto.confirmJump.call(m);
    expect(requests).toEqual(['sys-o']);
    expect(m.setOpen).not.toHaveBeenCalled();
  });
});

describe('Enter on the chart without a selection (Review Focus 11)', () => {
  it('Given the chart open, no selection and no drive, When Enter is pressed, Then exactly one line NO JUMP DRIVE (warn), nothing requested, the chart stays open', () => {
    const m = chart(null);
    setGate(m, gateFor({ has: false, range: 0 }));
    proto.onKeyDown.call(m, enter);
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(requests).toEqual([]);
    expect(m.setOpen).not.toHaveBeenCalled();
  });

  it('Given the chart open, no selection and a drive, When Enter is pressed, Then nothing happens, as today', () => {
    const m = chart(null);
    setGate(m, gateFor({ has: true, range: 15 }));
    proto.onKeyDown.call(m, enter);
    expect(logs).toEqual([]);
    expect(requests).toEqual([]);
    expect(m.setOpen).not.toHaveBeenCalled();
  });

  it('Given the chart open, a selection and no drive, When Enter is pressed, Then the request goes out once and the chart stays open', () => {
    const m = chart('sys-b');
    setGate(m, gateFor({ has: false, range: 0 }));
    proto.onKeyDown.call(m, enter);
    expect(requests).toEqual(['sys-b']);
    expect(m.setOpen).not.toHaveBeenCalled();
  });
});

describe('fuelKey carries the gate', () => {
  it('Given the same tank and distance, When the drive is built (the gate goes from no-drive to ok), Then the key changes — the cached cell is redrawn', () => {
    const m = chart('sys-b');
    const drive = { has: false, range: 15 };
    proto.setPropellantSource.call(m, () => new Propellant(CAP, 1));
    setGate(m, gateFor(drive));
    const before = proto.fuelKey.call(m, 5, { id: 'sys-b', distanceLy: 5 });
    drive.has = true;
    const after = proto.fuelKey.call(m, 5, { id: 'sys-b', distanceLy: 5 });
    expect(after).not.toBe(before);
  });

  it('Given a drive, When the system goes from out of range to in range (range raised), Then the key changes', () => {
    const m = chart('sys-far');
    const drive = { has: true, range: 15 };
    proto.setPropellantSource.call(m, () => new Propellant(CAP, 1));
    setGate(m, gateFor(drive));
    const before = proto.fuelKey.call(m, 40, { id: 'sys-far', distanceLy: 40 });
    drive.range = 140;
    const after = proto.fuelKey.call(m, 40, { id: 'sys-far', distanceLy: 40 });
    expect(after).not.toBe(before);
  });
});

// Task 6 review, I1: a held Enter is one press. The chart now stays open when
// the gate says no, so the auto-repeats would each log the refusal again.
describe('a held Enter on the chart (Task 6 review, I1; Review Focus 11)', () => {
  const held = { ...enter, repeat: true };

  it('Given the chart open, no selection and no drive, When Enter is pressed and held (14 auto-repeats), Then exactly one line NO JUMP DRIVE', () => {
    const m = chart(null);
    setGate(m, gateFor({ has: false, range: 0 }));
    proto.onKeyDown.call(m, enter);
    for (let i = 0; i < 14; i++) proto.onKeyDown.call(m, held);
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
    expect(requests).toEqual([]);
  });

  it('Given the chart open, a selection and no drive, When Enter is pressed and held, Then the request goes out once (MapMode then logs one refusal)', () => {
    const m = chart('sys-b');
    setGate(m, gateFor({ has: false, range: 0 }));
    proto.onKeyDown.call(m, enter);
    for (let i = 0; i < 14; i++) proto.onKeyDown.call(m, held);
    expect(requests).toEqual(['sys-b']);
  });

  it('Given the chart open, a system out of range selected, When Enter is pressed and held, Then the request goes out once', () => {
    const m = chart('sys-far');
    setGate(m, gateFor({ has: true, range: 15 }));
    proto.onKeyDown.call(m, enter);
    for (let i = 0; i < 14; i++) proto.onKeyDown.call(m, held);
    expect(requests).toEqual(['sys-far']);
  });
});

describe('StarMap.confirmJump — no return fuel (v5 sub-plan 3, K6)', () => {
  /** A chart whose gate asks once, as MapMode's does: the request itself marks it asked. */
  function warned() {
    const m = chart('sys-b');
    const flash = vi.fn();
    Object.assign(m, { flashRefusal: flash });
    let asked = false;
    setGate(m, () => ({ ok: true, warning: { asked, text: asked ? 'NO RETURN FUEL — PRESS AGAIN TO JUMP' : 'NO RETURN FUEL' } }));
    offs.push(bus.on('nav:jump-requested', () => (asked = true)));
    return { m, flash };
  }

  it('Given the warning, When Enter is pressed, Then the chart stays open and flashes; pressed again, it closes', () => {
    const { m, flash } = warned();
    proto.onKeyDown.call(m, enter);
    expect(m.setOpen).not.toHaveBeenCalled();
    expect(flash).toHaveBeenCalledTimes(1);
    proto.onKeyDown.call(m, enter);
    expect(m.setOpen).toHaveBeenCalledWith(false);
    expect(requests).toEqual(['sys-b', 'sys-b']);
  });

  it('Given Enter held down, Then the repeats do not answer the warning', () => {
    const { m } = warned();
    proto.onKeyDown.call(m, enter);
    for (let i = 0; i < 20; i++) proto.onKeyDown.call(m, { ...enter, repeat: true });
    expect(requests).toEqual(['sys-b']);
    expect(m.setOpen).not.toHaveBeenCalled();
  });

  it('Given the warning changes, Then the confirm panel is written again (fuelKey)', () => {
    const { m } = warned();
    const sel = { id: 'sys-b', distanceLy: 5 };
    const before = proto.fuelKey.call(m, 5, sel);
    proto.onKeyDown.call(m, enter);
    expect(proto.fuelKey.call(m, 5, sel)).not.toBe(before);
  });

  it('Given a jump already running (MapMode does not ask), When Enter is pressed, Then the chart closes as before', () => {
    const m = chart('sys-b');
    setGate(m, () => ({ ok: true, warning: { asked: false, text: 'NO RETURN FUEL' } }));
    proto.onKeyDown.call(m, enter);
    expect(m.setOpen).toHaveBeenCalledWith(false);
  });

  it('Given nothing to peel, When Escape is pressed, Then both halves of the chart are told to close', () => {
    const m = chart(null);
    let toggles = 0;
    offs.push(bus.on('ui:toggle-galaxy', () => void toggles++));
    proto.onKeyDown.call(m, { ...enter, code: 'Escape', key: 'Escape' });
    expect(toggles).toBe(1);
  });
});
