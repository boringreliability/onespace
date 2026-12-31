/**
 * World state (v4 sub-plan 2, P2) — what the player has taken out of the
 * generated universe.
 *
 * Every star, field and asteroid regenerates from the seed; a mined-out rock
 * does not. This is the in-memory record of depletion, keyed by asteroid id.
 * Each mine is also kept as an entry naming who mined (P2: 'local' until
 * there is more than one player) and BOTH clocks (P5): the orbit clock the
 * world moves on, and wall time. Persistence is sub-plan 3's.
 */

import type { Resource } from '@/gen/belt';
import { SITE_MARKS, isSiteId, type SiteMark } from '@/gen/siteIds';

export type PlayerId = 'local';

export interface MinedEntry {
  readonly id: string;
  readonly by: PlayerId;
  readonly resource: Resource;
  readonly kg: number;
  /** Orbit clock (Universe.orbitSeconds) when mined. */
  readonly orbitSeconds: number;
  /** Wall clock, ms since the epoch, when mined. */
  readonly wallMs: number;
}

/** v5 sub-plan 2: what has been done at one site, as the save keeps it. */
export interface SiteRecord {
  readonly id: string;
  readonly marks: readonly SiteMark[];
}

export interface WorldStateClocks {
  readonly orbitSeconds: () => number;
  readonly wallMs: () => number;
  /**
   * [v4-save] Told of every mine as it is recorded (the action journal).
   * Mining announces `cargo:action` before it records the mine, so a journal
   * listening to the bus alone would hold half a mine. `restore` never calls it.
   */
  readonly onMined?: (e: MinedEntry) => void;
}

/** Shared answer for anything never mined. Frozen: callers cannot write it. */
const NONE: Readonly<Record<Resource, number>> = Object.freeze({ ice: 0, metal: 0, silicate: 0, rare: 0 });

export class WorldState {
  private readonly clocks: WorldStateClocks;
  private readonly mined = new Map<string, Record<Resource, number>>();
  private readonly log: MinedEntry[] = [];
  private readonly sites = new Map<string, Set<SiteMark>>();
  /** [v5] What the mine drones have taken: one growing entry per rock and resource. */
  private readonly drained = new Map<string, MinedEntry & { kg: number; orbitSeconds: number; wallMs: number }>();

  constructor(clocks: WorldStateClocks) {
    this.clocks = clocks;
  }

  /** Kilograms taken from `id`, per resource. Zero for an untouched id. Allocation-free. */
  depleted(id: string): Readonly<Record<Resource, number>> {
    return this.mined.get(id) ?? NONE;
  }

  /** Record `kg` of `r` taken from `id`. Non-finite or negative kg is ignored. */
  recordMined(id: string, r: Resource, kg: number, by: PlayerId): void {
    if (!Number.isFinite(kg) || kg < 0) return;
    let d = this.mined.get(id);
    if (!d) {
      d = { ice: 0, metal: 0, silicate: 0, rare: 0 };
      this.mined.set(id, d);
    }
    d[r] += kg;
    const e: MinedEntry = { id, by, resource: r, kg, orbitSeconds: this.clocks.orbitSeconds(), wallMs: this.clocks.wallMs() };
    this.log.push(e);
    this.clocks.onMined?.({ ...e });
  }

  /**
   * v5 sub-plan 4: `kg` of `r` taken from `id` by a mine drone, a little every
   * frame. One entry per rock and resource grows; `onMined` is not told (the
   * drone's own action books it, game/Drones.ts).
   */
  deplete(id: string, r: Resource, kg: number): void {
    if (!Number.isFinite(kg) || kg <= 0) return;
    let d = this.mined.get(id);
    if (!d) {
      d = { ice: 0, metal: 0, silicate: 0, rare: 0 };
      this.mined.set(id, d);
    }
    d[r] += kg;
    const key = `${id}|${r}`;
    let e = this.drained.get(key);
    if (!e) {
      e = { id, by: 'local', resource: r, kg: 0, orbitSeconds: 0, wallMs: 0 };
      this.drained.set(key, e);
      this.log.push(e);
    }
    e.kg += kg;
    e.orbitSeconds = this.clocks.orbitSeconds();
    e.wallMs = this.clocks.wallMs();
  }

  /** v5 sub-plan 2: has `mark` happened at `site`? */
  siteHas(site: string, mark: SiteMark): boolean {
    return this.sites.get(site)?.has(mark) ?? false;
  }

  /** Record `mark` at `site`; false (and nothing changed) when it had happened, or is not one. */
  markSite(site: string, mark: SiteMark): boolean {
    if (!isSiteId(site) || !SITE_MARKS.includes(mark) || this.siteHas(site, mark)) return false;
    let m = this.sites.get(site);
    if (!m) this.sites.set(site, (m = new Set()));
    m.add(mark);
    return true;
  }

  /** Every site something happened at, in first-seen order; a copy. */
  siteRecords(): SiteRecord[] {
    return [...this.sites].map(([id, m]) => ({ id, marks: SITE_MARKS.filter((x) => m.has(x)) }));
  }

  /** Every mine, oldest first. A copy: callers cannot write the world through it. */
  entries(): readonly MinedEntry[] {
    return this.log.map((e) => ({ ...e }));
  }

  /**
   * [v4-save] Replace the world with saved entries. The map and the log are
   * rebuilt from them as they are — each keeps its own clocks; nothing is
   * stamped now. Non-finite or negative kg is skipped, as recordMined does.
   */
  restore(entries: readonly MinedEntry[], sites: readonly SiteRecord[] = []): void {
    this.sites.clear();
    for (const s of sites) for (const m of s.marks) this.markSite(s.id, m);
    this.mined.clear();
    this.drained.clear();
    this.log.length = 0;
    for (const e of entries) {
      if (!Number.isFinite(e.kg) || e.kg < 0) continue;
      let d = this.mined.get(e.id);
      if (!d) {
        d = { ice: 0, metal: 0, silicate: 0, rare: 0 };
        this.mined.set(e.id, d);
      }
      d[e.resource] += e.kg;
      this.log.push({ ...e });
    }
  }
}
