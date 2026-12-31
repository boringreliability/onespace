/**
 * Migration: the only door a stored save comes through (v4 sub-plan 3; the
 * first real upgrade, format 1 → 2: sub-plan 6; format 2 → 3: v5 sub-plan 1; 3 → 4: v5
 * sub-plan 2; 4 → 5: v5 sub-plan 3; 5 → 6: v5 sub-plan 4).
 *
 * Two rules, both silent when broken:
 *  - `migrate` never throws. A bad save on boot is a message, not a crash.
 *  - Nothing is swallowed. An unknown or broken save comes back as an error and
 *    the raw input is left untouched, so the caller can keep it
 *    (`onespace.save.corrupt.<wallMs>`).
 *
 * The order, for a save that claims format F:
 *  1. F above CURRENT_FORMAT → `newer-build`; F below OLDEST_FORMAT →
 *     `unknown-format`. Nothing inside is read.
 *  2. The raw body is checked against F's OWN schema (`SCHEMAS[F]`), not the
 *     current one. So a format-1 save that holds a format-2 action or field is
 *     refused here, before any lift could make it look valid.
 *  3. The checked raw body is lifted one format at a time by `UPGRADES[F]`,
 *     `UPGRADES[F + 1]`, … up to CURRENT_FORMAT. A step builds a new object (it
 *     never writes into its input) and changes only what its format changed.
 *  4. The lifted body is parsed with the current schema (`SaveV6Schema`); that
 *     is what comes back. Parsed once from the raw values, so a quaternion is
 *     normalised once, as it always was. A failure here is an upgrade step
 *     that produced a bad save: `invalid`. (A save already in the current
 *     format has no step 3, and its step-2 parse is step 4.)
 *
 * FORMAT RULE (R4, see schema.ts): a released format is frozen; ANY change to
 * the shape, an added optional field included, requires a new format number,
 * a new schema in SCHEMAS and an `UPGRADES` step. So a save that claims a
 * format this build knows and fails step 2 ONLY because of keys this build
 * does not know was written by a newer build: `newer-build`, not `invalid`, so
 * the game can say why it fell back instead of guessing. Anything else wrong
 * with it (a bad value, an unknown enum member or action kind) is `invalid`.
 */

import type { z } from 'zod';

import { knownFromLog } from '@/gen/knowledge';
import { PRINT_IDS } from '@/ship/recipes';
import { THING_IDS } from '@/ship/shipStats';
import {
  CURRENT_FORMAT,
  LogSchema,
  PART_IDS_V3,
  PRINT_IDS_V3,
  SaveV1Schema,
  SaveV2Schema,
  SaveV3Schema,
  SaveV4Schema,
  SaveV5Schema,
  SaveV6Schema,
  type Save,
} from './schema';

export type MigrateResult =
  | { ok: true; save: Save; migratedFrom: number }
  | { ok: false; reason: 'unknown-format' | 'newer-build' | 'invalid'; issues: string[] };

type Raw = Record<string, unknown>;

/**
 * The schema each readable format is checked against BEFORE it is lifted
 * (step 2). The entry for CURRENT_FORMAT must be SaveV6Schema (migrate.ts
 * returns its output as a `Save`).
 */
const SCHEMAS: Readonly<Record<number, z.ZodType>> = {
  1: SaveV1Schema,
  2: SaveV2Schema,
  3: SaveV3Schema,
  4: SaveV4Schema,
  5: SaveV5Schema,
  6: SaveV6Schema,
};

/** `{ id: 0 }` for every id, a fresh object each call. */
const zeros = (ids: readonly string[]): Record<string, number> => Object.fromEntries(ids.map((id) => [id, 0]));

/**
 * `UPGRADES[n]` lifts a format-n save, already checked against `SCHEMAS[n]`,
 * to format n + 1. It returns a new object and never writes into its input.
 */
const UPGRADES: Readonly<Record<number, (raw: Raw) => Raw>> = {
  /**
   * 1 → 2 (sub-plan 6): the beam's resource is new; a format-1 game mined ice
   * by default, so it gets 'ice'. Nothing else changes — no action in the old
   * log is rewritten (format 1 has no `jettison`, and every format-1 action
   * means the same in format 2).
   */
  1: (raw) => ({ ...raw, format: 2, ship: { ...(raw.ship as Raw), beamResource: 'ice' } }),
  /**
   * 2 → 3 (v5 sub-plan 1): a v4 ship as it was — the play clock at 0,
   * nothing installed, the drive inherited (the whole chart, as v4 flew), no
   * parts, every printable recipe known (in table order), nothing building.
   * Nothing else changes: no action is rewritten, a checkpoint gets no
   * `build` field (absent = zero). A pure function of the save (D54e): no
   * wall clock, nothing random.
   */
  2: (raw) => ({
    ...raw,
    format: 3,
    savedAt: { ...(raw.savedAt as Raw), playSeconds: 0 },
    ship: {
      ...(raw.ship as Raw),
      installed: zeros(THING_IDS),
      inheritedDrive: true,
      parts: zeros(PART_IDS_V3),
      knownRecipes: [...PRINT_IDS_V3],
      builds: [],
    },
  }),
  /**
   * 3 → 4 (v5 sub-plan 2): no CORE aboard and none known (an outpost teaches
   * it), no site visited. A drive owned or in a printer stays as it is, and
   * so does every recipe known. No action is rewritten: a build of the drive
   * without `prices: 2` reads as paid at format 3's price (recipes.ts
   * `paidCost`). A checkpoint's build nets get the new ids at zero.
   */
  3: (raw) => ({
    ...raw,
    format: 4,
    ship: { ...(raw.ship as Raw), parts: { ...((raw.ship as Raw).parts as Raw), core: 0 } },
    world: { ...(raw.world as Raw), sites: [] },
    actions: (raw.actions as Raw[]).map((a) => {
      const payload = a.payload as Raw;
      const build = payload.build as Raw | undefined;
      if (a.source !== 'checkpoint' || !build) return a;
      return {
        ...a,
        payload: {
          ...payload,
          build: {
            ...build,
            partsNet: { ...(build.partsNet as Raw), core: 0 },
            buildingNet: { ...(build.buildingNet as Raw), core: 0 },
          },
        },
      };
    }),
  }),
  /**
   * 4 → 5 (v5 sub-plan 3): what the drone has seen is what its logbook
   * remembers — arrivals, scanned worlds, landings — and the system it is in.
   */
  4: (raw) => {
    const player = raw.player as Raw & { system: { id: string } };
    const { entries } = raw.log as { entries: Array<{ key: string; kind: string }> };
    return { ...raw, format: 5, player: { ...player, known: knownFromLog(entries, player.system.id) } };
  },
  /**
   * 5 → 6 (v5 sub-plan 4): no mine drone anywhere, and the recipe is known, as
   * in a new game. The new part and recipe stand at zero wherever a log counts
   * them (`liftEntry5`).
   */
  5: (raw) => {
    const ship = raw.ship as Raw & { knownRecipes: string[] };
    return {
      ...raw,
      format: 6,
      ship: { ...ship, parts: { ...(ship.parts as Raw), drone: 0 }, knownRecipes: PRINT_IDS.filter((id) => id === 'drone' || ship.knownRecipes.includes(id)) },
      world: { ...(raw.world as Raw), drones: [] },
      actions: (raw.actions as Raw[]).map((a) => liftEntry5(a) as Raw),
    };
  },
};

/**
 * One action entry of format 4 or 5 as format 6 writes it: the counts per part
 * and recipe get the new id at zero. Anything else comes back as it is. The WAL
 * asks too: its entries carry no format, and one written just before an update
 * (parts out of a wreck) must not be lost for want of a zero.
 */
export function liftEntry5(e: unknown): unknown {
  if (!isRecord(e) || !isRecord(e.payload)) return e;
  const p = e.payload;
  const withDrone = (counts: unknown): unknown => (isRecord(counts) && !Object.hasOwn(counts, 'drone') ? { ...counts, drone: 0 } : counts);
  if (e.source === 'site') return { ...e, payload: { ...p, partsIn: withDrone(p.partsIn) } };
  if (e.source === 'checkpoint' && isRecord(p.build)) {
    return { ...e, payload: { ...p, build: { ...p.build, partsNet: withDrone(p.build.partsNet), buildingNet: withDrone(p.build.buildingNet) } } };
  }
  return e;
}

/** The oldest format we can read. */
const OLDEST_FORMAT = 1;

function isRecord(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `<dotted.path>: <message>`; the root is `(root)`. */
function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.length ? i.path.map(String).join('.') : '(root)'}: ${i.message}`);
}

export function migrate(raw: unknown): MigrateResult {
  try {
    if (!isRecord(raw)) return { ok: false, reason: 'invalid', issues: ['(root): not an object'] };

    // 1. The number alone decides whether this build can read it at all.
    const format = raw.format;
    if (typeof format !== 'number' || !Number.isInteger(format)) {
      return { ok: false, reason: 'invalid', issues: ['format: missing or not an integer'] };
    }
    if (format > CURRENT_FORMAT) {
      return {
        ok: false,
        reason: 'newer-build',
        issues: [`format: format ${format} is newer than this build reads (${CURRENT_FORMAT})`],
      };
    }
    const own = SCHEMAS[format];
    if (format < OLDEST_FORMAT || !own) {
      return { ok: false, reason: 'unknown-format', issues: [`format: unknown format ${format}`] };
    }

    // 2. Checked as what it claims to be. Zod builds a new object; `raw` is never written to.
    const checked = own.safeParse(raw);
    if (!checked.success) {
      const onlyExtraKeys = checked.error.issues.every((i) => i.code === 'unrecognized_keys');
      return { ok: false, reason: onlyExtraKeys ? 'newer-build' : 'invalid', issues: describeIssues(checked.error) };
    }
    // Already current: SCHEMAS[CURRENT_FORMAT] is SaveV6Schema, so this IS step 4.
    if (format === CURRENT_FORMAT) return { ok: true, save: checked.data as Save, migratedFrom: format };

    // 3. Lifted from the raw values (each step copies; `raw` stays as it was).
    let data: Raw = raw;
    for (let v = format; v < CURRENT_FORMAT; v++) {
      const step = UPGRADES[v];
      if (!step) return { ok: false, reason: 'unknown-format', issues: [`format: no upgrade from ${v}`] };
      data = step(data);
    }

    // 4. Parsed once as the current format.
    const parsed = SaveV6Schema.safeParse(data);
    if (!parsed.success) return { ok: false, reason: 'invalid', issues: describeIssues(parsed.error) };
    return { ok: true, save: parsed.data, migratedFrom: format };
  } catch (e) {
    return { ok: false, reason: 'invalid', issues: [`(root): ${e instanceof Error ? e.message : String(e)}`] };
  }
}

/**
 * Import the pre-save logbook (`onespace.log.v1`: `{version: 1, time, entries}`)
 * once, into the first save. Entries are checked against the save's own
 * LogEntrySchema, so the two cannot drift. Returns null for anything that is
 * not a readable v1 log, one bad entry included — the caller keeps the old key
 * as a backup, so null loses nothing. `ctx` is where and when the import
 * happens; the legacy entries already carry their own system and time.
 */
export function legacyLogToV1(
  legacy: unknown,
  ctx: {
    universeId: string;
    /** As `player.system`; the position is any readable triple (not read here). */
    system: { id: string; seed: number; name: string; positionLy: readonly number[] };
    now: { wallMs: number; orbitSeconds: number };
  },
): Save['log'] | null {
  void ctx;
  try {
    if (!isRecord(legacy) || legacy.version !== 1 || !Array.isArray(legacy.entries)) return null;
    // ShipLog.load read a missing or non-numeric time as 0.
    const time = typeof legacy.time === 'number' ? legacy.time : 0;
    const log = LogSchema.safeParse({ time, entries: legacy.entries });
    return log.success ? log.data : null;
  } catch {
    return null;
  }
}
