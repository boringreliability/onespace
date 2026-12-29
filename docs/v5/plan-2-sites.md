# v5 delplan 2: Steder (plan)

Spec: [DESIGN-2-sites.md](DESIGN-2-sites.md) (godkendt 2026-12-28). Beslutninger: D60–D65.
Bevis: [proof-2/PROOF.md](proof-2/PROOF.md).

**Arkitektur:** `gen/sites.ts` siger, hvad der er. `WorldState` husker mærkerne. `game/Sites.ts` siger,
hvor stederne er nu, hvad spilleren kender til, og hvad `T` og `B` gør dér. Alt, der sker, er én
`site:action` på bussen, som journalen og savet svarer på.

| # | Opgave | Filer | Dækker |
|---|---|---|---|
| 1 | Præcisionslanding, bygget og målt først | `ship/autopilot.ts`, `ship/siteLanding.test.ts` | S4, B4 |
| 2 | CORE, ny drevpris, gammel pris ved genspilning | `ship/recipes.ts`, `ship/cargo.ts`, `ship/ShipState.ts` | S5, S8 |
| 3 | Save-format 4 | `save/*`, `game/worldState.ts` | S8, B3, B9 |
| 4 | Generator | `gen/sites.ts`, `gen/siteIds.ts` | S1, S3, S7, B8 |
| 5 | Stederne i spillet | `game/Sites.ts`; `Scanner`, `Targeting`, `Cruise`, `Instruments`, `Mining`, `AutoPilot` | S1–S5 |
| 6 | Mål-linje, BUILD-række, kort | `ui/resourcesState.ts`, `ui/Resources.ts`, `ui/SystemMap.ts`, `ui/actionRows.ts` | S5, S6, B7 |
| 7 | Vrag, udpost og landingsplads, tegnet; kameraet på jorden | `render/SiteModels.ts`, `ship/landedFraming.ts` | B6 |
| 8 | Bevis i det rigtige spil | `docs/v5/proof-2/` | B1–B12 |
