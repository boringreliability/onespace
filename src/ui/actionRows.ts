/**
 * v4 sub-plan 5, Task 4 — the HUD's action block, as rows. Pure: no DOM, no
 * three.js, no bus.
 *
 * `actionRow(kind, state)` turns what `Mining.status(kind)` hands out into what
 * one row prints: label, key, tone, text and bar fill (DESIGN-5 §7.3). Ready is
 * `▸ READY`; blocked is the refusal's log line, with the key that fixes it when
 * one does (`OUT OF RANGE — L TO APPROACH`), shortened where the log line is too
 * long for the panel; running is the kilograms this extraction has given, or
 * the whole seconds left, with a bar.
 *
 * `actionRows(status, beam)` is what the HUD is handed each frame. It reuses
 * three row objects and rebuilds a row's text only when what it shows changed
 * (kind, reason, resource, whole kilogram, whole second, the beam's choice): an
 * extraction's text changes with every kilogram, which is the only per-frame
 * string it builds. The rows are overwritten by the next call: read them, do
 * not keep them.
 *
 * Plan 6 Task 2 (DESIGN-6 §7.2): the beam's choice is shown on the MINE row at
 * rest (`▸ READY · RARE`), and a rock without it is `NO RARE HERE`
 * (`notHereText`). A running extraction shows its own resource, not the choice.
 * REFINE and REPAIR never show it.
 *
 * ActionState objects are Mining's, preallocated and mutated in place (and a
 * ready/blocked state's numbers live on its prototype): fields are read
 * directly, never copied, kept or compared by identity.
 */

import { MINING_KEYS } from '@/core/Input';
import type { Resource } from '@/gen/belt';
import type { ActionState, MiningKind } from '@/game/Mining';
import { ACTION_HINT, OCCUPIED_TEXT, REFUSAL_LOG, formatKg, notHereText, type MiningRefusal } from '@/game/miningRules';

export type ActionLabel = 'MINE' | 'REFINE' | 'REPAIR';
export type ActionTone = 'ready' | 'blocked' | 'running';

export interface ActionRow {
  readonly label: ActionLabel;
  readonly key: string;
  readonly tone: ActionTone;
  readonly text: string;
  /** The bar, 0..1, while running; null hides it. */
  readonly fill: number | null;
}

type BlockedReason = Extract<ActionState, { kind: 'blocked' }>['reason'];

export const READY_TEXT = '▸ READY';

const KINDS: readonly [MiningKind, MiningKind, MiningKind] = ['mine', 'refine', 'repair'];

const LABEL: Readonly<Record<MiningKind, ActionLabel>> = { mine: 'MINE', refine: 'REFINE', repair: 'REPAIR' };

/** The key as printed: MINING_KEYS without the `Key` prefix. */
const KEY: Readonly<Record<MiningKind, string>> = {
  mine: MINING_KEYS.mine.replace(/^Key/, ''),
  refine: MINING_KEYS.refine.replace(/^Key/, ''),
  repair: MINING_KEYS.repair.replace(/^Key/, ''),
};

const RESOURCE_NAME: Readonly<Record<Resource, string>> = { ice: 'ICE', metal: 'METAL', silicate: 'SILICATE', rare: 'RARE' };

/** Row texts that are not a REFUSAL_LOG line: cruise and jump log OCCUPIED_TEXT, insufficient is too long for the panel. */
const OVERRIDE: Readonly<Partial<Record<BlockedReason, string>>> = {
  cruise: OCCUPIED_TEXT.cruise,
  jump: OCCUPIED_TEXT.jump,
  insufficient: 'NEED METAL · SILICATE',
};

/** Every blocked reason's row text, built once. */
const BLOCKED_TEXT: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const r of Object.keys(REFUSAL_LOG) as Array<Exclude<MiningRefusal, 'not-here'>>) {
    const hint = ACTION_HINT[r];
    out[r] = hint !== undefined ? `${REFUSAL_LOG[r]} — ${hint}` : REFUSAL_LOG[r];
  }
  for (const r of Object.keys(OVERRIDE) as BlockedReason[]) out[r] = OVERRIDE[r]!;
  return out;
})();

/** The MINE row at rest: `▸ READY · ICE`, one string per resource, built once. */
const READY_WITH_BEAM: Readonly<Record<Resource, string>> = {
  ice: `${READY_TEXT} · ${RESOURCE_NAME.ice}`,
  metal: `${READY_TEXT} · ${RESOURCE_NAME.metal}`,
  silicate: `${READY_TEXT} · ${RESOURCE_NAME.silicate}`,
  rare: `${READY_TEXT} · ${RESOURCE_NAME.rare}`,
};

/** `NO ICE HERE`, one string per resource, built once (the log says the same: Mining logs notHereText). */
const NOT_HERE_TEXT: Readonly<Record<Resource, string>> = {
  ice: notHereText('ice'),
  metal: notHereText('metal'),
  silicate: notHereText('silicate'),
  rare: notHereText('rare'),
};

function blockedText(reason: BlockedReason, beam: Resource | undefined): string {
  if (reason === 'not-here') return NOT_HERE_TEXT[beam ?? 'ice'] ?? NOT_HERE_TEXT.ice;
  return BLOCKED_TEXT[reason] ?? String(reason).toUpperCase();
}

/** The whole kilograms formatKg prints (its rounding, sign kept). */
function wholeKg(kg: number): number {
  if (!Number.isFinite(kg)) return 0;
  return kg < 0 ? -Math.round(-kg) : Math.round(kg);
}

/** Whole seconds left, rounded up: a running action never shows 0 until it is. */
function wholeS(leftS: number): number {
  return Number.isFinite(leftS) && leftS > 0 ? Math.ceil(leftS) : 0;
}

const SECONDS_TEXT: string[] = [];
function secondsText(s: number): string {
  if (s < 64) return (SECONDS_TEXT[s] ??= `${s} S`);
  return `${s} S`;
}

function mineText(resource: Resource | null, kg: number): string {
  const name = resource !== null ? RESOURCE_NAME[resource] : '';
  return name ? `${name} ${formatKg(kg)} KG` : `${formatKg(kg)} KG`;
}

function clampFill(p: number): number {
  return p > 0 ? (p < 1 ? p : 1) : 0; // NaN → 0
}

/** [v5] B on a wreck: the MINE row speaks of the salvage. */
const READY_SALVAGE = `${READY_TEXT} · SALVAGE`;
/** [v5] B at a mine drone. */
const READY_HAUL = `${READY_TEXT} · COLLECT`;

function textOf(kind: MiningKind, state: ActionState, beam: Resource | undefined): string {
  if (state.salvage && state.kind === 'ready') return READY_SALVAGE;
  if (state.salvage && state.kind === 'running') return `SALVAGE ${secondsText(wholeS(state.leftS))}`;
  if (state.haul && state.kind === 'ready') return READY_HAUL;
  if (state.haul && state.kind === 'running') return `COLLECT ${secondsText(wholeS(state.leftS))}`;
  if (state.kind === 'ready') return kind === 'mine' && beam !== undefined ? (READY_WITH_BEAM[beam] ?? READY_TEXT) : READY_TEXT;
  if (state.kind === 'blocked') return blockedText(state.reason, beam);
  return kind === 'mine' ? mineText(state.resource, state.shownKg) : secondsText(wholeS(state.leftS));
}

/**
 * One row for one action. A new object per call; nothing in `state` is kept.
 * `beam` (the beam's choice) only shapes the MINE row at rest and 'not-here';
 * without it a ready row is `▸ READY` and 'not-here' names ice (the default).
 */
export function actionRow(kind: MiningKind, state: ActionState, beam?: Resource): ActionRow {
  const running = state.kind === 'running';
  return {
    label: LABEL[kind],
    key: KEY[kind],
    tone: state.kind,
    text: textOf(kind, state, beam),
    fill: running ? clampFill(state.progress) : null,
  };
}

interface MutableRow {
  label: ActionLabel;
  key: string;
  tone: ActionTone;
  text: string;
  fill: number | null;
}

// The three rows handed out by actionRows, and what each one's text was built from.
const ROWS: [MutableRow, MutableRow, MutableRow] = [
  { label: 'MINE', key: KEY.mine, tone: 'blocked', text: '', fill: null },
  { label: 'REFINE', key: KEY.refine, tone: 'blocked', text: '', fill: null },
  { label: 'REPAIR', key: KEY.repair, tone: 'blocked', text: '', fill: null },
];
const builtTone: Array<ActionTone | ''> = ['', '', ''];
const builtReason: Array<BlockedReason | null> = [null, null, null];
const builtResource: Array<Resource | null> = [null, null, null];
const builtNumber: number[] = [Number.NaN, Number.NaN, Number.NaN];
const builtJob: Array<'' | 'salvage' | 'haul'> = ['', '', ''];
const builtBeam: Array<Resource | null> = [null, null, null];

/**
 * The three rows — mine, refine, repair, asked in that order. `beam` is the
 * beam's choice (Mining.beamResource). The returned tuple and its rows are
 * reused by the next call.
 */
export function actionRows(status: (kind: MiningKind) => ActionState, beam: Resource): readonly [ActionRow, ActionRow, ActionRow] {
  for (let i = 0; i < 3; i++) {
    const kind = KINDS[i]!;
    const s = status(kind);
    const row = ROWS[i]!;
    const tone = s.kind;
    let reason: BlockedReason | null = null;
    let resource: Resource | null = null;
    let n = 0;
    const job = s.salvage ? 'salvage' : s.haul ? 'haul' : '';
    if (s.kind === 'blocked') reason = s.reason;
    else if (s.kind === 'running') {
      if (kind === 'mine' && !s.salvage && !s.haul) {
        resource = s.resource;
        n = wholeKg(s.shownKg);
      } else {
        n = wholeS(s.leftS);
      }
    }
    if (
      tone !== builtTone[i] ||
      reason !== builtReason[i] ||
      resource !== builtResource[i] ||
      n !== builtNumber[i] ||
      job !== builtJob[i] ||
      beam !== builtBeam[i]
    ) {
      builtTone[i] = tone;
      builtReason[i] = reason;
      builtResource[i] = resource;
      builtNumber[i] = n;
      builtJob[i] = job;
      builtBeam[i] = beam;
      row.text = textOf(kind, s, beam);
    }
    row.tone = tone;
    row.fill = tone === 'running' ? clampFill(s.progress) : null;
  }
  return ROWS;
}

/** VEL's tone: 'ok' when a rock is targeted and the ship is slow enough to mine it. */
export function speedTone(ok: boolean | null): 'ok' | 'normal' {
  return ok === true ? 'ok' : 'normal';
}
