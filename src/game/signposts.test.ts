/**
 * v5 sub-plan 1b — signposts (docs/v5/DESIGN-1b-signposts.md).
 *
 * R1: the refusal names the way on (PRINT ONE: the resources key).
 * R2: the galactic chart answers Enter where the pilot looks.
 * R4: the cruise readout knows a belt field, never names a world that was not
 *     chosen, and the local chart marks a course that a world blocks.
 */

import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import { RESOURCES_KEY } from '@/core/Input';
import { NO_JUMP_DRIVE_TEXT, jumpGate, type JumpGate } from '@/game/jumpGate';
import { resolveJumpKey } from '@/game/jumpKey';
import { courseBlocked } from '@/game/Cruise';
import { cruiseArrivalEta, cruiseReadout, worldAheadSlows, type CruiseReadout } from '@/game/cruiseReadout';
import { Instruments, type InstrumentsOptions } from '@/game/Instruments';
import { FIELD_RADIUS_KM } from '@/gen/belt';
import { recipe } from '@/ship/recipes';
import { FIELD_ARRIVAL_GAP_KM, cruiseTravelSeconds } from '@/ship/CruiseDrive';
import { pauseControls } from '@/ui/pauseState';
import { goalText } from '@/ui/resourcesState';
import { StarMap, confirmHint, footOffersJump } from '@/ui/StarMap';
import { chartEtaText } from '@/ui/SystemMap';

const NO_DRIVE: JumpGate = { ok: false, reason: 'no-drive', text: NO_JUMP_DRIVE_TEXT };
const FAR: JumpGate = { ok: false, reason: 'out-of-range', text: 'OUT OF RANGE — 15 LY' };

describe('R1: the refusal points at the way on', () => {
  it('Given no drive, Then the text says what to do, with the key from the key map', () => {
    expect(NO_JUMP_DRIVE_TEXT).toBe('NO JUMP DRIVE — PRINT ONE: I');
    expect(NO_JUMP_DRIVE_TEXT.endsWith(`: ${RESOURCES_KEY.replace(/^Key/, '')}`)).toBe(true);
  });

  it('Given no drive, Then J, the gate and the pause sheet say the very same text', () => {
    const gate = jumpGate({ hasJumpDrive: false, rangeLy: 0, distanceLy: 1, systemId: 'a', nearest: ['a'] });
    expect(gate).toEqual(NO_DRIVE);
    expect(resolveJumpKey({ selection: null, originId: 'o', warpIdle: true, hasJumpDrive: false })).toEqual({
      kind: 'refused',
      text: NO_JUMP_DRIVE_TEXT,
    });
    expect(pauseControls(undefined, { hasJumpDrive: false }).find(([k]) => k === 'J')?.[1]).toBe(NO_JUMP_DRIVE_TEXT);
  });
});

describe('R2: the galactic chart answers', () => {
  it('Given a refusal, Then the panel gives the reason itself', () => {
    expect(confirmHint(NO_DRIVE)).toBe(NO_JUMP_DRIVE_TEXT);
    expect(confirmHint(FAR)).toBe('OUT OF RANGE — 15 LY');
    expect(confirmHint({ ok: true })).toBe('ENGAGE JUMP');
  });

  it('Given the footer, Then ENTER ENGAGE only with a system selected that is not the origin and is in reach', () => {
    expect(footOffersJump(true, false, { ok: true })).toBe(true);
    expect(footOffersJump(true, false, undefined)).toBe(true);
    expect(footOffersJump(true, false, NO_DRIVE)).toBe(false);
    expect(footOffersJump(true, false, FAR)).toBe(false);
    expect(footOffersJump(true, true, { ok: true })).toBe(false);
    expect(footOffersJump(false, false, { ok: true })).toBe(false);
  });

  type Inner = { confirmJump(): void; flashRefusal(): void; showNotice(t: string): void };
  const chart = (sel: { id: string; name: string; distanceLy: number } | null, gate: JumpGate): { m: Inner; calls: string[] } => {
    const calls: string[] = [];
    const m = Object.create(StarMap.prototype) as Inner;
    Object.assign(m, {
      selectedId: sel?.id ?? null,
      originId: 'o',
      findEntry: () => sel,
      gateSource: () => gate,
      setOpen: (b: boolean) => calls.push(`open ${b}`),
      flashRefusal: () => calls.push('flash'),
      showNotice: (t: string) => calls.push(`notice ${t}`),
    });
    return { m, calls };
  };

  it('Given a selected system the gate refuses, When Enter, Then the reason flashes and the chart stays', () => {
    const { m, calls } = chart({ id: 'a', name: 'A', distanceLy: 9 }, FAR);
    m.confirmJump();
    expect(calls).toEqual(['flash']);
  });

  it('Given nothing selected and no drive, When Enter, Then the notice shows on the chart', () => {
    const { m, calls } = chart(null, NO_DRIVE);
    m.confirmJump();
    expect(calls).toEqual([`notice ${NO_JUMP_DRIVE_TEXT}`]);
  });

  it('Given a system in reach, When Enter, Then no refusal is shown and the chart closes', () => {
    const { m, calls } = chart({ id: 'a', name: 'A', distanceLy: 9 }, { ok: true });
    m.confirmJump();
    expect(calls).toEqual(['open false']);
  });
});

describe('R4: the course to the belt', () => {
  it('Given a field as destination, Then its ETA runs to the field arrival gap, not a body orbit', () => {
    const gap = 200_000;
    const eta = cruiseArrivalEta(gap + FIELD_RADIUS_KM, FIELD_RADIUS_KM, Infinity, true, Infinity, FIELD_ARRIVAL_GAP_KM);
    expect(eta).toBeCloseTo(cruiseTravelSeconds(gap, FIELD_ARRIVAL_GAP_KM), 6);
    expect(cruiseArrivalEta(gap, FIELD_RADIUS_KM, Infinity, false, Infinity, FIELD_ARRIVAL_GAP_KM)).toBeNull();
  });

  const body = (x: number, y: number, radius = 5_000) => ({ world: new Vector3(x, y, 0), spec: { radius } });
  const ship = new Vector3(0, 0, 0);
  const to = new Vector3(1e7, 0, 0);

  it('Given a world on the straight line, Then the course is blocked', () => {
    expect(courseBlocked(ship, to, [body(50_000, 0)], null)).toBe(true);
    expect(courseBlocked(ship, to, [body(50_000, 2_000)], null)).toBe(true);
  });

  it('Given worlds beside, behind or beyond the line, or only the target, Then it is clear', () => {
    const target = body(1e7, 0);
    expect(courseBlocked(ship, to, [body(50_000, 5e6), body(-50_000, 0), body(2e7, 0), target], target)).toBe(false);
    expect(courseBlocked(ship, to, [], null)).toBe(false);
  });

  it('Given a blocked course, Then the chart time carries a +, and an unknown time stays a dash', () => {
    expect(chartEtaText(39, false)).toBe('39 s');
    expect(chartEtaText(39, true)).toBe('39 s +');
    expect(chartEtaText(0, true)).toBe('—');
  });
});

describe('R3: the goal on the resources screen', () => {
  const none = { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0 };
  const idle = { slot: 0, recipe: null, progress: 0, waiting: false } as const;

  it('Given no drive and some parts, Then the parts aboard against the price, in the recipe order', () => {
    expect(goalText({ hasJumpDrive: false, parts: { frame: 2, circuit: 1, coil: 0, core: 0, drone: 0 }, printers: [idle] })).toBe(
      'TO LEAVE: JUMP DRIVE   FRAME 2/6 · COIL 0/4 · CORE 0/1',
    );
  });

  it('Given more parts than the price, Then the count stops at the price', () => {
    expect(goalText({ hasJumpDrive: false, parts: { frame: 9, circuit: 4, coil: 5, core: 3, drone: 0 } })).toBe(
      'TO LEAVE: JUMP DRIVE   FRAME 6/6 · COIL 4/4 · CORE 1/1',
    );
  });

  it('Given the drive in a printer (its parts are spent), Then its progress, never 0/6', () => {
    const p = { slot: 1, recipe: 'jump-drive', progress: 0.625, waiting: false } as const;
    expect(goalText({ hasJumpDrive: false, parts: none, printers: [idle, p] })).toBe('TO LEAVE: JUMP DRIVE  62 %');
  });

  it('Given a drive, or a hull that says nothing about one, Then no line', () => {
    expect(goalText({ hasJumpDrive: true, parts: none })).toBeNull();
    expect(goalText({ parts: none })).toBeNull();
  });

  it('Given the recipe, Then every item in its price is named', () => {
    const t = goalText({ hasJumpDrive: false, parts: none })!;
    for (const c of recipe('jump-drive').cost) expect(t).toContain(`0/${c.n}`);
  });
});

describe('R4: a world ahead that will slow the drive', () => {
  const at = (x: number, y: number, radius = 1_000) => ({ world: new Vector3(x, y, 0), spec: { radius } });
  const ship = new Vector3();
  const to = new Vector3(1e7, 0, 0);

  it('Given a moon ahead that the course passes closer than the ship is to anything now, Then yes', () => {
    expect(worldAheadSlows(ship, to, [at(20_000, 3_000)], null, 5_000)).toBe(true);
  });

  it('Given it passed, far aside, beyond the target, or the target itself, Then no', () => {
    const target = at(1e7, 0);
    expect(worldAheadSlows(ship, to, [at(-20_000, 3_000), at(20_000, 9_000), at(2e7, 0), target], target, 5_000)).toBe(false);
  });

  it('Given one, Then the ETA is a floor and says so with the chart\'s +', () => {
    const base = { phase: 'cruise', progress: 1, speedKmS: 1_000, etaS: 61, destination: 'Belt' } as const;
    expect(cruiseReadout({ ...base, slowedAhead: true })?.secondary).toBe('ETA 1:01 + · BELT');
    expect(cruiseReadout({ ...base, slowedAhead: false })?.secondary).toBe('ETA 1:01 · BELT');
    expect(cruiseReadout({ ...base, etaS: null, slowedAhead: true })?.secondary).toBe('ETA — · BELT');
  });
});

describe('R4: the HUD during cruise', () => {
  const planet = (name: string, x: number) => ({
    spec: { name, radius: 3_000 },
    world: new Vector3(x, 0, 0),
    worldVelocity: new Vector3(),
    soiRadius: 50_000,
  });
  const run = (targetId: string | null): CruiseReadout | null => {
    let out: CruiseReadout | null = null;
    const near = planet('Moon I', 9_000);
    const universe = {
      flight: { worldPosition: new Vector3(), velocity: new Vector3(1_000, 0, 0), speed: 1_000 },
      shipParent: null,
      nearest: near,
      nearestGapKm: 6_000,
      system: { name: 'Fyss' },
      allBodies: () => [near, planet('Vassa', 5e6)],
    };
    const belt = {
      fieldVelocity: (_: string, v: Vector3) => (v.set(0, 0, 0), true),
      fieldWorld: (id: string, v: Vector3) => (id === 'field:s:398' ? (v.set(1e7, 0, 0), true) : false),
    };
    const inst = new Instruments({
      universe,
      hud: { setCruise: (r: CruiseReadout | null) => (out = r) },
      cruise: { drive: { phase: 'cruise', progress: 1 }, skirting: null },
      targeting: { targetId },
      belt,
    } as unknown as InstrumentsOptions);
    (inst as unknown as { publishCruise(): void }).publishCruise();
    return out;
  };

  it('Given a belt field locked and a moon in the way, Then the line counts down to that field, by name, with a +', () => {
    expect(run('field:s:398')?.secondary).toMatch(/^ETA \d+:\d\d \+ · BELT · FYSS 398$/);
  });

  it('Given a world locked behind the moon, Then its name and time, with a +', () => {
    expect(run('body:Vassa')?.secondary).toMatch(/^ETA \d+:\d\d \+ · VASSA$/);
  });

  it('Given a target the drive cannot close on, Then never the time to a world nobody chose', () => {
    expect(run('ast:s:398:12')?.secondary).toBe('ETA —');
    expect(run('field:s:9999')?.secondary).toBe('ETA —');
  });

  it('Given no target, Then the nearest world, as before', () => {
    expect(run(null)?.secondary).toMatch(/· MOON I$/);
  });
});
