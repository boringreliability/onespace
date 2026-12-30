/** v5 sub-plan 3 — the drone's memory while the game runs. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { bus } from '@/core/EventBus';
import type { PlanetSpec, StarSystemSpec } from '@/gen/types';
import { Knowledge, surveyNote } from './Knowledge';

const offs: Array<() => void> = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

function rig(here = 'a') {
  const universe = { system: { id: here } };
  const k = new Knowledge(universe);
  k.init();
  const gained: string[] = [];
  offs.push(() => k.dispose(), bus.on('knowledge:gained', ({ id }) => gained.push(id)));
  return { k, universe, gained };
}
const scan = (targetId: string, kind?: 'world' | 'vessel' | 'asteroid' | 'site') =>
  bus.emit('scan:complete', { targetId, name: targetId, lines: [], ...(kind ? { kind } : {}) } as never);
const land = (id: string) => bus.emit('planet:landed', { planet: { id } as PlanetSpec } as never);

describe('Knowledge', () => {
  it('Given a planet is scanned, Then it and its moons are known, the version rises and the save is told once', () => {
    const { k, gained } = rig();
    const v = k.version;
    scan('a:p1', 'world');
    scan('a:p1', 'world');
    expect(k.knowsBody('a:p1') && k.knowsBody('a:p1:m0')).toBe(true);
    expect(k.version).toBe(v + 1);
    expect(gained).toEqual(['a:p1']);
  });

  it('Given a scan without a kind, Then it is a world, as the log reads it; a vessel, a rock and a site teach nothing', () => {
    const { k, gained } = rig();
    scan('a:p2');
    for (const kind of ['vessel', 'asteroid', 'site'] as const) scan(`x-${kind}`, kind);
    expect(gained).toEqual(['a:p2']);
    expect(k.snapshot().scanned).toEqual(['a:p2']);
  });

  it('Given a landing, Then the world is known and its moons are not', () => {
    const { k, gained } = rig();
    land('a:p1');
    expect([k.knowsBody('a:p1'), k.knowsBody('a:p1:m0')]).toEqual([true, false]);
    expect(gained).toEqual(['a:p1']);
  });

  it('Given a save made right at arrival, before system:entered was heard, Then the system is in it', () => {
    const { k, universe } = rig('a');
    universe.system = { id: 'b' };
    expect(k.visited('b')).toBe(true);
    expect(k.snapshot().systems).toEqual(['b']);
  });

  it('Given a snapshot restored in another game, Then it knows the same and nothing it knew before', () => {
    const a = rig();
    bus.emit('system:entered', { system: { id: 'a' } as StarSystemSpec } as never);
    scan('a:p1', 'world');
    land('a:p3');
    const s = JSON.parse(JSON.stringify(a.k.snapshot())) as ReturnType<Knowledge['snapshot']>;
    a.k.dispose();
    const b = rig('a');
    scan('z:p9', 'world');
    const v = b.k.version;
    b.k.restore(s);
    expect(b.k.snapshot()).toEqual({ systems: ['a'], scanned: ['a:p1'], landed: ['a:p3'] });
    expect(b.k.knowsBody('z:p9')).toBe(false);
    expect(b.k.version).toBeGreaterThan(v);
  });

  it('Given a disposed Knowledge, Then it hears nothing', () => {
    const { k } = rig();
    k.dispose();
    scan('a:p1', 'world');
    expect(k.knowsBody('a:p1')).toBe(false);
  });
});

describe('surveyNote (K2)', () => {
  const sys = { planets: ['a:p0', 'a:p1', 'a:p2'].map((id) => ({ id })) } as unknown as StarSystemSpec;
  it('Given 1 of 3 planets scanned, Then 1 / 3 SCANNED; a moon does not count', () => {
    const { k } = rig();
    expect(surveyNote(k, sys)).toBe('0 / 3 SCANNED');
    scan('a:p2:m0', 'world');
    expect(surveyNote(k, sys)).toBe('0 / 3 SCANNED');
    scan('a:p2', 'world');
    expect(surveyNote(k, sys)).toBe('1 / 3 SCANNED');
  });
  it('Given a system without planets, Then VISITED', () => {
    expect(surveyNote(rig().k, { planets: [] })).toBe('VISITED');
  });
});

describe('registry.ts hands it to everything that asks (source)', () => {
  const src = readFileSync(fileURLToPath(new URL('./registry.ts', import.meta.url)), 'utf8');
  it.each(['new Targeting({', 'new SystemMap({', 'new MapMode({', 'world: {', 'const saveWorld = {'])('Given %s…, Then knowledge is in it', (head) => {
    const at = src.indexOf(head);
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, src.indexOf('}', src.indexOf('\n', at) - 6))).toMatch(/\bknowledge\b/);
  });
});
