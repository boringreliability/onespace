/**
 * v5 sub-plan 1, Task 5 (phase A) — save format 3 on the server. Real Postgres,
 * real createApp (as routes.test.ts).
 *
 *  - A format 6 save (the current one, v5 sub-plan 2) is accepted and stored as sent.
 *  - Format 1, 2 and 3 saves are accepted and stored lifted to format 6
 *    (the route validates through the shared `migrate`).
 *  - A format 7 save is refused as a newer format is today: 400 invalid-save.
 *  - Every save that does not hang together (Review Focus 5) is 400
 *    invalid-save, and nothing is stored.
 *  - A conflict resolve whose base is a `save_revisions` row written before
 *    format 3 (its digest has no `buildSpentKg`) is 200: the repo reads the
 *    digest through `readDigest`, a missing field as zeros.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import v1golden from '../../src/save/fixtures/v1-golden.json';
import v2golden from '../../src/save/fixtures/v2-golden.json';
import { migrate as migrateSave } from '../../src/save/migrate';
import { PRINT_IDS_V3, type Save } from '../../src/save/schema';
import { PRINT_IDS } from '../../src/ship/recipes';
import { createApp } from '../app';
import { createSession, SESSION_COOKIE } from '../auth/session';
import type { Config } from '../config';
import { migrate } from '../migrate';
import { putSave } from './repo';
import { withTestSchema, type TestSchema } from '../test/db';
import { knownInFixture } from '../../src/save/testing/currentSave';

const ORIGIN = 'https://onespace.example';
const T0 = 1_700_000_000_000;
const DEV_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const DEV_B = 'bbbbbbbb-2222-4222-8222-222222222222';

const config: Config = {
  databaseUrl: 'postgres://unused',
  publicOrigin: ORIGIN,
  discord: { clientId: 'c', clientSecret: 's', guildId: 'g', roleId: 'r' },
  port: 8787,
  production: false,
  testLogin: false,
};

let t: TestSchema;
let clock: number;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  t = await withTestSchema();
  await migrate(t.sql);
});
afterAll(async () => {
  await t.drop();
});
beforeEach(async () => {
  await t.sql`truncate users cascade`;
  clock = T0;
  app = createApp({ config, sql: t.sql, now: () => clock, staticRoot: '/nonexistent' });
});

type Base = { saveId: string; revision: number } | null;
type User = { id: string; cookie: string };

async function mkUser(name: string): Promise<User> {
  const [u] = await t.sql<{ id: string }[]>`insert into users (discord_id, name) values (${`d:${name}`}, ${name}) returning id`;
  const token = await createSession(t.sql, u!.id, clock);
  return { id: u!.id, cookie: `${SESSION_COOKIE}=${token}` };
}

function call(method: string, path: string, u: User | null, body?: unknown) {
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (u) headers.cookie = u.cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const get = (u: User) => call('GET', '/api/save', u);
const put = (u: User, save: unknown, base: Base = null, deviceId = DEV_A) => call('PUT', '/api/save', u, { deviceId, base, save });
const resolve = (u: User, keep: 'device' | 'cloud', device: unknown, base: Base, cloud: Base, deviceId = DEV_A) =>
  call('POST', '/api/save/resolve', u, { deviceId, keep, device, base, cloud });

const headRow = async (userId: string) =>
  (await t.sql<{ save_id: string; revision: number; body: Record<string, unknown> }[]>`select save_id, revision, body from saves where user_id = ${userId}`)[0];

interface Ship3 {
  cargo: Record<string, number>;
  installed: Record<string, number>;
  parts: Record<string, number>;
  inheritedDrive: boolean;
  knownRecipes: string[];
  builds: Array<{ recipe: string; remainingS: number }>;
  [k: string]: unknown;
}
type Save3 = Record<string, unknown> & {
  format: number;
  saveId: string;
  revision: number;
  savedAt: Record<string, unknown>;
  ship: Ship3;
  actions: Array<Record<string, unknown>>;
};

const head = (s: { saveId: string; revision: number }): Base => ({ saveId: s.saveId, revision: s.revision });

/** The v2 golden save as format 3, as an older build wrote it (metal 1 810.5 kg). */
function mk3(revision = 1): Save3 {
  const s = structuredClone(v2golden) as unknown as Save3;
  s.format = 3;
  s.revision = revision;
  s.savedAt = { ...s.savedAt, playSeconds: 1_234.5 };
  s.ship = {
    ...s.ship,
    installed: { 'cargo-bay': 1, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 },
    inheritedDrive: true,
    parts: { frame: 1, circuit: 0, coil: 0 },
    knownRecipes: [...PRINT_IDS_V3],
    builds: [{ recipe: 'frame', remainingS: 30 }],
  };
  s.actions = [
    ...s.actions,
    {
      seq: 16,
      source: 'build',
      payload: { action: { kind: 'build-start', recipe: 'frame' }, result: { ok: true, partsOut: 0, kgOut: 0 } },
      wallMs: 1762894750000,
      orbitSeconds: 8990,
    },
  ];
  return s;
}

/** The same save in the current format: a CORE aboard and known, a wreck read. */
function mkCurrent(revision = 1): Save3 {
  const s = mk3(revision);
  s.format = 6;
  s.player = { ...(s.player as object), known: knownInFixture() };
  s.ship.parts = { ...s.ship.parts, core: 1, drone: 1 };
  s.ship.knownRecipes = [...PRINT_IDS];
  s.world = { ...(s.world as object), sites: [{ id: 'wreck:sys-fyss:0', marks: ['read'] }],
    drones: [{ id: 'drone:1', system: { id: 'sys-fyss', seed: 7, name: 'Fyss' }, field: 3, rock: 2, resource: 'rare', storeKg: 12.5 }],
  };
  return s;
}

const lifted = (raw: unknown): Record<string, unknown> => {
  const m = migrateSave(structuredClone(raw));
  if (!m.ok) throw new Error(`migrate refused: ${m.issues.join('; ')}`);
  return JSON.parse(JSON.stringify(m.save)) as Record<string, unknown>;
};

describe('save formats 3 and 4 on the server (plan 1 task 5, sub-plan 2)', () => {
  it('Given an empty cloud, When a format 6 save (fit, parts, a build, a build entry, a site) is PUT, Then 200 { revision }, the head is the save as sent, and GET returns it', async () => {
    const a = await mkUser('a');
    const s = mkCurrent(4);
    const res = await put(a, s, null);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revision: 4 });
    expect((await headRow(a.id))?.body).toEqual(s);
    expect(await (await get(a)).json()).toEqual({ revision: 4, save: s });
  });

  for (const [name, raw] of [
    ['format 1', v1golden],
    ['format 2', v2golden],
  ] as const) {
    it(`Given an empty cloud, When a ${name} save is PUT, Then 200 and the stored head is that save lifted to format 6 with the defaults`, async () => {
      const a = await mkUser('a');
      const res = await put(a, structuredClone(raw), null);
      expect(res.status).toBe(200);
      const body = (await headRow(a.id))?.body as Save3;
      expect(body.format).toBe(6);
      expect(body.ship.installed).toEqual({ 'cargo-bay': 0, 'tank-section': 0, 'beam-emitter': 0, printer: 0, 'jump-drive': 0 });
      expect(body.ship.inheritedDrive).toBe(true);
      expect(body.ship.builds).toEqual([]);
      expect(body.savedAt.playSeconds).toBe(0);
      expect(body).toEqual(lifted(raw));
    });
  }

  it('Given an empty cloud, When a format 3 save (an older build, a build running) is PUT, Then 200 and the stored head is that save lifted to format 6: its build kept, no CORE, no sites', async () => {
    const a = await mkUser('a');
    const s = mk3(4);
    expect((await put(a, s, null)).status).toBe(200);
    const body = (await headRow(a.id))?.body as Save3;
    expect(body.format).toBe(6);
    expect(body.ship.parts).toEqual({ frame: 1, circuit: 0, coil: 0, core: 0, drone: 0 });
    expect(body.ship.knownRecipes).not.toContain('core');
    expect(body.ship.builds).toEqual([{ recipe: 'frame', remainingS: 30 }]);
    expect((body.world as { sites: unknown }).sites).toEqual([]);
    expect(body).toEqual(lifted(s));
  });

  it('Given a stored format 6 save, When a format 7 save is PUT, Then 400 { error: "invalid-save" } and the head is unchanged', async () => {
    const a = await mkUser('a');
    const s = mkCurrent(1);
    expect((await put(a, s, null)).status).toBe(200);
    const res = await put(a, { ...mkCurrent(2), format: 7 }, head(s));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid-save' });
    expect((await headRow(a.id))?.revision).toBe(1);
  });

  const INCONSISTENT: Array<[string, (s: Save3) => void]> = [
    ['an unknown recipe in builds', (s) => (s.ship.builds = [{ recipe: 'weld', remainingS: 5 }])],
    ["installed['cargo-bay']: 3 (cap 2)", (s) => (s.ship.installed['cargo-bay'] = 3)],
    ['an inherited drive and one built', (s) => (s.ship.installed['jump-drive'] = 1)],
    ['two builds with one printer', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: 10 }, { recipe: 'coil', remainingS: 10 }])],
    ['remainingS: 61 for a FRAME', (s) => (s.ship.builds = [{ recipe: 'frame', remainingS: 61 }])],
    ['a drive installed and one in progress', (s) => {
      s.ship.inheritedDrive = false;
      s.ship.installed['jump-drive'] = 1;
      s.ship.builds = [{ recipe: 'jump-drive', remainingS: 100 }];
    }],
    ['1e305 TANK SECTIONs', (s) => (s.ship.installed['tank-section'] = 1e305)],
  ];

  for (const [name, make] of INCONSISTENT) {
    it(`Given an empty cloud, When a format 3 save with ${name} is PUT, Then 400 { error: "invalid-save" } and nothing is stored (Review Focus 5)`, async () => {
      const a = await mkUser('a');
      const s = mk3(1);
      make(s);
      const res = await put(a, s, null);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalid-save' });
      expect((await get(a)).status).toBe(404);
    });
  }

  for (const keep of ['device', 'cloud'] as const) {
    it(`Given a head stored with a save_revisions digest from before format 3 (no buildSpentKg) and a diverged format 3 device save that built a FRAME, When resolved keeping "${keep}", Then 200 and the result is a valid format 6 save`, async () => {
      const a = await mkUser('a');
      const base = structuredClone(v2golden) as unknown as Save3;
      base.revision = 5;
      const stored = await putSave(t.sql, a.id, { deviceId: DEV_A, base: null, save: base as unknown as Save });
      expect(stored.kind).toBe('stored');
      // The row as a build before format 3 wrote it.
      await t.sql`update save_revisions set digest = digest - 'buildSpentKg' where user_id = ${a.id}`;
      const [row] = await t.sql<{ digest: Record<string, unknown> }[]>`select digest from save_revisions where user_id = ${a.id} and revision = 5`;
      expect('buildSpentKg' in row!.digest).toBe(false);

      const device = mk3(6);
      device.ship.cargo.metal = 1_810.5 - 400;
      const res = await resolve(a, keep, device, head(base), head(base), DEV_B);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { revision: number; save: Save3 };
      expect(body.revision).toBe(7);
      expect(body.save.format).toBe(6);
      const m = migrateSave(body.save);
      expect(m.ok, m.ok ? '' : m.issues.join('; ')).toBe(true);
      // The device's FRAME was paid for, not lost: keeping the cloud, its metal is untouched.
      if (keep === 'cloud') expect(body.save.ship.cargo.metal).toBe(1_810.5);
    });
  }
});

// -----------------------------------------------------------------------------
// Task 5 review, M2: a stored base digest that is not a digest is no base.

describe('resolve against a corrupt save_revisions digest (Task 5 review, M2)', () => {
  it('Given a head whose save_revisions digest is {} and a diverged device save with more tank loss and more emergencies, When resolved keeping "cloud", Then 200 and the cloud save is not charged the device’s whole loss or its emergencies', async () => {
    const a = await mkUser('a');
    const base = structuredClone(v2golden) as unknown as Save3;
    base.revision = 5;
    const stored = await putSave(t.sql, a.id, { deviceId: DEV_A, base: null, save: base as unknown as Save });
    expect(stored.kind).toBe('stored');
    await t.sql`update save_revisions set digest = '{}'::jsonb where user_id = ${a.id}`;

    const device = mk3(6);
    (device.ship as unknown as { propellant: { capacityLossFrac: number } }).propellant.capacityLossFrac = 0.5;
    (device.ship as unknown as { emergencyTimesUsed: number }).emergencyTimesUsed = 3;
    const res = await resolve(a, 'cloud', device, head(base), head(base), DEV_B);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { save: Save3 };
    const ship = body.save.ship as unknown as { propellant: { capacityLossFrac: number }; emergencyTimesUsed: number };
    expect(ship.propellant.capacityLossFrac).toBe(0.1);
    expect(ship.emergencyTimesUsed).toBe(1);
  });
});
