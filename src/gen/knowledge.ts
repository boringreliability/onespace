/**
 * v5 sub-plan 3 — what the drone has seen, as facts (DESIGN-3-knowledge).
 *
 * Three lists of ids, each id once: systems it has been in, worlds it has
 * scanned, worlds it has landed on. That is all a save keeps; whether a world
 * is KNOWN is worked out here, so the rule can change without a new format.
 *
 * Pure (no `three`, no DOM): the save, its upgrade, the server's conflict rule
 * and the game all read the same definition.
 */

export interface Known {
  readonly systems: readonly string[];
  readonly scanned: readonly string[];
  readonly landed: readonly string[];
}

const MOON = /^(.+):m\d+$/;

/** The planet moon `id` belongs to, or null for a planet (gen/system.ts names a moon `<planet>:m<n>`). */
export function planetOf(id: string): string | null {
  return MOON.exec(id)?.[1] ?? null;
}

/**
 * Is world `id` known? Scanned or landed on; or a moon of a SCANNED planet
 * (K4: the sweep takes its moons in; a landing sees only the ground it is on).
 */
export function knowsBody(k: { scanned: { has(id: string): boolean }; landed: { has(id: string): boolean } }, id: string): boolean {
  if (k.scanned.has(id) || k.landed.has(id)) return true;
  const planet = planetOf(id);
  return planet !== null && k.scanned.has(planet);
}

/** Either's facts, `a`'s order first. */
export function unionKnown(a: Known, b: Known): { systems: string[]; scanned: string[]; landed: string[] } {
  const u = (x: readonly string[], y: readonly string[]): string[] => [...new Set([...x, ...y])];
  return { systems: u(a.systems, b.systems), scanned: u(a.scanned, b.scanned), landed: u(a.landed, b.landed) };
}

/**
 * What a logbook remembers (K7): an arrival (`sys:`), a world's scan (`scan:`;
 * a vessel, a rock or a site has another kind) and a landing (`land:`), and
 * the system the ship is in.
 */
export function knownFromLog(
  entries: readonly { readonly key: string; readonly kind: string }[],
  systemId: string | null,
): { systems: string[]; scanned: string[]; landed: string[] } {
  const systems = new Set<string>();
  const scanned = new Set<string>();
  const landed = new Set<string>();
  for (const { key, kind } of entries) {
    const at = key.indexOf(':');
    const id = key.slice(at + 1);
    if (at < 0 || id === '') continue;
    const what = key.slice(0, at);
    if (what === 'sys' && kind === 'arrival') systems.add(id);
    else if (what === 'scan' && kind === 'world') scanned.add(id);
    else if (what === 'land' && kind === 'landing') landed.add(id);
  }
  if (systemId) systems.add(systemId);
  return { systems: [...systems], scanned: [...scanned], landed: [...landed] };
}
