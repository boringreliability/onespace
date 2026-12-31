/**
 * The write-ahead log (v4 sub-plan 3, Task 4; DESIGN §5.2, rulings R2, R11, R12).
 *
 * IndexedDB is asynchronous; a paying action (the emergency exit above all)
 * must be on disk BEFORE its effect shows. The WAL is the synchronous half,
 * in localStorage under two keys:
 *
 *  - `onespace.wal.v1` — the critical entries: `{ v: 1, critical: [{ e, by }] }`;
 *  - `onespace.wal.v1.snapshot` — the one snapshot, a Save as JSON. Kept apart
 *    so an append re-serialises only the entries, never the save (M2).
 *
 * Coverage (R11/I1): `by` is the revision of the save that CONTAINS the entry,
 * decided when `writeSnapshot(save)` runs — an untagged entry is tagged when
 * its seq ≤ the highest seq in `save.actions` (a checkpoint counts with its
 * `upToSeq`). Call order means nothing: an entry paid between the capture and
 * the WAL write keeps `by: null`. `clear(N)` drops entries with `by ≤ N` and
 * the snapshot if its revision ≤ N; an untagged entry is never cleared.
 *
 * `writeSnapshot` refuses (false) a save strictly older than the stored
 * snapshot; an equal revision (a retry) is accepted. It writes the snapshot
 * FIRST and the tags second: if the second write fails the entries stay
 * untagged — kept, never lost — and it returns false.
 *
 * R25 I4a: `markCovered(save)` tags by the same rule WITHOUT writing the
 * snapshot — what a regular autosave does (the 1.4 MB snapshot is for
 * pagehide, hidden, emergency, leave and SAVE). The snapshot's revision is
 * kept under its own small key, so neither call parses the snapshot to apply
 * the "strictly older is refused" rule.
 *
 * Growth: the entries key holds what was appended since the last `clear`;
 * the snapshot key holds one save. Save → IndexedDB → `clear` keeps both small.
 *
 * Nothing here throws: a full or missing storage gives `false`. Foreign bytes
 * under the entries key read as empty, are not erased by reading, and the
 * next write replaces them. `appendCritical` refuses an entry that fails
 * `ActionEntrySchema` (M4). `read` trusts nothing: each entry is checked again
 * and dropped alone if it fails; an item that is not even an object is
 * dropped on load and so disappears at the next write (M3); the snapshot goes
 * through `migrate`.
 *
 * [v5] A newer build's WAL (Review Focus 8): a snapshot whose `format` is
 * above CURRENT_FORMAT, or an entry whose `source` — or, for a source with
 * actions, whose `payload.action.kind` — this build does not know, was
 * written by a build that knows more. `readTagged` says so (`newer: true`);
 * such a snapshot is never overwritten or removed (`writeSnapshot` → false;
 * `clear` and `reset` leave it), and such an entry is never tagged as
 * covered, cleared, handed out or applied. Every other invalid entry is
 * dropped as before.
 */

import { liftEntry5, migrate } from './migrate';
import { ACTION_KINDS, ACTION_SOURCES, ActionEntrySchema, CURRENT_FORMAT, type ActionEntry, type Save } from './schema';

export const WAL_KEY = 'onespace.wal.v1';
export const WAL_SNAPSHOT_KEY = 'onespace.wal.v1.snapshot';
/**
 * R25 I4a: the stored snapshot's revision, kept beside it so `markCovered`
 * can apply the R11 rule without reading (let alone parsing) the 1.4 MB
 * snapshot. Missing (an older build, a failed write): the snapshot is read.
 */
export const WAL_SNAPSHOT_REV_KEY = 'onespace.wal.v1.snapshot.rev';

interface Envelope {
  v: 1;
  /** `saveId` (Task 6 fix round 1, I1): the game that wrote the entry; null when not given. */
  critical: Array<{ e: unknown; by: number | null; saveId?: string | null }>;
}

/** A critical entry with what the WAL knows of it: which save covers it, which game wrote it. */
export interface TaggedEntry {
  readonly e: ActionEntry;
  /** Revision of the save that contains it; null while none does. */
  readonly by: number | null;
  /** The saveId of the game that wrote it; null for an entry written without one. */
  readonly saveId: string | null;
}

export interface Wal {
  /**
   * Synchronously record a resource-critical action, with the saveId of the
   * game it belongs to (I1). False if invalid or not written.
   */
  appendCritical(entry: ActionEntry, saveId?: string): boolean;
  /** Synchronously keep `s` as THE snapshot; it covers the entries its action log holds. */
  writeSnapshot(s: Save): boolean;
  /**
   * R25 I4a: tag the entries `s` covers (writeSnapshot's rules: seq ≤ the
   * highest seq in `s.actions`, a checkpoint counting with its upToSeq; a save
   * older than the stored snapshot tags nothing) WITHOUT writing the snapshot.
   * False when nothing could be written or `s` is older than the snapshot.
   */
  markCovered(s: Save): boolean;
  /** What is stored, validated; foreign bytes read as empty. */
  read(): { snapshot: unknown | null; critical: ActionEntry[] };
  /**
   * As `read`, each entry with its coverage (`by`) and its game (`saveId`);
   * `newer`: the WAL holds a snapshot or an entry from a newer build.
   */
  readTagged(): { snapshot: unknown | null; critical: TaggedEntry[]; newer: boolean };
  /** Drop what a durable save of revision ≤ `upToRevision` already holds. */
  clear(upToRevision: number): void;
  /**
   * R35 (v4 sub-plan 4): forget everything — the snapshot, its revision key
   * and every critical entry, tagged or not. Sync calls it when the local
   * save is replaced (a cloud save, a resolved conflict, an account switch),
   * so nothing of the replaced save comes back on top of the new one.
   * Never throws.
   */
  reset(): void;
}

function isNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function getText(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function parse(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The stored entries, or null for foreign bytes / nothing stored / unreadable storage. */
function loadEntries(storage: Storage): Envelope | null {
  const raw = parse(getText(storage, WAL_KEY));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.critical)) return null;
  const critical: Envelope['critical'] = [];
  for (const item of o.critical) {
    if (!item || typeof item !== 'object') continue; // M3: gone at the next write
    const it = item as Record<string, unknown>;
    critical.push({
      e: it.e,
      by: isNum(it.by) ? it.by : null,
      saveId: typeof it.saveId === 'string' ? it.saveId : null,
    });
  }
  return { v: 1, critical };
}

function storeEntries(storage: Storage, env: Envelope): boolean {
  try {
    if (env.critical.length === 0) storage.removeItem(WAL_KEY);
    else storage.setItem(WAL_KEY, JSON.stringify(env));
    return true;
  } catch {
    return false;
  }
}

/** Does `e` come from a build that knows more: an unknown source, or an unknown action kind of a known one? */
function isNewerEntry(e: unknown): boolean {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  const source = (e as { source?: unknown }).source;
  if (typeof source !== 'string') return false;
  if (!ACTION_SOURCES.includes(source)) return true;
  if (!Object.prototype.hasOwnProperty.call(ACTION_KINDS, source)) return false;
  const payload = (e as { payload?: unknown }).payload;
  const action = payload && typeof payload === 'object' ? (payload as { action?: unknown }).action : undefined;
  const kind = action && typeof action === 'object' ? (action as { kind?: unknown }).kind : undefined;
  return typeof kind === 'string' && !ACTION_KINDS[source as keyof typeof ACTION_KINDS].includes(kind);
}

/** A save's JSON as this build writes it starts with its format (the schema's first key). */
const FORMAT_FIRST = /^\s*\{\s*"format"\s*:\s*(-?\d+)\s*[,}]/;

/** Is the stored snapshot a newer build's (format above CURRENT_FORMAT)? Reads only the start of the text when it can. */
function snapshotIsNewer(storage: Storage): boolean {
  const text = getText(storage, WAL_SNAPSHOT_KEY);
  if (text === null) return false;
  const head = FORMAT_FIRST.exec(text.slice(0, 64));
  const format = head ? Number(head[1]) : (parse(text) as { format?: unknown } | undefined)?.format;
  return typeof format === 'number' && format > CURRENT_FORMAT;
}

/** The stored snapshot, parsed but unvalidated; undefined when there is none. */
function loadSnapshot(storage: Storage): unknown {
  return parse(getText(storage, WAL_SNAPSHOT_KEY));
}

/** The stored snapshot's revision: the side key, else the snapshot itself; null for none. */
function storedRevision(storage: Storage): number | null {
  const side = getText(storage, WAL_SNAPSHOT_REV_KEY);
  if (side !== null) {
    const n = Number(side);
    if (Number.isFinite(n)) return n;
  }
  return revisionOf(loadSnapshot(storage));
}

/** Tag the untagged entries `save` covers by its revision; false if that write failed. */
function tagCovered(storage: Storage, save: Save): boolean {
  const env = loadEntries(storage);
  if (!env) return true;
  const upTo = coveredSeq(save);
  let changed = false;
  for (const c of env.critical) {
    const seq = seqOf(c.e);
    if (c.by === null && seq !== null && seq <= upTo && !isNewerEntry(c.e)) {
      c.by = save.revision;
      changed = true;
    }
  }
  return changed ? storeEntries(storage, env) : true;
}

function revisionOf(snapshot: unknown): number | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const r = (snapshot as { revision?: unknown }).revision;
  return isNum(r) ? r : null;
}

function seqOf(e: unknown): number | null {
  if (!e || typeof e !== 'object') return null;
  const s = (e as { seq?: unknown }).seq;
  return isNum(s) ? s : null;
}

/** The highest seq a save's action log holds (a checkpoint counts with its upToSeq); 0 for none. */
function coveredSeq(s: Save): number {
  let m = 0;
  if (!Array.isArray(s.actions)) return m;
  for (const a of s.actions) {
    const seq = seqOf(a);
    if (seq !== null) m = Math.max(m, seq);
    if (a && a.source === 'checkpoint' && isNum(a.payload?.upToSeq)) m = Math.max(m, a.payload.upToSeq);
  }
  return m;
}

function readTagged(s: Storage | null): { snapshot: unknown | null; critical: TaggedEntry[]; newer: boolean } {
  if (!s) return { snapshot: null, critical: [], newer: false };
  const critical: TaggedEntry[] = [];
  let newer = false;
  for (const c of loadEntries(s)?.critical ?? []) {
    const r = ActionEntrySchema.safeParse(liftEntry5(c.e));
    if (r.success) critical.push({ e: r.data, by: c.by, saveId: c.saveId ?? null });
    else if (isNewerEntry(c.e)) newer = true;
  }
  let snapshot: unknown | null = null;
  const raw = loadSnapshot(s);
  if (raw !== undefined && raw !== null) {
    const m = migrate(raw);
    snapshot = m.ok ? m.save : null;
    const format = typeof raw === 'object' ? (raw as { format?: unknown }).format : undefined;
    if (typeof format === 'number' && format > CURRENT_FORMAT) newer = true;
  }
  return { snapshot, critical, newer };
}

export function createWal(storage: Storage | null | undefined): Wal {
  const s = storage ?? null;
  return {
    appendCritical(entry, saveId) {
      if (!s) return false;
      if (saveId !== undefined && typeof saveId !== 'string') return false;
      if (!ActionEntrySchema.safeParse(entry).success) return false;
      const env = loadEntries(s) ?? { v: 1, critical: [] };
      env.critical.push({ e: entry, by: null, saveId: saveId ?? null });
      return storeEntries(s, env);
    },

    writeSnapshot(save) {
      if (!s) return false;
      // A newer build's snapshot is never overwritten.
      if (snapshotIsNewer(s)) return false;
      const stored = storedRevision(s);
      if (stored !== null && save.revision < stored) return false;
      try {
        s.setItem(WAL_SNAPSHOT_KEY, JSON.stringify(save));
      } catch {
        return false;
      }
      try {
        s.setItem(WAL_SNAPSHOT_REV_KEY, String(save.revision));
      } catch {
        try {
          s.removeItem(WAL_SNAPSHOT_REV_KEY); // a stale side key would lie; the snapshot is read instead
        } catch {
          // left; storedRevision then reads a revision ≤ this one, which refuses nothing newer
        }
      }
      return tagCovered(s, save);
    },

    markCovered(save) {
      if (!s) return false;
      // A newer build's snapshot says nothing about this build's entries: they
      // are tagged by this save's revision whatever that snapshot's is. Its own
      // entries are never tagged (tagCovered), and its bytes are not touched.
      const stored = snapshotIsNewer(s) ? null : storedRevision(s);
      if (stored !== null && save.revision < stored) return false;
      return tagCovered(s, save);
    },

    read() {
      const t = readTagged(s);
      return { snapshot: t.snapshot, critical: t.critical.map((c) => c.e) };
    },

    readTagged() {
      return readTagged(s);
    },

    clear(upToRevision) {
      if (!s) return;
      const rev = storedRevision(s);
      if (rev !== null && rev <= upToRevision && !snapshotIsNewer(s)) {
        try {
          s.removeItem(WAL_SNAPSHOT_KEY);
          s.removeItem(WAL_SNAPSHOT_REV_KEY);
        } catch {
          // left for the next clear
        }
      }
      const env = loadEntries(s);
      if (!env) return;
      const kept = env.critical.filter((c) => c.by === null || c.by > upToRevision || isNewerEntry(c.e));
      if (kept.length !== env.critical.length) storeEntries(s, { v: 1, critical: kept });
    },

    reset() {
      if (!s) return;
      // A newer build's snapshot and entries stay (Review Focus 8); everything else goes.
      const keys = snapshotIsNewer(s) ? [] : [WAL_SNAPSHOT_KEY, WAL_SNAPSHOT_REV_KEY];
      const env = loadEntries(s);
      const newerEntries = env ? env.critical.filter((c) => isNewerEntry(c.e)) : [];
      if (newerEntries.length === 0) keys.push(WAL_KEY);
      else if (newerEntries.length !== env!.critical.length) storeEntries(s, { v: 1, critical: newerEntries });
      for (const key of keys) {
        try {
          s.removeItem(key);
        } catch {
          // storage refused; the next reset or write tries again
        }
      }
    },
  };
}

function currentStorage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** The game's WAL on `localStorage`, looked up at call time. */
export const wal: Wal = {
  appendCritical: (entry, saveId) => createWal(currentStorage()).appendCritical(entry, saveId),
  writeSnapshot: (save) => createWal(currentStorage()).writeSnapshot(save),
  markCovered: (save) => createWal(currentStorage()).markCovered(save),
  read: () => createWal(currentStorage()).read(),
  readTagged: () => createWal(currentStorage()).readTagged(),
  clear: (upTo) => createWal(currentStorage()).clear(upTo),
  reset: () => createWal(currentStorage()).reset(),
};
