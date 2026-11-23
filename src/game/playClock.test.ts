/**
 * v5 sub-plan 1, Task 1 (phase A) — the play clock's rule, pure.
 *
 * Assumed surface (src/game/playClock.ts):
 *
 *   PLAY_MODES: readonly BaseMode[]            // ['flight']
 *   playAdvance(base: BaseMode, simulatedSeconds: number): number
 *     // simulatedSeconds when `base` is in PLAY_MODES and the number is
 *     // finite and > 0; otherwise 0.
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs, so a failure
 * says what is missing and `npm run typecheck` stays clean.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import type { BaseMode } from '@/core/Modes';

type PlayAdvance = (base: BaseMode, simulatedSeconds: number) => number;

interface PlayClockModule {
  PLAY_MODES?: readonly BaseMode[];
  playAdvance?: PlayAdvance;
}

let mod: PlayClockModule = {};

beforeAll(async () => {
  const path = './playClock';
  mod = (await import(/* @vite-ignore */ path).catch(() => ({}))) as PlayClockModule;
});

function need<K extends keyof PlayClockModule>(name: K): NonNullable<PlayClockModule[K]> {
  const v = mod[name];
  if (v === undefined) throw new Error(`src/game/playClock.ts does not export ${String(name)} yet`);
  return v as NonNullable<PlayClockModule[K]>;
}

const NOT_PLAYING: readonly BaseMode[] = ['title', 'boot', 'review', 'resources', 'map', 'yard'];

describe('PLAY_MODES', () => {
  it('Given the play clock, Then the only mode that plays is flight', () => {
    expect(need('PLAY_MODES')).toEqual(['flight']);
  });
});

describe('playAdvance: flight counts what was simulated', () => {
  it('Given flight, When one 60 Hz slice (0.016 s) was simulated, Then 0.016 is added', () => {
    expect(need('playAdvance')('flight', 0.016)).toBe(0.016);
  });

  it('Given flight, When 3.33 s was simulated, Then 3.33 is added', () => {
    expect(need('playAdvance')('flight', 3.33)).toBe(3.33);
  });
});

describe('playAdvance: every other mode adds nothing', () => {
  for (const base of NOT_PLAYING) {
    it(`Given ${base}, When 3.33 s was simulated, Then 0 is added`, () => {
      expect(need('playAdvance')(base, 3.33)).toBe(0);
    });
  }
});

describe('playAdvance: a number that is not a positive, finite time adds nothing', () => {
  it('Given flight, When the simulated time is NaN, Then 0', () => {
    expect(need('playAdvance')('flight', Number.NaN)).toBe(0);
  });

  it('Given flight, When the simulated time is -1, Then 0', () => {
    expect(need('playAdvance')('flight', -1)).toBe(0);
  });

  it('Given flight, When the simulated time is Infinity, Then 0', () => {
    expect(need('playAdvance')('flight', Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('Given flight, When the simulated time is 0, Then 0', () => {
    expect(need('playAdvance')('flight', 0)).toBe(0);
  });
});
