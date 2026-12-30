/** v5 sub-plan 3 — the rule for what is known, and what an old logbook remembers. */
import { describe, expect, it } from 'vitest';

import { generateGalaxy, sampleSystemsNear } from './galaxy';
import { knownFromLog, knowsBody, planetOf, unionKnown } from './knowledge';
import { generateSystem } from './system';

const k = (scanned: string[], landed: string[] = []) => ({ scanned: new Set(scanned), landed: new Set(landed) });

describe('knowsBody', () => {
  it('Given nothing seen, Then no world is known', () => {
    expect(knowsBody(k([]), 's:p1')).toBe(false);
    expect(knowsBody(k([]), 's:p1:m0')).toBe(false);
  });

  it('Given a planet scanned, Then it and all its moons are known, and no other world', () => {
    const s = k(['s:p1']);
    expect(['s:p1', 's:p1:m0', 's:p1:m12'].map((id) => knowsBody(s, id))).toEqual([true, true, true]);
    expect(['s:p2', 's:p10', 's:p10:m0', 's:p2:m0'].map((id) => knowsBody(s, id))).toEqual([false, false, false, false]);
  });

  it('Given a moon scanned first, Then only that moon is known (K4)', () => {
    const s = k(['s:p1:m0']);
    expect(['s:p1:m0', 's:p1', 's:p1:m1'].map((id) => knowsBody(s, id))).toEqual([true, false, false]);
  });

  it('Given a planet landed on but not scanned, Then it is known and its moons are not (K5)', () => {
    const s = k([], ['s:p1']);
    expect(knowsBody(s, 's:p1')).toBe(true);
    expect(knowsBody(s, 's:p1:m0')).toBe(false);
  });

  it('Given real systems, Then every moon id names its own planet and no planet id reads as a moon', () => {
    const g = generateGalaxy(7);
    let moons = 0;
    for (const stub of sampleSystemsNear(g, [-5267, -32, 3734], 60, 40)) {
      for (const p of generateSystem(g, stub).planets) {
        expect(planetOf(p.id)).toBeNull();
        for (const m of p.moons) {
          moons++;
          expect(planetOf(m.id)).toBe(p.id);
        }
      }
    }
    expect(moons).toBeGreaterThan(20);
  });
});

describe('knownFromLog (K7)', () => {
  const e = (key: string, kind: string) => ({ key, kind });

  it('Given arrivals, world scans and landings, Then each gives its fact, once', () => {
    const log = [e('sys:a', 'arrival'), e('scan:a:p1', 'world'), e('scan:a:p1', 'world'), e('land:a:p2', 'landing'), e('sys:b', 'arrival')];
    expect(knownFromLog(log, 'b')).toEqual({ systems: ['a', 'b'], scanned: ['a:p1'], landed: ['a:p2'] });
  });

  it('Given scans of a rock, a ship and a wreck, Then none is a world', () => {
    const log = [e('scan:ast:a:1:2', 'note'), e('scan:vessel-1', 'contact'), e('scan:wreck:a:0', 'note')];
    expect(knownFromLog(log, 'a')).toEqual({ systems: ['a'], scanned: [], landed: [] });
  });

  it('Given an empty log, Then the system the ship is in is still visited; keys without an id are skipped', () => {
    expect(knownFromLog([], 'here').systems).toEqual(['here']);
    expect(knownFromLog([e('sys:', 'arrival'), e('odd', 'world')], null)).toEqual({ systems: [], scanned: [], landed: [] });
  });
});

describe('unionKnown', () => {
  it('Given two devices, Then either one’s facts are kept, once', () => {
    const a = { systems: ['a', 'b'], scanned: ['a:p1'], landed: [] };
    const b = { systems: ['b', 'c'], scanned: ['a:p1', 'c:p0'], landed: ['c:p0'] };
    expect(unionKnown(a, b)).toEqual({ systems: ['a', 'b', 'c'], scanned: ['a:p1', 'c:p0'], landed: ['c:p0'] });
  });
});
