/**
 * The save format (v4 sub-plan 3; format 2: sub-plan 6).
 *
 * A seeded universe regenerates everything except what the player did, so this
 * is the one record that cannot be rebuilt — and the one that arrives from
 * outside the program (storage, an old build, a hand-edited file). Every schema
 * here is therefore a whitelist: `strictObject` everywhere, every number finite
 * (Zod 4's `z.number()` rejects NaN and ±Infinity), amounts never negative.
 *
 * Player and world are separate (P2); both clocks ride on everything that
 * happens (P5); the action log is append-only and its payload is checked
 * against its source (P3). Quaternions are normalised after parsing, so a save
 * that drifted off unit length loads as the same rotation.
 *
 * FORMAT RULE (R4): a released format is frozen. ANY change to the shape — a
 * renamed or removed field, a new enum value, a new action kind or source,
 * even an added OPTIONAL field — needs a new format number (CURRENT_FORMAT +
 * 1), a new save schema here, and an explicit step in migrate.ts `UPGRADES`;
 * the old schema stays exactly as it was. `migrate` checks a stored save
 * against the schema of the format it CLAIMS before it lifts it, so:
 *  - a save that claims a known format and fails ONLY because of unknown keys
 *    can only have been written by a build that knows more fields than this
 *    one: `newer-build`, not `invalid`;
 *  - a field or action of a newer format never gets in by way of a save that
 *    claims an older one (a format-1 save with a `jettison` is `invalid`).
 *
 * Formats:
 *  - 1 (`SaveV1Schema`, sub-plan 3): read only by `migrate`, before the lift.
 *  - 2 (`SaveV2Schema`, sub-plan 6): format 1 plus the cargo action
 *    `jettison` (one resource, kg) and `ship.beamResource` (the resource the
 *    mining beam takes). Read only by `migrate`, before the lift.
 *  - 6 (`SaveV6Schema`, CURRENT, v5 sub-plan 4): format 5 plus `world.drones`
 *    (the mine drones at work, ship/drone.ts), the part and recipe `drone` and
 *    the journal source `drone`. `Save` is format 6 — what the rest of the code
 *    means by "a save".
 *  - 5 (`SaveV5Schema`, v5 sub-plan 3; read only by `migrate`): format 4 plus
 *    `player.known`, what the drone has seen (gen/knowledge.ts). The action
 *    entries are format 4's, unchanged.
 *  - 4 (`SaveV4Schema`, v5 sub-plan 2; read only by `migrate`): format 3 plus the part and
 *    recipe `core`, `world.sites`, the journal source `site` and the stamp
 *    `prices: 2` on a build paid at a price that has changed since format 3.
 *  - 3 (`SaveV3Schema`, v5 sub-plan 1; read only by `migrate`): format 2 plus
 *    `savedAt.playSeconds` and, in `ship`, `installed`, `inheritedDrive`,
 *    `parts`, `knownRecipes` and `builds`; the journal source `build`
 *    (BuildAction / BuildResult) and the checkpoint's optional `build` nets.
 *    The objects format 3 brought in are CLOSED (`closed`): an
 *    unknown key in them is `invalid`, not a newer build's field, and so is
 *    a ship that does not hang together (consistency.ts).
 *
 * The "Mirrors X" schemas are held to their runtime types by
 * schemaDrift.test.ts (type level in `tsc`, and real outputs at runtime).
 */

// A namespace import, not `import { z }`: the `z` object drags in every Zod
// locale (~260 kB minified); `* as z` lets the bundler drop them.
import * as z from 'zod';

import { FIELDS_PER_BELT } from '@/gen/belt';
import { SITE_ID, SITE_MARKS } from '@/gen/siteIds';
import { DRONE_ID } from '@/ship/drone';
import { MAX_DRONES, PART_IDS, PRINT_IDS } from '@/ship/recipes';
import { THING_IDS } from '@/ship/shipStats';
import { shipConsistencyIssues } from './consistency';

export const CURRENT_FORMAT = 6;

// --- primitives --------------------------------------------------------------

/** Finite: z.number() in Zod 4 already refuses NaN and ±Infinity. */
const num = z.number();
/** An amount (kg, distance, fraction): finite and ≥ 0. */
const amount = z.number().min(0);
/** A count or a sequence number. */
const count = z.number().int().min(0);

const vec3 = z.tuple([num, num, num]);

type Quat = [number, number, number, number];

/** Below this a quaternion has no direction to normalise to. */
const QUAT_MIN_LENGTH = 1e-9;

const quatLength = (q: readonly number[]): number => Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!);

/**
 * Unit length within a few ulp: already normalised, returned exactly as given.
 * Dividing such a quaternion by its length again moves its last bit in about a
 * third of orientations, so parsing a parsed save would not give the same save
 * (plan 6 review fix I-1: SyncClient re-migrates migrated bodies and compares
 * them bitwise; a moved bit was a false conflict). What is valid is unchanged —
 * only the refine below decides that.
 */
const QUAT_UNIT_TOLERANCE = 4 * Number.EPSILON;

/**
 * Valid: a length that is finite and above QUAT_MIN_LENGTH. Plan 6, open
 * choice 4: finite components can still overflow `hypot` (four of 9e307 give
 * Infinity). Such a quaternion is refused on the FIRST parse; it used to pass
 * here, be divided by Infinity into zeros, and be refused only when that result
 * was parsed again. It is not rescued by scaling before `hypot`: an orientation
 * no build writes is invalid. A large but finite length (1e150 ×4, MAX_VALUE
 * alone) stays valid and is normalised as before.
 */
const quaternion = z
  .tuple([num, num, num, num])
  .refine(
    (q) => {
      const l = quatLength(q);
      return Number.isFinite(l) && l > QUAT_MIN_LENGTH;
    },
    {
      error: (iss) =>
        Array.isArray(iss.input) && !Number.isFinite(quatLength(iss.input as number[]))
          ? 'quaternion length overflows'
          : 'quaternion has (near) zero length',
    },
  )
  .transform((q): Quat => {
    const l = quatLength(q);
    // Idempotent: parse(parse(x)) === parse(x), bit for bit (shared by client and server).
    if (Math.abs(l - 1) <= QUAT_UNIT_TOLERANCE) return [q[0], q[1], q[2], q[3]];
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  });

export const ResourceSchema = z.enum(['ice', 'metal', 'silicate', 'rare']);

/** Record<Resource, T> as a closed object: all four keys, nothing else. */
function perResource<T extends z.ZodType>(value: T) {
  return z.strictObject({ ice: value, metal: value, silicate: value, rare: value });
}

/** `${galaxy.id}:v1`, galaxy id `gx-<seed base36>`. */
const universeId = z.string().regex(/^gx-[0-9a-z]+:v1$/, 'expected gx-<base36>:v1');

const clocks = { wallMs: num, orbitSeconds: num };

/**
 * R25 I1: an asteroid id, exactly as the generator makes it (src/gen/belt.ts
 * fieldSpec): `ast:<systemId>:<field>:<n>`. A whitelist: an id is a key into
 * depletion maps, so "__proto__" and every other name must stay out.
 */
export const ASTEROID_ID = /^ast:[^:\s]+:\d+:\d+$/;
const asteroidId = z.string().regex(ASTEROID_ID, 'expected ast:<system>:<field>:<n>');

/**
 * A record keyed by asteroid id. Zod's record silently DROPS an own
 * "__proto__" key instead of failing it, so every raw key is checked first:
 * a hostile key rejects the whole entry, it is not quietly ignored.
 */
function asteroidRecord<T extends z.ZodType>(value: T) {
  return z
    .unknown()
    .refine(
      (raw) => !!raw && typeof raw === 'object' && Object.keys(raw).every((k) => ASTEROID_ID.test(k)),
      { message: 'expected asteroid ids as keys' },
    )
    .pipe(z.record(asteroidId, value));
}

// --- log and world -----------------------------------------------------------

/** Mirrors `LogEntry` (src/game/Log.ts). */
export const LogEntrySchema = z.strictObject({
  key: z.string().min(1),
  kind: z.enum(['arrival', 'world', 'landing', 'contact', 'note']),
  at: amount,
  system: z.string(),
  title: z.string(),
  /** `LogEntry.body` is `readonly string[]`; the schema must accept it as-is (schemaDrift.test.ts). */
  body: z.array(z.string()).readonly(),
  visits: z.number().int().min(1),
});

export const LogSchema = z.strictObject({
  time: amount,
  entries: z.array(LogEntrySchema),
});

/** Mirrors `MinedEntry` (src/game/worldState.ts). */
export const MinedEntrySchema = z.strictObject({
  id: asteroidId,
  by: z.literal('local'),
  resource: ResourceSchema,
  kg: amount,
  ...clocks,
});

// --- action payloads ---------------------------------------------------------

/** Mirrors `PropellantAction` (src/ship/travelCost.ts). */
const PropellantActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cruise-spool') }),
  z.strictObject({ kind: z.literal('cruise-leg'), distanceKm: amount }),
  z.strictObject({ kind: z.literal('jump'), distanceLy: amount }),
  z.strictObject({ kind: z.literal('cannibalize'), part: z.literal('tank'), timesUsed: count.optional() }),
  z.strictObject({ kind: z.literal('beacon') }),
  z.strictObject({ kind: z.literal('jump-refund'), kg: amount }),
  z.strictObject({ kind: z.literal('spool-refund'), kg: amount }),
]);

/** The cargo actions of format 1. Frozen (R4). */
const CARGO_ACTIONS_V1 = [
  z.strictObject({ kind: z.literal('mine'), asteroidId, resource: ResourceSchema, kg: amount }),
  z.strictObject({ kind: z.literal('refine') }),
  z.strictObject({ kind: z.literal('repair') }),
  z.strictObject({ kind: z.literal('jettison-all') }),
  z.strictObject({ kind: z.literal('cannibalize-cargo') }),
] as const;

/** Format 1's `CargoAction` (read only by `migrate`, before its lift). */
const CargoActionSchemaV1 = z.discriminatedUnion('kind', [...CARGO_ACTIONS_V1]);

/**
 * Mirrors `CargoAction` (src/ship/cargo.ts). Format 2: format 1's actions plus
 * `jettison` of one resource; `kg` is what was ASKED for, `result.kgOut` what
 * really left the hold.
 */
const CargoActionSchema = z.discriminatedUnion('kind', [
  ...CARGO_ACTIONS_V1,
  z.strictObject({ kind: z.literal('jettison'), resource: ResourceSchema, kg: amount }),
]);

/** Mirrors `CargoResult` (src/ship/cargo.ts). */
const CargoResultSchema = z.strictObject({
  ok: z.boolean(),
  kgIn: amount,
  kgOut: amount,
  fuelKg: amount,
  restoredFrac: amount,
  reason: z
    .enum([
      'hold-full',
      'nothing-to-refine',
      'tank-full',
      'insufficient',
      'nothing-to-repair',
      'empty',
      'not-empty',
      'no-tank',
      'invalid',
    ])
    .optional(),
});

/** One action entry: the payload is whatever its source announced, checked per source. */
function entry<S extends string, P extends z.ZodType>(source: S, payload: P) {
  return z.strictObject({ seq: z.number().int().min(1), source: z.literal(source), payload, ...clocks });
}

/** The entries every format has, over one format's cargo actions. Frozen (R4). */
function sharedEntries<C extends z.ZodType>(cargoAction: C) {
  return [
    /** `propellant:action`. */
    /** R7: `tankDeltaKg` is signed — negative for a spend, positive for a refund or a gain. */
    entry('propellant', z.strictObject({ action: PropellantActionSchema, ok: z.boolean(), kg: amount, tankDeltaKg: num })),
    /** `cargo:action` (only `result.ok` is logged). */
    entry('cargo', z.strictObject({ action: cargoAction, result: CargoResultSchema })),
    /** `emergency:used`. */
    entry(
      'emergency',
      z.strictObject({
        kind: z.enum(['cannibalize', 'cannibalize-cargo', 'beacon']),
        timesUsed: count.optional(),
      }),
    ),
    /** `WorldState.recordMined` (P2: who mined it). */
    entry(
      'mined',
      z.strictObject({ id: asteroidId, by: z.literal('local'), resource: ResourceSchema, kg: amount }),
    ),
    /** Unannounced burns, aggregated once per save so the tank's books balance. */
    entry('thrust', z.strictObject({ kg: amount })),
  ] as const;
}

/**
 * The checkpoint's fields in formats 1 and 2 (frozen, R4). The oldest
 * entries, compacted (MAX_ACTIONS). R8: it carries the NET effect of
 * everything it absorbed, so replaying [checkpoint, …rest] recomputes the same
 * ship as replaying the full log (src/save/replay.ts).
 */
const CHECKPOINT_FIELDS = {
  upToSeq: count,
  /** Signed change to the tank's mass. */
  tankNetKg: num,
  /** Signed change to the capacity loss (cannibalizations up, repairs down). */
  capacityLossNetFrac: num,
  /** Signed change to the hold, per resource. */
  cargoNetKg: perResource(num),
  /** Depletion added, per asteroid id. */
  minedByAsteroid: asteroidRecord(perResource(amount)),
  emergency: z.strictObject({ cannibalize: count, cannibalizeCargo: count, beacon: count }),
  /** The latest cannibalization's timesUsed in what was folded (carried over). */
  lastCannibalizeTimesUsed: count,
};

/**
 * The action entry union of formats 1 and 2, over one format's cargo actions;
 * every other source is the same in both.
 */
function actionEntrySchema<C extends z.ZodType>(cargoAction: C) {
  return z.discriminatedUnion('source', [
    ...sharedEntries(cargoAction),
    entry('checkpoint', z.strictObject(CHECKPOINT_FIELDS)),
  ]);
}

/** Format 1's action entries (read only by `migrate`, before its lift). */
const ActionEntrySchemaV1 = actionEntrySchema(CargoActionSchemaV1);

/** Format 2's action entries (read only by `migrate`, before its lift). Frozen (R4). */
const ActionEntrySchemaV2 = actionEntrySchema(CargoActionSchema);

// --- format 3: the ship's fit, parts and builds (v5 sub-plan 1) ---------------

/**
 * A closed object: an own key outside its shape — "__proto__" included — is a
 * bad VALUE, not a newer build's field. Zod's strict object reports such a key
 * as `unrecognized_keys`, which `migrate` reads as `newer-build` (R4); the
 * objects format 3 brought in are whitelists of ids and are checked here
 * first, so an unknown key in them is `invalid`. Also refuses what is not a
 * plain object (an array, null) before the shape is read.
 */
function closed<T extends z.ZodObject>(obj: T) {
  const keys = new Set(Object.keys(obj.shape));
  return z
    .custom<z.input<T>>(
      (raw) =>
        typeof raw === 'object' && raw !== null && !Array.isArray(raw) && Object.keys(raw).every((k) => keys.has(k)),
      { error: () => `expected an object with only the keys ${[...keys].join(', ')}` },
    )
    .pipe(obj as unknown as z.ZodType<z.output<T>, z.input<T>>);
}

/** Record<K, T> over a fixed id list: every id, nothing else, as a closed object. */
function closedRecord<K extends string, T extends z.ZodType>(ids: readonly K[], value: T) {
  const shape = Object.fromEntries(ids.map((id) => [id, value])) as Record<K, T>;
  return closed(z.strictObject(shape));
}

/**
 * A discriminated union whose options are closed objects (see `closed`): an
 * unknown key beside a known discriminator value is `invalid`. An unknown
 * value is left to the union (an invalid value, too).
 */
function closedUnion<U extends z.ZodType & { readonly options: readonly z.ZodObject[] }>(union: U, discriminator: string) {
  const keysOf = new Map<unknown, Set<string>>();
  for (const o of union.options) {
    const lit = o.shape[discriminator] as z.ZodLiteral;
    for (const v of lit.values) keysOf.set(v, new Set(Object.keys(o.shape)));
  }
  return z
    .custom<z.input<U>>(
      (raw) => {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
        const keys = keysOf.get((raw as Record<string, unknown>)[discriminator]);
        return !keys || Object.keys(raw).every((k) => keys.has(k));
      },
      { error: () => 'expected a known action with only its own keys' },
    )
    .pipe(union as unknown as z.ZodType<z.output<U>, z.input<U>>);
}

export const PrintIdSchema = z.enum(PRINT_IDS);
export const PartIdSchema = z.enum(PART_IDS);

/** Format 3's ids, spelled out: the live lists grow, a released format does not (R4). */
export const PART_IDS_V3 = ['frame', 'circuit', 'coil'] as const;
export const PRINT_IDS_V3 = [...PART_IDS_V3, 'cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'] as const;
const THING_IDS_V3 = ['cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'] as const;
const PrintIdSchemaV3 = z.enum(PRINT_IDS_V3);

/** Formats 4 and 5's ids, spelled out for the same reason. */
const PART_IDS_V4 = ['frame', 'circuit', 'coil', 'core'] as const;
const PRINT_IDS_V4 = [...PART_IDS_V4, 'cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'] as const;
const PrintIdSchemaV4 = z.enum(PRINT_IDS_V4);

/** An integer of either sign (a checkpoint's net count). */
const signedCount = z.number().int();

/** Format 3's `BuildAction`. Frozen (R4). */
const BuildActionUnionV3 = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('build-start'), recipe: PrintIdSchemaV3 }),
  z.strictObject({ kind: z.literal('build-finish'), recipe: PrintIdSchemaV3 }),
  z.strictObject({ kind: z.literal('jettison-part'), part: z.enum(PART_IDS_V3), count: z.number().int().min(1) }),
]);

/** Formats 4 and 5's `BuildAction`. Frozen (R4). */
const BuildActionUnionV4 = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('build-start'), recipe: PrintIdSchemaV4, prices: z.literal(2).optional() }),
  z.strictObject({ kind: z.literal('build-finish'), recipe: PrintIdSchemaV4 }),
  z.strictObject({ kind: z.literal('jettison-part'), part: z.enum(PART_IDS_V4), count: z.number().int().min(1) }),
]);

/** Mirrors `BuildAction` (src/ship/cargo.ts). `count` is a whole number ≥ 1 (cargo.ts refuses anything else). */
const BuildActionUnion = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('build-start'), recipe: PrintIdSchema, prices: z.literal(2).optional() }),
  z.strictObject({ kind: z.literal('build-finish'), recipe: PrintIdSchema }),
  z.strictObject({ kind: z.literal('jettison-part'), part: PartIdSchema, count: z.number().int().min(1) }),
]);

/** Mirrors `BuildResult` (src/ship/cargo.ts). */
const BuildResultSchema = closed(
  z.strictObject({
    ok: z.boolean(),
    partsOut: count,
    kgOut: amount,
    reason: z.enum(['unknown', 'insufficient', 'hold-full', 'empty', 'invalid']).optional(),
  }),
);

/**
 * A checkpoint's net effect on building (OPTIONAL: absent = all zero, so a
 * format 2 checkpoint is lifted unchanged). Signed counts per part, thing and
 * print id; raw kg paid into builds per resource (≥ 0).
 */
function checkpointBuild<P extends string, T extends string, R extends string>(parts: readonly P[], things: readonly T[], prints: readonly R[]) {
  return closed(
    z.strictObject({
      partsNet: closedRecord(parts, signedCount),
      installedNet: closedRecord(things, signedCount),
      buildingNet: closedRecord(prints, signedCount),
      spentKg: closedRecord(['ice', 'metal', 'silicate', 'rare'] as const, amount),
    }),
  );
}

/** Format 3's action entries (read only by `migrate`, before its lift). Frozen (R4). */
const ActionEntrySchemaV3 = z.discriminatedUnion('source', [
  ...sharedEntries(CargoActionSchema),
  entry(
    'checkpoint',
    z.strictObject({ ...CHECKPOINT_FIELDS, build: checkpointBuild(PART_IDS_V3, THING_IDS_V3, PRINT_IDS_V3).optional() }),
  ),
  entry('build', closed(z.strictObject({ action: closedUnion(BuildActionUnionV3, 'kind'), result: BuildResultSchema }))),
]);

// --- format 4: sites and the CORE (v5 sub-plan 2) -----------------------------

const siteIdSchema = z.string().regex(SITE_ID, 'expected wreck|outpost:<system>:<n>');
const SiteMarkSchema = z.enum(SITE_MARKS);

/** Mirrors `SiteRecord` (src/game/worldState.ts). */
const SiteRecordSchema = closed(
  z.strictObject({
    id: siteIdSchema,
    marks: z
      .array(SiteMarkSchema)
      .min(1)
      .readonly()
      .refine((m) => new Set(m).size === m.length, { message: 'a site mark is there twice' }),
  }),
);

/** Formats 4 and 5's `SiteAction`. Frozen (R4). */
const SiteActionSchemaV4 = closed(
  z.strictObject({
    site: siteIdSchema,
    mark: SiteMarkSchema,
    partsIn: closedRecord(PART_IDS_V4, count),
    teaches: PrintIdSchemaV4.nullable(),
  }),
);

/** Formats 4 and 5's action entries (read only by `migrate`, before its lift). Frozen (R4). */
const ActionEntrySchemaV4 = z.discriminatedUnion('source', [
  ...sharedEntries(CargoActionSchema),
  entry(
    'checkpoint',
    z.strictObject({ ...CHECKPOINT_FIELDS, build: checkpointBuild(PART_IDS_V4, THING_IDS_V3, PRINT_IDS_V4).optional() }),
  ),
  entry('build', closed(z.strictObject({ action: closedUnion(BuildActionUnionV4, 'kind'), result: BuildResultSchema }))),
  entry('site', SiteActionSchemaV4),
]);

// --- format 6: the mine drones (v5 sub-plan 4) --------------------------------

/** Mirrors `DroneRecord` (src/ship/drone.ts). */
const DroneRecordSchema = closed(
  z.strictObject({
    id: z.string().regex(DRONE_ID, 'expected drone:<1-4>'),
    system: closed(z.strictObject({ id: z.string().min(1), seed: count, name: z.string() })),
    field: count.max(FIELDS_PER_BELT - 1),
    rock: count,
    resource: ResourceSchema,
    storeKg: amount,
  }),
);

/** Mirrors `DroneAction` (src/ship/drone.ts). */
const DroneActionSchema = closed(
  z.strictObject({
    act: z.enum(['place', 'haul', 'pack', 'work']),
    drone: DroneRecordSchema,
    mined: z.array(closed(z.strictObject({ id: asteroidId, kg: amount }))).readonly(),
    kg: amount,
  }),
);

/** Mirrors `SiteAction` (src/gen/siteIds.ts). */
const SiteActionSchema = closed(
  z.strictObject({
    site: siteIdSchema,
    mark: SiteMarkSchema,
    partsIn: closedRecord(PART_IDS, count),
    teaches: PrintIdSchema.nullable(),
  }),
);

/** The current format's action entries: the save, the WAL and the journal. */
export const ActionEntrySchema = z.discriminatedUnion('source', [
  ...sharedEntries(CargoActionSchema),
  entry('checkpoint', z.strictObject({ ...CHECKPOINT_FIELDS, build: checkpointBuild(PART_IDS, THING_IDS, PRINT_IDS).optional() })),
  /** `build:action` (only `result.ok` is logged). */
  entry('build', closed(z.strictObject({ action: closedUnion(BuildActionUnion, 'kind'), result: BuildResultSchema }))),
  /** `site:action`. */
  entry('site', SiteActionSchema),
  /** `drone:action`. */
  entry('drone', DroneActionSchema),
]);

/** Every source an action entry of this build can have (the WAL's test for a newer build's entry). */
export const ACTION_SOURCES: readonly string[] = Object.freeze(ActionEntrySchema.options.map((o) => o.shape.source.value));

const kindsOf = (options: readonly z.ZodObject[]): readonly string[] =>
  Object.freeze(options.flatMap((o) => [...(o.shape.kind as z.ZodLiteral).values].map(String)));

/** Every `payload.action.kind` this build knows, per source that has one. */
export const ACTION_KINDS: Readonly<Record<'propellant' | 'cargo' | 'build', readonly string[]>> = Object.freeze({
  propellant: kindsOf(PropellantActionSchema.options),
  cargo: kindsOf(CargoActionSchema.options),
  build: kindsOf(BuildActionUnion.options),
});

export type ActionEntry = z.infer<typeof ActionEntrySchema>;

// --- the save ----------------------------------------------------------------

// The parts formats 1 and 2 share. Shared by reference, so they cannot drift
// apart; a part that changes in a later format gets its own copy there (R4).

const savedAt = z.strictObject(clocks);

const PlayerSchema = z.strictObject({
  system: z.strictObject({
    id: z.string().min(1),
    seed: count,
    name: z.string(),
    positionLy: vec3,
  }),
  parentId: z.string().min(1).nullable(),
  flight: z.strictObject({
    position: vec3,
    velocity: vec3,
    orientation: quaternion,
    grounded: z.boolean(),
    flightAssist: z.boolean(),
  }),
});

const PropellantStateSchema = z.strictObject({ massKg: amount, capacityLossFrac: z.number().min(0).max(1) });

const WorldSchema = z.strictObject({ universeId, entries: z.array(MinedEntrySchema) });

/** The save's world must be of the save's own universe. */
const inOwnUniverse = (s: { universeId: string; world: { universeId: string } }): boolean =>
  s.world.universeId === s.universeId;
const otherUniverse = () => ({ message: 'world belongs to another universe', path: ['world', 'universeId'] });

/** Format 1. Frozen (R4): only `migrate` reads it, to check a format-1 save before lifting it. */
export const SaveV1Schema = z
  .strictObject({
    format: z.literal(1),
    saveId: z.uuid(),
    universeId,
    revision: z.number().int().min(1),
    savedAt,
    player: PlayerSchema,
    ship: z.strictObject({
      propellant: PropellantStateSchema,
      cargo: perResource(amount),
      emergencyTimesUsed: count,
    }),
    log: LogSchema,
    world: WorldSchema,
    actions: z.array(ActionEntrySchemaV1),
  })
  .refine(inOwnUniverse, otherUniverse());

/** Format 2, the current one: format 1 plus `jettison` and `ship.beamResource`. */
export const SaveV2Schema = z
  .strictObject({
    format: z.literal(2),
    saveId: z.uuid(),
    universeId,
    revision: z.number().int().min(1),
    savedAt,
    player: PlayerSchema,
    ship: z.strictObject({
      propellant: PropellantStateSchema,
      cargo: perResource(amount),
      emergencyTimesUsed: count,
      /** The resource the mining beam takes (sub-plan 6). A lifted format-1 save gets 'ice'. */
      beamResource: ResourceSchema,
    }),
    log: LogSchema,
    world: WorldSchema,
    actions: z.array(ActionEntrySchemaV2),
  })
  .refine(inOwnUniverse, otherUniverse());

/** Mirrors `SavedBuild` (src/game/Printer.ts): one build in a printer, play seconds left. */
const savedBuild = <R extends z.ZodType>(id: R) => closed(z.strictObject({ recipe: id, remainingS: amount }));

/** The printable recipes a ship knows: print ids, each once. */
const knownRecipes = <R extends z.ZodType>(id: R) =>
  z.array(id).refine((ids) => new Set(ids).size === ids.length, { message: 'a recipe is known twice' });

/**
 * Format 3 (v5 sub-plan 1). Frozen (R4), read only by `migrate`: format 2 plus the play clock
 * (`savedAt.playSeconds`) and the ship's fit, parts, known recipes and
 * builds; the `build` journal source and the checkpoint's optional `build`.
 * The ship must hang together (`shipConsistencyIssues`, consistency.ts): the
 * end state only, never how something was acquired (D43).
 */
export const SaveV3Schema = z
  .strictObject({
    format: z.literal(3),
    saveId: z.uuid(),
    universeId,
    revision: z.number().int().min(1),
    savedAt: z.strictObject({ ...clocks, playSeconds: amount }),
    player: PlayerSchema,
    ship: z.strictObject({
      propellant: PropellantStateSchema,
      cargo: perResource(amount),
      emergencyTimesUsed: count,
      beamResource: ResourceSchema,
      /** How many of each thing is installed (the five thing ids, all of them). */
      installed: closedRecord(THING_IDS_V3, count),
      /** The drive a v4 save inherits (the lift sets it); a new game has none. */
      inheritedDrive: z.boolean(),
      /** Whole parts in the hold (the three part ids, all of them). */
      parts: closedRecord(PART_IDS_V3, count),
      /** The printable recipes the ship knows: print ids, each once. */
      knownRecipes: knownRecipes(PrintIdSchemaV3),
      /** The builds in the printers, in slot order. */
      builds: z.array(savedBuild(PrintIdSchemaV3)),
    }),
    log: LogSchema,
    world: WorldSchema,
    actions: z.array(ActionEntrySchemaV3),
  })
  .refine(inOwnUniverse, otherUniverse())
  .superRefine((s, ctx) => {
    for (const message of shipConsistencyIssues(s.ship)) ctx.addIssue({ code: 'custom', message, path: ['ship'] });
  });

/** Format 4's world: the mined rocks and what has been done at the sites, each site once. */
const WorldSchemaV4 = z.strictObject({
  universeId,
  entries: z.array(MinedEntrySchema),
  sites: z
    .array(SiteRecordSchema)
    .refine((l) => new Set(l.map((x) => x.id)).size === l.length, { message: 'a site is there twice' }),
});

/** Format 4 (v5 sub-plan 2): format 3 plus the CORE, the sites and what was done there. Frozen (R4). */
const FORMAT_4 = {
  format: z.literal(4),
  saveId: z.uuid(),
  universeId,
  revision: z.number().int().min(1),
  savedAt: z.strictObject({ ...clocks, playSeconds: amount }),
  player: PlayerSchema,
  ship: z.strictObject({
    propellant: PropellantStateSchema,
    cargo: perResource(amount),
    emergencyTimesUsed: count,
    beamResource: ResourceSchema,
    /** How many of each thing is installed (the five thing ids, all of them). */
    installed: closedRecord(THING_IDS_V3, count),
    /** The drive a v4 save inherits (the lift sets it); a new game has none. */
    inheritedDrive: z.boolean(),
    /** Whole parts in the hold (every part id, all of them). */
    parts: closedRecord(PART_IDS_V4, count),
    /** The printable recipes the ship knows: print ids, each once. */
    knownRecipes: knownRecipes(PrintIdSchemaV4),
    /** The builds in the printers, in slot order. */
    builds: z.array(savedBuild(PrintIdSchemaV4)),
  }),
  log: LogSchema,
  world: WorldSchemaV4,
  actions: z.array(ActionEntrySchemaV4),
};

export const SaveV4Schema = z
  .strictObject(FORMAT_4)
  .refine(inOwnUniverse, otherUniverse())
  .superRefine((s, ctx) => {
    for (const message of shipConsistencyIssues(s.ship)) ctx.addIssue({ code: 'custom', message, path: ['ship'] });
  });

/** Ids, each once. */
const idList = z.array(z.string().min(1)).refine((l) => new Set(l).size === l.length, { message: 'an id is there twice' });

/** Mirrors `Known` (src/gen/knowledge.ts). */
const KnownSchema = closed(z.strictObject({ systems: idList, scanned: idList, landed: idList }));

const PlayerSchemaV5 = z.strictObject({ ...PlayerSchema.shape, known: KnownSchema });

/** Format 5 (v5 sub-plan 3): format 4 plus what the drone has seen. Frozen (R4). */
export const SaveV5Schema = z
  .strictObject({ ...FORMAT_4, format: z.literal(5), player: PlayerSchemaV5 })
  .refine(inOwnUniverse, otherUniverse())
  .superRefine((s, ctx) => {
    for (const message of shipConsistencyIssues(s.ship)) ctx.addIssue({ code: 'custom', message, path: ['ship'] });
  });

/** Format 6, the current one (v5 sub-plan 4): format 5 plus the mine drones at work. */
export const SaveV6Schema = z
  .strictObject({
    ...FORMAT_4,
    format: z.literal(6),
    player: PlayerSchemaV5,
    ship: z.strictObject({
      ...FORMAT_4.ship.shape,
      installed: closedRecord(THING_IDS, count),
      parts: closedRecord(PART_IDS, count),
      knownRecipes: knownRecipes(PrintIdSchema),
      builds: z.array(savedBuild(PrintIdSchema)),
    }),
    world: z.strictObject({
      ...WorldSchemaV4.shape,
      drones: z
        .array(DroneRecordSchema)
        .max(MAX_DRONES)
        .refine((l) => new Set(l.map((x) => x.id)).size === l.length, { message: 'a drone is there twice' }),
    }),
    actions: z.array(ActionEntrySchema),
  })
  .refine(inOwnUniverse, otherUniverse())
  .superRefine((s, ctx) => {
    for (const message of shipConsistencyIssues(s.ship)) ctx.addIssue({ code: 'custom', message, path: ['ship'] });
  });

/** A save in the current format: what the rest of the code means by "a save". */
export type Save = z.infer<typeof SaveV6Schema>;

/** A format-4 save, as `SaveV4Schema` reads it. Only `migrate` (before its lift) and its tests deal in these. */
export type SaveFormat4 = z.infer<typeof SaveV4Schema>;

/** A format-3 save, as `SaveV3Schema` reads it. Only `migrate` (before its lift) and its tests deal in these. */
export type SaveFormat3 = z.infer<typeof SaveV3Schema>;

/** A format-2 save, as `SaveV2Schema` reads it. Only `migrate` (before its lift) and its tests deal in these. */
export type SaveFormat2 = z.infer<typeof SaveV2Schema>;

/** A format-1 save, as `SaveV1Schema` reads it. Only `migrate` (before its lift) and its tests deal in these. */
export type SaveFormat1 = z.infer<typeof SaveV1Schema>;

/**
 * @deprecated The old name of {@link Save}, kept so code and tests written
 * before format 2 still compile. It is the CURRENT format, not format 1 — a
 * format-1 save is {@link SaveFormat1}. New code says `Save`.
 */
export type SaveV1 = Save;
