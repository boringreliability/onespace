/**
 * v5 sub-plan 1, Task 4 (phase A) — the printer is wired into the game.
 *
 *  - gating.ts: `MODULE_MODES.printer` is ['flight'] (the brief lists a change
 *    to gating.test.ts; the new assertion lives here instead, so no approved
 *    test file is touched).
 *  - registry.ts (read as text, as bootSync.test.ts, continueGame.round1.test.ts
 *    and Resources.test.ts do): Printer is imported from '@/game/Printer', built
 *    with the universe, and added to the engine after Mining.
 *  - EventBus.ts (as text): GameEvents declares 'build:finished'.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { moduleDt } from '@/core/tick';
import { MODULE_MODES } from './gating';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('gating: the printer ticks in flight only', () => {
  it("Given the gating table, Then MODULE_MODES.printer is ['flight']", () => {
    expect(MODULE_MODES.printer).toEqual(['flight']);
  });

  it('Given the gating table, Then the printer sleeps in map, resources, the Yard, the title, boot and review, and ticks in flight', () => {
    const ticks = (base: 'flight' | 'map' | 'resources' | 'yard' | 'title' | 'boot' | 'review'): boolean =>
      moduleDt({ activeIn: MODULE_MODES.printer }, { base, overlay: null }, 1 / 60) >= 0;
    expect(MODULE_MODES.printer).toBeDefined();
    expect(ticks('flight')).toBe(true);
    for (const b of ['map', 'resources', 'yard', 'title', 'boot', 'review'] as const) expect(ticks(b), b).toBe(false);
  });
});

describe('registry.ts wires the printer (source)', () => {
  const src = read('./registry.ts');

  it("Given registry.ts, Then it imports Printer from '@/game/Printer'", () => {
    expect(src).toMatch(/import\s*\{[^}]*\bPrinter\b[^}]*\}\s*from\s*'@\/game\/Printer'/);
  });

  it('Given registry.ts, Then it builds exactly one Printer, handed the universe', () => {
    const at = src.indexOf('new Printer(');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(src.indexOf('new Printer(', at + 1)).toBe(-1);
    expect(src.slice(at, src.indexOf('engine.add', at))).toMatch(/\buniverse\b/);
  });

  it('Given registry.ts, Then the Printer is added to the engine after Mining is', () => {
    const mining = src.indexOf('await engine.add(mining)');
    expect(mining).toBeGreaterThanOrEqual(0);
    const made = src.indexOf('new Printer(');
    expect(made).toBeGreaterThan(mining);
    const added = src.slice(made).search(/engine\.add\(\s*(printer\b|new Printer\()/);
    const addedDirect = src.indexOf('engine.add(new Printer(');
    expect(added >= 0 || addedDirect > mining).toBe(true);
  });
});

describe('EventBus.ts declares build:finished (source)', () => {
  it("Given EventBus.ts, Then GameEvents has 'build:finished' carrying { recipe }", () => {
    const src = read('../core/EventBus.ts');
    expect(src).toMatch(/'build:finished'\s*:\s*\{\s*recipe\s*:/);
  });
});

// =============================================================================
// v5 sub-plan 1, Task 5 (phase A): the save holds the printer and hears its
// payments. registry.ts (as text): `printer` stands in both `world: {` (the
// SaveGame's world) and `const saveWorld = {` (applySave's) — the keys of the
// two must stay the same (continueGame.round1.test.ts) — and the Printer's
// `onPaid` is bound to `saveGame?.criticalActions()`.
// =============================================================================

describe('registry.ts wires the printer into the save (source, Task 5)', () => {
  const src = read('./registry.ts');

  /** The object literal that starts at the first `{` after `marker` (searched from `from`), braces balanced. */
  function objectAfter(marker: string, from = 0): string {
    const at = src.indexOf(marker, from);
    expect(at, marker).toBeGreaterThanOrEqual(0);
    const open = src.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
    }
    throw new Error(`no closing brace after ${marker}`);
  }

  it('Given registry.ts, Then the SaveGame’s world holds the printer', () => {
    const at = src.indexOf('new SaveGame(');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(objectAfter('world: {', at)).toMatch(/\bprinter\b/);
  });

  it('Given registry.ts, Then applySave’s saveWorld holds the printer', () => {
    expect(objectAfter('const saveWorld = {')).toMatch(/\bprinter\b/);
  });

  it('Given registry.ts, Then the Printer is built with onPaid bound to saveGame?.criticalActions()', () => {
    const at = src.indexOf('new Printer(');
    expect(at).toBeGreaterThanOrEqual(0);
    const args = src.slice(at, src.indexOf(');', at));
    expect(args).toMatch(/onPaid\s*:\s*\(\)\s*=>\s*saveGame\?\.criticalActions\(\)/);
  });
});
