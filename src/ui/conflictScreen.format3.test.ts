/**
 * v5 sub-plan 1, Task 5 (phase A) — a conflict card reads the save's own fit.
 *
 * Before format 3 the save kept no fit, so the card read the standard ship's
 * tank (conflictScreen.ts, "[v5] The save keeps no fit before format 3").
 * Now the tank is `shipStats(s.ship.installed, s.ship.inheritedDrive)`'s
 * base capacity less the save's capacity loss, and the cargo line counts the
 * parts in the hold.
 */

import { describe, expect, it } from 'vitest';

import v2golden from '@/save/fixtures/v2-golden.json';
import type { Save } from '@/save/schema';
import { PRINT_IDS } from '@/ship/recipes';
import { conflictCard } from './conflictScreen';

const NOW = 1762894800000;

function s3(o: { tankSections?: number; massKg: number; loss?: number; cargo?: Record<string, number>; parts?: Record<string, number> }): Save {
  const s = structuredClone(v2golden) as unknown as Record<string, unknown> & { savedAt: object; ship: Record<string, unknown>; world: object };
  s.format = 4;
  s.savedAt = { ...s.savedAt, playSeconds: 0 };
  s.ship = {
    ...s.ship,
    propellant: { massKg: o.massKg, capacityLossFrac: o.loss ?? 0 },
    cargo: { ice: 0, metal: 0, silicate: 0, rare: 0, ...o.cargo },
    installed: { 'cargo-bay': 0, 'tank-section': o.tankSections ?? 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 },
    inheritedDrive: true,
    parts: { frame: 0, circuit: 0, coil: 0, core: 0, drone: 0, ...o.parts },
    knownRecipes: [...PRINT_IDS],
    builds: [],
  };
  s.world = { ...s.world, sites: [], drones: [] };
  return s as unknown as Save;
}

describe('conflictCard — the tank as the save’s own ship reads it', () => {
  it('Given a save with one TANK SECTION (25 000 kg) holding 12 500 kg, no loss, When carded, Then the tank reads 50 % (not 63 % of the standard 20 000 kg)', () => {
    expect(conflictCard(s3({ tankSections: 1, massKg: 12_500 }), 'THIS DEVICE', { nowMs: NOW }).tank).toBe('50 %');
  });

  it('Given a save with two TANK SECTIONs (30 000 kg) holding 24 000 kg, no loss, When carded, Then the tank reads 80 % (not 100 %)', () => {
    expect(conflictCard(s3({ tankSections: 2, massKg: 24_000 }), 'CLOUD', { nowMs: NOW }).tank).toBe('80 %');
  });

  it('Given a save with one TANK SECTION, capacity loss 0.2 (20 000 kg usable) holding 10 000 kg, When carded, Then the tank reads 50 %', () => {
    expect(conflictCard(s3({ tankSections: 1, massKg: 10_000, loss: 0.2 }), 'CLOUD', { nowMs: NOW }).tank).toBe('50 %');
  });

  it('Given a standard save (no TANK SECTION) holding 10 000 kg, When carded, Then the tank reads 50 % as today (lock)', () => {
    expect(conflictCard(s3({ massKg: 10_000 }), 'CLOUD', { nowMs: NOW }).tank).toBe('50 %');
  });
});

describe('conflictCard — the cargo line counts the parts', () => {
  it('Given 1 000 kg of raw resources and 2 FRAMEs in the hold, When carded, Then the cargo reads 1.8 t', () => {
    expect(conflictCard(s3({ massKg: 10_000, cargo: { metal: 1_000 }, parts: { frame: 2 } }), 'CLOUD', { nowMs: NOW }).cargo).toBe('1.8 t');
  });

  it('Given a hold of parts only (1 CIRCUIT, 1 COIL), When carded, Then the cargo reads 0.7 t (660 kg), not 0.0 t', () => {
    expect(conflictCard(s3({ massKg: 10_000, parts: { circuit: 1, coil: 1 } }), 'CLOUD', { nowMs: NOW }).cargo).toBe('0.7 t');
  });
});
