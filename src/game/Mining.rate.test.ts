/**
 * v5 sub-plan 1, Task 2 (phase A) — Mining extracts at the ship's rate.
 *
 * Assumed surface (src/game/Mining.ts):
 *
 *   MiningWorld gets `readonly ship?: { readonly stats: { readonly mineRateKgS: number } }`;
 *   the extraction accrues at `universe.ship.stats.mineRateKgS`, and at
 *   MINE_RATE_KG_S when there is no `ship` (as today).
 *
 * Fixture: the same as Mining.test.ts — a REAL Belt over Fyss (beltRig), its
 * WorldState, and the ship placed 0.2 km from a rich asteroid's surface,
 * matched. The world object is passed as a variable, so the extra `ship`
 * field does not trouble the type checker while MiningWorld lacks it.
 *
 * 420 frames of 1/60 s are 7 sim seconds: 1 050 kg at 150 kg/s (four 250 kg
 * bites), 1 575 kg at 225 kg/s (six bites) — far from a bite boundary.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';

import type { EngineContext } from '@/core/Engine';
import { MINING_KEYS, actionForKey, type ActionName } from '@/core/Input';
import type { AsteroidSpec } from '@/gen/belt';
import { CARGO_CAPACITY_KG, Cargo } from '@/ship/cargo';
import { PROBE_TANK_CAPACITY_KG, Propellant } from '@/ship/propellant';
import { Mining, type MiningWorld } from './Mining';
import { beltRig, fyssField } from './testing/beltFixture';

const H = 1 / 60;

class StubInput {
  private presses = new Set<ActionName>();
  pressKey(code: string): void {
    const a = actionForKey(code);
    if (a) this.presses.add(a);
  }
  pressed(a: ActionName): boolean {
    return this.presses.has(a);
  }
  held(): boolean {
    return false;
  }
  isDown(): boolean {
    return false;
  }
  setThrottle(): void {}
  endFrame(): void {
    this.presses.clear();
  }
}

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function richAsteroid(): AsteroidSpec {
  const a = fyssField(0).asteroids.find((x) => x.composition.ice >= 6_000);
  if (!a) throw new Error('fixture: no asteroid in Fyss field 0 with ≥ 6 t ice');
  return a;
}

function rig(ship?: { stats: { mineRateKgS: number } }) {
  const b = beltRig();
  b.frame();
  const ast = richAsteroid();
  const astWorld = new Vector3();
  const astVel = new Vector3();
  if (!b.belt.asteroidWorld(ast.id, astWorld) || !b.belt.asteroidVelocity(ast.id, astVel)) {
    throw new Error('fixture: the belt does not know the asteroid');
  }
  b.world.flight.worldPosition.copy(astWorld).add(new Vector3(ast.radiusKm + 0.2, 0, 0));
  b.frame();
  const cargo = new Cargo(CARGO_CAPACITY_KG);
  const tank = new Propellant(PROBE_TANK_CAPACITY_KG, 0.5);
  const world = {
    paused: false,
    frozen: false,
    simulatedSeconds: 0,
    cargo,
    flight: { propellant: tank, worldPosition: b.world.flight.worldPosition, velocity: astVel.clone() },
    shipParent: null,
    ...(ship ? { ship } : {}),
  };
  const universe: MiningWorld = world;
  const mining = new Mining({
    universe,
    belt: b.belt,
    worldState: b.worldState,
    targeting: { targetId: ast.id },
    cruise: { busy: false },
    warp: { phase: 'idle' },
  });
  const input = new StubInput();
  const ctx = { input, elapsed: 0 } as unknown as EngineContext;
  mining.init?.(ctx);
  offs.push(() => mining.dispose?.());
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      world.simulatedSeconds = H;
      b.frame();
      mining.update(H, ctx);
      input.endFrame();
    }
  };
  const press = (code: string): void => {
    input.pressKey(code);
    tick();
  };
  return { cargo, mining, tick, press };
}

describe('Mining at the ship\'s rate', () => {
  it('Given a world without ship, When an extraction runs 7 sim seconds, Then 1 000 kg of ice (four bites) is in the hold, at 150 kg/s (lock: as today)', () => {
    const r = rig();
    r.press(MINING_KEYS.mine);
    r.tick(420);
    expect(r.mining.status('mine').kind).toBe('running');
    expect(r.cargo.kg('ice')).toBe(1_000);
  });

  it('Given a ship whose stats.mineRateKgS is 150, When an extraction runs 7 sim seconds, Then the same 1 000 kg (lock: as today)', () => {
    const r = rig({ stats: { mineRateKgS: 150 } });
    r.press(MINING_KEYS.mine);
    r.tick(420);
    expect(r.cargo.kg('ice')).toBe(1_000);
  });

  it('Given a ship whose stats.mineRateKgS is 225, When an extraction runs 7 sim seconds, Then 1 500 kg (six bites) — 1.5 times as fast', () => {
    const r = rig({ stats: { mineRateKgS: 225 } });
    r.press(MINING_KEYS.mine);
    r.tick(420);
    expect(r.mining.status('mine').kind).toBe('running');
    expect(r.cargo.kg('ice')).toBe(1_500);
  });

  it('Given a ship at 225 kg/s, When the extraction runs 60 frames (one sim second, before the first bite), Then the shown kilograms are 1.5 times the 150 kg/s run\'s', () => {
    const slow = rig();
    const fast = rig({ stats: { mineRateKgS: 225 } });
    slow.press(MINING_KEYS.mine);
    fast.press(MINING_KEYS.mine);
    slow.tick(60);
    fast.tick(60);
    const a = slow.mining.status('mine').shownKg ?? 0;
    const b = fast.mining.status('mine').shownKg ?? 0;
    expect(a).toBeGreaterThan(0);
    expect(b).toBeCloseTo(a * 1.5, 6);
  });

  it('Given a ship whose rate changes from 150 to 225 mid-extraction, When it runs on, Then the new rate applies from that frame (read every frame)', () => {
    const ship = { stats: { mineRateKgS: 150 } };
    const r = rig(ship);
    r.press(MINING_KEYS.mine);
    r.tick(240); // 4 s at 150: 600 kg accrued, two bites
    expect(r.cargo.kg('ice')).toBe(500);
    ship.stats = { mineRateKgS: 225 };
    r.tick(200); // 3.33 s at 225: +750 → 1 350 accrued, five bites (at 150 it would be four)
    expect(r.cargo.kg('ice')).toBe(1_250);
  });
});
