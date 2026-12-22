/**
 * v5 sub-plan 1, Task 6 (phase A) — `J` without a jump drive (Review Focus 11).
 *
 *  - `JumpKeyInput` gains `readonly hasJumpDrive?: boolean`. Absent: a hull
 *    with no ship state jumps as in v3 (like `tank: null` in `paidJump`).
 *  - `JumpKeyResult` gains `{ kind: 'refused'; text: string }`.
 *  - `hasJumpDrive === false` answers `refused` with NO_JUMP_DRIVE_TEXT before
 *    anything else: no selection, the origin selected, a valid selection, and
 *    a drive phase that is not idle (`warpIdle: false`) all refuse.
 *  - `Pilot.attachJump(chart, drive, ship?)`: `refused` is logged with tone
 *    `warn`, exactly one line, and no `nav:jump-requested` is sent.
 *
 * The new field, result and third argument are reached through local types
 * (casts), so typecheck stays clean; `NO_JUMP_DRIVE_TEXT` through a dynamic
 * import of `./jumpGate`.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import { Universe } from './Universe';
import { JUMP_NO_SELECTION_HINT, resolveJumpKey, type JumpSelection } from './jumpKey';
import { Pilot, type JumpChart, type JumpDrive } from './Pilot';

// -----------------------------------------------------------------------------

interface JumpKeyInput6 {
  readonly selection: JumpSelection | null;
  readonly originId: string | null;
  readonly warpIdle: boolean;
  readonly hasJumpDrive?: boolean;
}

type JumpKeyResult6 =
  | { readonly kind: 'jump'; readonly systemId: string; readonly name: string; readonly distanceLy: number }
  | { readonly kind: 'hint'; readonly text: string }
  | { readonly kind: 'refused'; readonly text: string }
  | { readonly kind: 'none' };

const resolve = resolveJumpKey as unknown as (i: JumpKeyInput6) => JumpKeyResult6;

let gateMod: { NO_JUMP_DRIVE_TEXT?: string } = {};
beforeAll(async () => {
  const path = './jumpGate';
  gateMod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as typeof gateMod;
});

/** The verbatim text; also checked against the module's constant where that exists. */
const NO_JUMP_DRIVE = 'NO JUMP DRIVE — PRINT ONE: I';

function needNoDriveText(): string {
  if (gateMod.NO_JUMP_DRIVE_TEXT === undefined) throw new Error('src/game/jumpGate.ts does not export NO_JUMP_DRIVE_TEXT yet');
  return gateMod.NO_JUMP_DRIVE_TEXT;
}

const origin = 'sys-origin';
const target: JumpSelection = { id: 'sys-b', name: 'Kessa', distanceLy: 12.5 };
const here: JumpSelection = { id: origin, name: 'Here', distanceLy: 0 };

/** The four states of Review Focus 11, plus the plain valid one. */
const STATES: ReadonlyArray<{ name: string; selection: JumpSelection | null; warpIdle: boolean }> = [
  { name: 'nothing selected', selection: null, warpIdle: true },
  { name: 'the origin selected', selection: here, warpIdle: true },
  { name: 'a valid system selected', selection: target, warpIdle: true },
  { name: 'the drive not idle (key held through a running sequence)', selection: target, warpIdle: false },
  { name: 'nothing selected and the drive not idle', selection: null, warpIdle: false },
];

describe('resolveJumpKey — hasJumpDrive: false refuses before anything else', () => {
  for (const s of STATES) {
    it(`Given no jump drive and ${s.name}, When J is pressed, Then the answer is refused with NO JUMP DRIVE`, () => {
      const r = resolve({ selection: s.selection, originId: origin, warpIdle: s.warpIdle, hasJumpDrive: false });
      expect(r).toEqual({ kind: 'refused', text: NO_JUMP_DRIVE });
      expect(needNoDriveText()).toBe(NO_JUMP_DRIVE);
    });
  }
});

describe('resolveJumpKey — with a drive, or without the field, every answer is as today', () => {
  const today = (s: (typeof STATES)[number]): JumpKeyResult6 => {
    if (!s.warpIdle) return { kind: 'none' };
    if (!s.selection || s.selection.id === origin) return { kind: 'hint', text: JUMP_NO_SELECTION_HINT };
    return { kind: 'jump', systemId: s.selection.id, name: s.selection.name, distanceLy: s.selection.distanceLy };
  };

  for (const s of STATES) {
    it(`Given hasJumpDrive absent and ${s.name}, When J is pressed, Then the answer is today's (lock)`, () => {
      expect(resolve({ selection: s.selection, originId: origin, warpIdle: s.warpIdle })).toEqual(today(s));
    });

    it(`Given hasJumpDrive: true and ${s.name}, When J is pressed, Then the answer is today's`, () => {
      expect(resolve({ selection: s.selection, originId: origin, warpIdle: s.warpIdle, hasJumpDrive: true })).toEqual(
        today(s),
      );
    });
  }
});

// -----------------------------------------------------------------------------
// Pilot: the real J handler, a chart and a drive phase, and a ship whose
// stats say whether a jump drive is fitted.

interface ShipLike {
  readonly stats: { readonly hasJumpDrive: boolean };
}

type AttachJump3 = (chart: JumpChart, drive: JumpDrive, ship?: ShipLike) => void;

const logs: Array<{ text: string; tone: string }> = [];
const requests: Array<{ systemId: string }> = [];
const offs: Array<() => void> = [];
beforeEach(() => {
  logs.length = 0;
  requests.length = 0;
  offs.push(
    bus.on('log', (e) => logs.push({ text: e.text, tone: e.tone ?? 'normal' })),
    bus.on('nav:jump-requested', (r) => requests.push({ systemId: r.systemId })),
  );
});
afterEach(() => {
  while (offs.length) offs.pop()!();
});

function pilotWith(selection: JumpSelection | null, phase: string, ship: ShipLike | undefined): Pilot {
  const pilot = new Pilot({ universe: new Universe() });
  const attach = pilot.attachJump.bind(pilot) as unknown as AttachJump3;
  attach({ selectedTarget: () => selection, origin }, { phase }, ship);
  return pilot;
}

const press = (p: Pilot): void => (p as unknown as { onJumpKey(): void }).onJumpKey();

describe('Pilot — J without a jump drive (Review Focus 11)', () => {
  for (const s of STATES) {
    it(`Given a ship without a jump drive and ${s.name}, When J is pressed, Then exactly one line is logged — NO JUMP DRIVE, warn — and no jump is requested`, () => {
      const p = pilotWith(s.selection, s.warpIdle ? 'idle' : 'spool', { stats: { hasJumpDrive: false } });
      press(p);
      expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
      expect(requests).toEqual([]);
    });
  }

  it('Given J pressed twice without a drive, Then one line per press — two lines, nothing requested', () => {
    const p = pilotWith(target, 'idle', { stats: { hasJumpDrive: false } });
    press(p);
    press(p);
    expect(logs).toEqual([
      { text: NO_JUMP_DRIVE, tone: 'warn' },
      { text: NO_JUMP_DRIVE, tone: 'warn' },
    ]);
    expect(requests).toEqual([]);
  });

  it('Given a ship with a jump drive and a valid selection, When J is pressed, Then the jump is requested as today and Pilot logs nothing', () => {
    const p = pilotWith(target, 'idle', { stats: { hasJumpDrive: true } });
    press(p);
    expect(requests).toEqual([{ systemId: 'sys-b' }]);
    expect(logs).toEqual([]);
  });

  it('Given the ship builds its drive after attachJump, When J is pressed again, Then the jump is requested — the ship is read at the key press, not at attach', () => {
    let fitted = false;
    const ship: ShipLike = {
      get stats() {
        return { hasJumpDrive: fitted };
      },
    };
    const p = pilotWith(target, 'idle', ship);
    press(p);
    expect(requests).toEqual([]);
    fitted = true;
    press(p);
    expect(requests).toEqual([{ systemId: 'sys-b' }]);
    expect(logs).toEqual([{ text: NO_JUMP_DRIVE, tone: 'warn' }]);
  });

  it('Given attachJump with no ship (a hull without ship state, as Pilot.jumpKey.test.ts), When J is pressed with a valid selection, Then the jump is requested as today (lock)', () => {
    const p = pilotWith(target, 'idle', undefined);
    press(p);
    expect(requests).toEqual([{ systemId: 'sys-b' }]);
  });
});
