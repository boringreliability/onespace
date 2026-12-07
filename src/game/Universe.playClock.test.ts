/**
 * v5 sub-plan 1, Task 1 (phase A) — Universe.playSeconds / setPlaySeconds.
 *
 * Assumed surface on Universe (src/game/Universe.ts):
 *
 *   get playSeconds(): number          // continuous play time, starts at 0
 *   setPlaySeconds(s: number): void    // non-finite or negative → 0
 *   update(): adds playAdvance(modes.base, this.simulatedSeconds) once
 *             simulatedSeconds has been set. enterSystem leaves it alone.
 *
 * Open point (flagged in the phase A report): Universe does not know the mode
 * machine today. These tests drive it through the game's singleton `modes`
 * (src/core/Modes.ts), the way Shots.ts does; the implementation has to
 * import that singleton. If the owner prefers an injected mode source, only
 * `setBase` below changes.
 *
 * Rig: a REAL Universe after init, its renderer-bound steps stubbed (as in
 * rocksClock.test.ts). The new members are reached through a local type, so
 * typecheck stays clean while they do not exist.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { EngineContext } from '@/core/Engine';
import { modes, type BaseMode } from '@/core/Modes';
import { clearShot, registerShot, setShot } from './Shots';
import { Universe } from './Universe';
import { nodeCtx } from './testing/beltFixture';

const RENDER_STEPS = ['streamRenderers', 'updateBodies', 'updateStar', 'publishMotionReference', 'refreshAtmosphere'];

interface PlayClockApi {
  readonly playSeconds: number;
  setPlaySeconds(s: number): void;
}

function clock(u: Universe): PlayClockApi {
  const c = u as unknown as Partial<PlayClockApi>;
  if (!('playSeconds' in u) || typeof c.setPlaySeconds !== 'function') {
    throw new Error('Universe has no playSeconds / setPlaySeconds yet');
  }
  return u as unknown as PlayClockApi;
}

/** The singleton's base mode, set directly: the transition table has no way back to boot. */
function setBase(base: BaseMode): void {
  (modes as unknown as { _base: BaseMode })._base = base;
}

function rig() {
  const ctx = nodeCtx();
  const u = new Universe();
  u.init(ctx);
  const raw = u as unknown as Record<string, unknown>;
  for (const k of RENDER_STEPS) raw[k] = () => undefined;
  return { u, ctx };
}

/** N updates of `dt`; the sum of what each one reported as simulated. */
function run(r: ReturnType<typeof rig>, n: number, dt = 1 / 60): number {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    r.u.update(dt, r.ctx);
    sum += r.u.simulatedSeconds;
  }
  return sum;
}

beforeEach(() => setBase('flight'));
afterEach(() => {
  clearShot({} as EngineContext);
  setBase('boot');
});

describe('Universe play clock: flight', () => {
  it('Given a new Universe, Then playSeconds is 0', () => {
    expect(clock(rig().u).playSeconds).toBe(0);
  });

  it('Given flight at 1x, When 120 frames of 1/60 s update, Then playSeconds is the sum of simulatedSeconds', () => {
    const r = rig();
    const sum = run(r, 120);
    expect(sum).toBeGreaterThan(1.9);
    expect(clock(r.u).playSeconds).toBeCloseTo(sum, 9);
  });

  it('Given flight at simRate 100, When 30 frames of 1/60 s update, Then playSeconds grows as fast as simulatedSeconds, not as the wall clock', () => {
    const r = rig();
    r.u.simRate = 100 as typeof r.u.simRate;
    const sum = run(r, 30);
    const wall = 30 / 60;
    expect(sum).toBeGreaterThan(wall * 10); // the rate really compressed time
    expect(clock(r.u).playSeconds).toBeCloseTo(sum, 9);
    expect(clock(r.u).playSeconds).toBeGreaterThan(wall * 10);
  });

  it('Given a clock that has run, When it keeps running, Then it only ever grows', () => {
    const r = rig();
    let last = 0;
    for (let i = 0; i < 20; i++) {
      r.u.update(1 / 60, r.ctx);
      const now = clock(r.u).playSeconds;
      expect(now).toBeGreaterThan(last);
      last = now;
    }
  });
});

describe('Universe play clock: time that is not played', () => {
  it('Given flight with the clock at 5 s, When paused and 60 frames update, Then playSeconds is unchanged', () => {
    const r = rig();
    clock(r.u).setPlaySeconds(5);
    r.u.paused = true;
    run(r, 60);
    expect(clock(r.u).playSeconds).toBe(5);
  });

  it('Given flight with the clock at 5 s, When frozen and 60 frames update, Then playSeconds is unchanged', () => {
    const r = rig();
    clock(r.u).setPlaySeconds(5);
    r.u.frozen = true;
    run(r, 60);
    expect(clock(r.u).playSeconds).toBe(5);
  });

  it('Given flight with the clock at 5 s, When paused at simRate 100 and frames update, Then playSeconds is unchanged', () => {
    const r = rig();
    clock(r.u).setPlaySeconds(5);
    r.u.simRate = 100 as typeof r.u.simRate;
    r.u.paused = true;
    run(r, 60);
    expect(clock(r.u).playSeconds).toBe(5);
  });

  it('Given a review shot that owns the scene while the mode is flight, When frames update, Then playSeconds is unchanged', async () => {
    const r = rig();
    clock(r.u).setPlaySeconds(5);
    registerShot({ name: 'play-clock-owned', description: '', apply() {} });
    await setShot('play-clock-owned', r.ctx);
    setBase('flight'); // isolate the shot rule from the review mode rule
    run(r, 60);
    expect(clock(r.u).playSeconds).toBe(5);
  });

  for (const base of ['title', 'boot', 'review'] as const) {
    it(`Given the universe ticking in ${base} with the clock at 5 s, When 60 frames update, Then playSeconds is unchanged though simulatedSeconds is not 0`, () => {
      const r = rig();
      clock(r.u).setPlaySeconds(5);
      setBase(base);
      const sum = run(r, 60);
      expect(sum).toBeGreaterThan(0.9); // the universe really ticked
      expect(clock(r.u).playSeconds).toBe(5);
    });
  }

  it('Given the clock running in flight, When the mode goes to title and back to flight, Then only the flight frames were counted', () => {
    const r = rig();
    const a = run(r, 30);
    setBase('title');
    run(r, 30);
    setBase('flight');
    const b = run(r, 30);
    expect(clock(r.u).playSeconds).toBeCloseTo(a + b, 9);
  });
});

describe('Universe play clock: entering a system', () => {
  it('Given orbitSeconds has run, When enterSystem is called, Then orbitSeconds is back at 0 (precondition)', () => {
    const r = rig();
    run(r, 60);
    expect(r.u.orbitSeconds).toBeGreaterThan(0.5);
    r.u.enterSystem(r.u.system!, r.ctx);
    expect(r.u.orbitSeconds).toBe(0);
  });

  it('Given playSeconds has run, When enterSystem is called, Then playSeconds is untouched', () => {
    const r = rig();
    run(r, 60);
    const before = clock(r.u).playSeconds;
    expect(before).toBeGreaterThan(0.5);
    r.u.enterSystem(r.u.system!, r.ctx);
    expect(clock(r.u).playSeconds).toBe(before);
  });
});

describe('Universe play clock: setPlaySeconds', () => {
  it('Given a new Universe, When setPlaySeconds(1234.5), Then playSeconds is 1234.5', () => {
    const r = rig();
    clock(r.u).setPlaySeconds(1234.5);
    expect(clock(r.u).playSeconds).toBe(1234.5);
  });

  it('Given the clock set to 1234.5, When 60 frames update in flight, Then it continues from there', () => {
    const r = rig();
    clock(r.u).setPlaySeconds(1234.5);
    const sum = run(r, 60);
    expect(clock(r.u).playSeconds).toBeCloseTo(1234.5 + sum, 9);
  });

  it('Given a running clock, When setPlaySeconds(NaN), Then playSeconds is 0', () => {
    const r = rig();
    run(r, 10);
    clock(r.u).setPlaySeconds(Number.NaN);
    expect(clock(r.u).playSeconds).toBe(0);
  });

  it('Given a running clock, When setPlaySeconds(-1), Then playSeconds is 0', () => {
    const r = rig();
    run(r, 10);
    clock(r.u).setPlaySeconds(-1);
    expect(clock(r.u).playSeconds).toBe(0);
  });

  it('Given a running clock, When setPlaySeconds(Infinity), Then playSeconds is 0', () => {
    const r = rig();
    run(r, 10);
    clock(r.u).setPlaySeconds(Number.POSITIVE_INFINITY);
    expect(clock(r.u).playSeconds).toBe(0);
  });
});
