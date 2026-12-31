/** v5 sub-plan 3 — `player.known` (format 5), its upgrade, its round trip and two devices. */
import { describe, expect, it } from 'vitest';

import { resolveSameGame, shipDigest } from './conflict';
import v2golden from './fixtures/v2-golden.json';
import { migrate } from './migrate';
import { SaveV4Schema, SaveV6Schema, type Save } from './schema';
import { asCurrent, knownInFixture } from './testing/currentSave';

type Loose = Record<string, unknown> & { format: number; player: Record<string, unknown>; log: { entries: Array<Record<string, unknown>> } };
const now = (): Save => asCurrent(v2golden);
/** The same save as sub-plan 2's build wrote it. */
function format4(): Loose {
  const s = structuredClone(now()) as unknown as Loose;
  s.format = 4;
  delete s.player.known;
  delete (s.world as Record<string, unknown>).drones;
  const ship = s.ship as { parts: Record<string, number>; knownRecipes: string[] };
  delete ship.parts.drone;
  ship.knownRecipes = ship.knownRecipes.filter((id) => id !== 'drone');
  return s;
}

describe('format 4 is lifted to format 6', () => {
  it('Given a format 4 save, When migrated, Then it knows what its logbook remembers and nothing else changed', () => {
    const raw = format4();
    expect(SaveV4Schema.safeParse(structuredClone(raw)).success, 'precondition: a valid format 4 save').toBe(true);
    const r = migrate(structuredClone(raw));
    expect(r.ok && r.migratedFrom).toBe(4);
    expect(r.ok && r.save).toEqual({ ...now(), player: { ...raw.player, known: knownInFixture() } });
  });

  it('Given a format 4 save with an empty logbook, Then only the system it stands in is visited', () => {
    const raw = format4();
    raw.log.entries = [];
    const r = migrate(raw);
    expect(r.ok && r.save.player.known).toEqual({ systems: knownInFixture().systems, scanned: [], landed: [] });
  });

  it('Given a format 4 save that carries `known`, Then it is refused: format 4 is frozen', () => {
    const raw = format4();
    raw.player.known = knownInFixture();
    expect(migrate(raw).ok).toBe(false);
  });
});

describe('format 6 — the schema', () => {
  it('Given a format 6 save, When it goes through JSON and migrate, Then it comes back unchanged', () => {
    const s = now();
    const r = migrate(JSON.parse(JSON.stringify(s)));
    expect(r.ok && r.migratedFrom).toBe(6);
    expect(r.ok && r.save).toEqual(s);
  });

  it.each<[string, unknown]>([
    ['no known', undefined],
    ['an id twice', { systems: ['a', 'a'], scanned: [], landed: [] }],
    ['an empty id', { systems: [''], scanned: [], landed: [] }],
    ['a list missing', { systems: ['a'], scanned: [] }],
    ['a number for an id', { systems: ['a'], scanned: [3], landed: [] }],
    ['an unknown field', { systems: ['a'], scanned: [], landed: [], guessed: [] }],
  ])('Given a format 6 save with %s, Then it is refused', (_n, known) => {
    const s = structuredClone(now()) as unknown as Loose;
    if (known === undefined) delete s.player.known;
    else s.player.known = known;
    expect(SaveV6Schema.safeParse(s).success).toBe(false);
  });
});

describe('two devices on the same game', () => {
  it('Given each scanned its own world, When either is kept, Then both are known', () => {
    const base = now();
    const branch = (revision: number, id: string): Save => {
      const s = structuredClone(base);
      s.revision = revision;
      s.player.known.scanned.push(id);
      return s;
    };
    const a = branch(base.revision + 1, 'x:p1');
    const b = branch(base.revision + 2, 'x:p2');
    for (const [chosen, other] of [[a, b], [b, a]] as const) {
      const out = resolveSameGame(chosen, other, shipDigest(base));
      expect([...out.player.known.scanned].sort()).toEqual([...knownInFixture().scanned, 'x:p1', 'x:p2'].sort());
      expect(out.player.known.systems).toEqual(knownInFixture().systems);
    }
  });
});
