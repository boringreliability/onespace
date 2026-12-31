/**
 * v4 sub-plan 5, Task 4 — feeds the HUD's action block and VEL's mining tone.
 *
 * Each frame: `hud.setActions(actionRows(mining.status, mining.beamResource))`
 * (MINE / REFINE / REPAIR: ready, why not, or how far; the MINE row at rest
 * names the beam's choice, plan 6 Task 2 — read every frame) and `hud.setSpeedOk(...)` — Mining's
 * speed verdict while an asteroid is the nav target, null otherwise.
 *
 * Its own module, registered AFTER Mining: Instruments is built before Mining
 * and cannot read it, and status() must read this frame's measurements, which
 * Mining.update makes. Stands down while a review shot owns the scene, so the
 * shot's own rows survive. Allocates nothing per frame (actionRows reuses its
 * rows; the status callback is bound once).
 *
 * [v5] plan 1 task 8: and `hud.setPrintRows(...)` — one PRINT row per printer
 * slot, the words `printStatusText` gives (the screen's printer lines read the
 * same), from `printer.slots()` every frame. The rows are reused
 * (PrintRowsBuffer). Without a printer, or a HUD without PRINT rows, nothing
 * is drawn.
 */

import type { GameModule } from '@/core/Engine';
import { shotOwnsScene } from '@/game/Shots';
import type { ActionState, MiningKind } from '@/game/Mining';
import type { Resource } from '@/gen/belt';
import type { Hud } from '@/ui/Hud';
import { actionRows } from '@/ui/actionRows';
import type { PrinterView } from '@/game/Printer';
import { isDroneId } from '@/ship/drone';
import { PrintRowsBuffer } from '@/ui/printRows';

export interface ActionFeedOptions {
  /** `setPrintRows` optional: a HUD without PRINT rows gets none. */
  readonly hud: Pick<Hud, 'setActions' | 'setSpeedOk'> & Partial<Pick<Hud, 'setPrintRows'>>;
  readonly mining: { status(kind: MiningKind): ActionState; readonly speedOk: boolean; readonly beamResource: Resource };
  readonly targeting: { readonly targetId: string | null };
  /** `Printer` satisfies it. Optional: without one there are no PRINT rows. */
  readonly printer?: { slots(): readonly PrinterView[] };
}

export class ActionFeed implements GameModule {
  readonly name = 'action-feed';

  private readonly opts: ActionFeedOptions;
  private readonly status: (kind: MiningKind) => ActionState;
  private readonly prints = new PrintRowsBuffer();

  constructor(opts: ActionFeedOptions) {
    this.opts = opts;
    const mining = opts.mining;
    this.status = (kind) => mining.status(kind);
  }

  update(): void {
    if (shotOwnsScene()) return;
    const { hud, mining, targeting } = this.opts;
    hud.setActions(actionRows(this.status, mining.beamResource));
    const id = targeting.targetId;
    hud.setSpeedOk(id !== null && (id.startsWith('ast:') || id.startsWith('wreck:') || isDroneId(id)) ? mining.speedOk : null);
    const printer = this.opts.printer;
    if (printer && hud.setPrintRows) hud.setPrintRows(this.prints.rowsFor(printer.slots()));
  }
}
