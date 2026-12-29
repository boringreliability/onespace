/**
 * v5 sub-plan 2 — a site's id and what the player has done there. Pure (types
 * only): the generator, the world state and the save all read it.
 */

import type { PartId, PrintId } from '@/ship/recipes';

export type SiteKind = 'wreck' | 'outpost';

/**
 * What has happened at a site, each once and for good:
 *  - `seen`: a wreck was picked up from inside a belt field: it is a target now;
 *  - `read`: a wreck was scanned (it names the outpost's world);
 *  - `salvaged`: a wreck was emptied;
 *  - `found`: an outpost's world was scanned after its wreck: it is marked;
 *  - `learned`: an outpost was read, standing beside it.
 */
export const SITE_MARKS = ['seen', 'read', 'salvaged', 'found', 'learned'] as const;
export type SiteMark = (typeof SITE_MARKS)[number];

/** `<kind>:<systemId>:<n>` */
export const SITE_ID = /^(?:wreck|outpost):[^:\s]+:\d+$/;

export function siteId(kind: SiteKind, systemId: string, n = 0): string {
  return `${kind}:${systemId}:${n}`;
}

export function isSiteId(id: string | null): id is string {
  return id !== null && SITE_ID.test(id);
}

/** `site:action` (core/EventBus.ts): one thing that happened at a site. */
export interface SiteAction {
  readonly site: string;
  readonly mark: SiteMark;
  /** What it put in the hold; every part id, zeros for none. */
  readonly partsIn: Readonly<Record<PartId, number>>;
  /** The recipe the ship learned, or null. */
  readonly teaches: PrintId | null;
}
