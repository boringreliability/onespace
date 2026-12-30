/**
 * v5 sub-plan 3 — the drone's own memory of the galaxy, live (DESIGN-3-knowledge).
 *
 * The facts and the rule are gen/knowledge.ts; this keeps them while the game
 * runs. Every screen that would tell a world's class, moons or gravity, or a
 * system's planets and belt, asks here first — the one question, so a new
 * screen has one place to ask it.
 */

import type { GameModule } from '@/core/Engine';
import { bus } from '@/core/EventBus';
import { knowsBody, type Known } from '@/gen/knowledge';
import type { StarSystemSpec } from '@/gen/types';

/** What a chart asks. Absent in a showroom or an older test: everything is known. */
export type KnowledgeSource = Pick<Knowledge, 'visited' | 'knowsBody' | 'version'>;

/** The class shown for a world not scanned. */
export const UNSCANNED = 'unscanned';

export class Knowledge implements GameModule {
  readonly name = 'knowledge';

  private readonly systems = new Set<string>();
  private readonly bodies = { scanned: new Set<string>(), landed: new Set<string>() };
  private readonly offs: Array<() => void> = [];
  private changes = 0;

  constructor(private readonly universe: { readonly system: { readonly id: string } | null | undefined }) {}

  init(): void {
    this.offs.push(
      bus.on('scan:complete', (s) => {
        // As the log reads it: no kind is a world.
        if (s.kind === undefined || s.kind === 'world') this.learn(this.bodies.scanned, s.targetId);
      }),
      bus.on('planet:landed', ({ planet }) => this.learn(this.bodies.landed, planet.id)),
      bus.on('system:entered', ({ system }) => this.add(this.systems, system.id)),
    );
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
  }

  /** Rises with every change: a reader that keeps what it drew compares it. */
  get version(): number {
    return this.changes;
  }

  /** Has the ship been in system `id`? The one it is in counts. */
  visited(id: string): boolean {
    return this.systems.has(id) || this.universe.system?.id === id;
  }

  knowsBody(id: string): boolean {
    return knowsBody(this.bodies, id);
  }

  /** The facts, for the save. The system the ship is in is always among them. */
  snapshot(): { systems: string[]; scanned: string[]; landed: string[] } {
    const here = this.universe.system?.id;
    const systems = new Set(this.systems);
    if (here) systems.add(here);
    return { systems: [...systems], scanned: [...this.bodies.scanned], landed: [...this.bodies.landed] };
  }

  /** Replace everything (a load). */
  restore(k: Known): void {
    this.systems.clear();
    this.bodies.scanned.clear();
    this.bodies.landed.clear();
    for (const id of k.systems) this.systems.add(id);
    for (const id of k.scanned) this.bodies.scanned.add(id);
    for (const id of k.landed) this.bodies.landed.add(id);
    this.changes++;
  }

  private add(to: Set<string>, id: string): boolean {
    if (id === '' || to.has(id)) return false;
    to.add(id);
    this.changes++;
    return true;
  }

  private learn(to: Set<string>, id: string): void {
    if (this.add(to, id)) bus.emit('knowledge:gained', { id });
  }
}

/** The galactic chart's note on a system the ship has been in: how much of it is scanned (planets only). */
export function surveyNote(k: Pick<KnowledgeSource, 'knowsBody'>, sys: Pick<StarSystemSpec, 'planets'>): string {
  const all = sys.planets.length;
  if (all === 0) return 'VISITED';
  return `${sys.planets.filter((p) => k.knowsBody(p.id)).length} / ${all} SCANNED`;
}
