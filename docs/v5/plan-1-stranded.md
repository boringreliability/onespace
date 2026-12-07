# v5 delplan 1: strandet og udviklende

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended)
> or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Et nyt spil vågner uden hop-drev; spilleren bygger sig frem til det med printeren om bord
(råstoffer → dele → ting), mens dronen flyver, og et v4-save fortsætter uændret i save-format 3.

**Architecture:**
- **Tid:** `Universe.playSeconds`, spilletid der kun vokser (`src/game/playClock.ts`).
- **Skibet (rent):** `src/ship/shipStats.ts` regner tallene ud af "antal installeret pr. ting";
  `src/ship/ShipState.ts` ejer antallene; `Propellant` og `Cargo` får kapacitet, der kan sættes.
- **Opskrifter (rent):** `src/ship/recipes.ts` er den ene tabel, `src/ship/printRules.ts` den ene
  afvisningsregel og tekstkilde. Dele ligger i `Cargo` og ændres kun gennem `applyBuildAction`
  (`src/ship/cargo.ts`), som udsender `build:action`.
- **Printeren:** `src/game/Printer.ts` tæller ned på `playSeconds`; intet lånt fra `Mining`.
- **Save:** format 3 (`SaveV3Schema`), ny journalkilde `build`, `UPGRADES[2]`. Snapshottet er kilden
  til skibstilstanden; journalen er facit og WAL-genopretning, som i dag.
- **Hop:** én port, `src/game/jumpGate.ts`, spurgt af `J`, kortets Enter og `MapMode.jump`.
- **Skærm og HUD:** `resourcesState.ts` (regler), `Resources.ts` (DOM), `src/ui/printRows.ts` (HUD).

**Tech Stack:** TypeScript strict, Zod, DOM/CSS, Vitest, Playwright (`scripts/e2e-cloud.mjs`,
`scripts/shoot.mjs`); Node/Postgres-serveren deler skemaet gennem `migrate`.

**Spec:** `docs/v5/DESIGN-1-stranded.md` (bindende). Overblik: `docs/v5/DESIGN.md`. Baggrund:
`docs/v4/DECISIONS.md` D14, D32, D43, D45, D53, D54; `docs/v4/DESIGN-6-resources.md` §7.1;
`docs/v4/plan-6-resources.md`; `git show --stat 3fd54c3 c8f9d5b` (filerne format 2 rørte).

## Global Constraints

- **GS-TDD:** "Aldrig implementér før tests er godkendt." Hver task: **fase A** = kun tests (BDD
  Given-When-Then), committet, `npm run typecheck` ren → ejeren siger "godkendt" (⏸) → **fase B** =
  implementering → review. Godkendte assertions, der skal ændres, listes `fil:linje før → efter` for
  ejeren, FØR de røres; at tilføje tests er frit, at ændre eller svække er det ikke. Eksporter, der
  ikke findes endnu, hentes i tests med repoets `need()`/dynamisk import (se toppen af
  `src/ui/resourcesState.test.ts`), så typecheck er ren i fase A.
- **Formatreglen R4** (`src/save/schema.ts:15-25`): enhver formændring kræver `CURRENT_FORMAT + 1`, et
  nyt skema og et `UPGRADES`-trin; det gamle skema står præcis som det var. Planen laver ÉT løft,
  2 → 3, i Task 5; ingen task før eller efter må ændre savets form. Task 3–4 indfører handlinger,
  format 2 ikke kan rumme: ingen vej, en spiller kan nå, må udløse dem før Task 5.
- **`UPGRADES[2]` er en ren funktion af det gamle save** (ingen vægur, intet tilfældigt) — D54e.
- **Whitelist over blacklist, Zod ved hver grænse, defense in depth.** Serveren validerer gennem det
  delte `migrate`. Ingen ny dependency, ingen databasemigration, ingen DOM-tests.
- **Regeltests, der findes:** `KeyB` må ikke stå uden for Mining-filer (ikke-testfiler, også i
  kommentarer); `orbitClockLeadsSlice` må ikke stå i ikke-testfiler; `src/net/bootSync.test.ts` og
  `src/game/continueGame.round1.test.ts` læser `registry.ts` som tekst (`world: {` og
  `const saveWorld = {` skal have samme nøgler). D14: én tast må ikke betyde to ting; alle 26
  bogstaver er optaget — ingen ny flyvetast.
- **DESIGN-6 §7.1 gælder videre:** skærmen, HUD'en og loggen siger aldrig forskellige ting; én kilde
  for hver statustekst.
- **Tekster, ordret:** `NO JUMP DRIVE`, `NO DRIVE`, `OUT OF RANGE — n LY`, `BUILT · FRAME`,
  `NEED METAL`, `NEED FRAME`, `PRINTER BUSY`, `HOLD FULL`, `BUILT`,
  `SAVE IS FROM A NEWER VERSION — KEPT, NOT LOADED`, kolonnen `BUILD`, blokken `PARTS`, HUD-rækken
  `PRINT   FRAME  62 %`, fodlinjen
  `↑↓ SELECT   ←→ COLUMN   ENTER BEAM / BUILD   O JETTISON   SHIFT+O ALL   I CLOSE`.
- **Tal, ordret fra spec §5.4 (foreløbige):** FRAME 400 metal, 60 s. CIRCUIT 300 silikat + 20 rare,
  90 s. COIL 300 metal + 40 rare, 90 s. CARGO BAY 3 FRAME, 180 s, +4 000 kg, loft 2. TANK SECTION
  3 FRAME + 1 CIRCUIT, 180 s, +5 000 kg, loft 2. BEAM EMITTER 2 COIL + 1 CIRCUIT, 240 s, +75 kg/s,
  loft 2. PRINTER 4 FRAME + 2 CIRCUIT + 1 COIL, 300 s, +1 printer, loft 1. JUMP DRIVE 6 FRAME +
  4 COIL + 4 CIRCUIT, 600 s, loft 1. Prisreference 20 000 kg. Arvet drev 140 ly. REFINE 8 s og
  REPAIR 10 s / 600 metal + 400 silikat uændret.
- **Startsystemet for standard-seedet er fortsat `Fyss`.**
- **Importretning (ingen cyklus):** `propellant.ts` ← `shipStats.ts` ← `recipes.ts` ← `printRules.ts`
  ← `cargo.ts`; de tre første importerer aldrig `cargo.ts` eller noget under `src/game/`. De gamle
  konstantnavne (`CARGO_CAPACITY_KG`, `MINE_RATE_KG_S`, `REPAIR_METAL_KG`, `REPAIR_SILICATE_KG`,
  `REFINE_ACTION_S`, `REPAIR_ACTION_S`) bliver, hvor de er, med samme værdi, defineret ud fra de nye.
- **Test-kørsel:** `npx vitest run --maxWorkers=2 --testTimeout=120000`, `npm run typecheck`,
  `npm run test:server` (kræver `docker compose up -d db-test`), `npm run build`,
  `npm run e2e:cloud`. Server-suiten køres i hver task, der rører `src/save/` eller `src/ship/`.
- **Git:** kun gren `v5` i worktree'et; ingen push eller merge uden ejerens ord.

## Review Focus

Spec §7 (1–7) og kodelæsningen (8–13). Hver linje er låst af tests i den nævnte task.

1. **Et v4-save med halvt fyldt lastrum og beskadiget tank** løftes til format 3 og opfører sig som
   før: samme last, tank, tab, priser og hop. → Task 5, Task 2 (priser), Task 6 (hop).
2. **Et byg startet lige før crash, genindlæsning eller konfliktvalg:** prisen trukket én gang,
   resultatet én gang (start både i WAL og i savet: dedup på seq). → Task 5.
3. **Nødsignal, udsmidning og kannibalisering med dele i lasten og et byg i gang:** delene følger
   lasten, bygget i printeren overlever, intet bliver negativt. → Task 3, 4, 5.
4. **Tidskompression ×100 hen over et byg, et systemskift og en gemning:** bygget slutter efter
   opskriftens spillesekunder, én gang. → Task 1, 4, 5.
5. **Et save, der ikke hænger sammen** (ukendt opskrift, flere ting end loftet, flere byg end
   printere, et byg længere end sin opskrift): 400 `invalid-save`. → Task 5.
6. **Konfliktvalg, hvor den fravalgte enhed har startet eller fuldført et byg:** den valgte enheds
   last, dele og ting er urørt af det. → Task 5.
7. **En last over 8 000 kg efter en CARGO BAY** overlever gemning og indlæsning uklippet. → Task 2, 5.
8. **Et ældre build møder et nyere WAL-snapshot eller en WAL-post af ukendt slags:** beholdt,
   besked, hverken overskrevet eller ryddet. → Task 5.
9. **To printere færdige på samme frame med plads til én del:** én i lasten, én venter med
   `HOLD FULL`; ingen del tabes eller fordobles. → Task 4.
10. **Kapaciteten ændres midt i en udvinding** (CARGO BAY færdig): MINE-bjælken, HOLD-headeren og
    `hold-full`-reglen bruger det nye tal samme frame. → Task 4.
11. **`J` uden drev i alle tilstande** (intet valg, origo valgt, tasten holdt) og Enter på kortet
    uden valg: netop én linje `NO JUMP DRIVE`, kortet bliver åbent. → Task 6.
12. **Et seed, hvor ingen af de 24 kandidater har et bælte:** startsystemet har et alligevel, og
    intet kaster. → Task 6.
13. **Den markerede del forsvinder** (brugt af et byg, smidt ud): markøren står på en række, der
    findes; `Enter`/`O` rammer aldrig en række, der ikke vises. → Task 7.

## Pre-flight

Én række pr. par af tasks, der deler en fil eller en grænseflade.

| Par | Producerer | Forbruger |
|---|---|---|
| 1 → 4 | `Universe.playSeconds` | `Printer.settle()` læser den; aldrig `simulatedSeconds` |
| 1 → 5 | `Universe.setPlaySeconds(s)` | `applySave` sætter den FØR `printer.restore` |
| 2 → 3 | `ThingId`, `Installed`, `ShipState` | `Recipe.result`; Task 3 udvider `ShipState` med `known`/`knows`/`restoreKnown` uden at ændre Task 2's signaturer |
| 2 → 4 | `ShipState.install`, `stats.printers` | `Printer` installerer ved færdigt byg; antal pladser |
| 2 → 5 | `ShipState.restore`, `Cargo.setCapacity`, `Propellant.setBaseCapacity`, `OPENING_TANK_KG`, `shipStats` | `applySave`: kapacitet før indhold; `conflictCard`; `shipConsistencyIssues` |
| 2 → 6 | `stats.hasJumpDrive`, `stats.jumpRangeLy`, `JUMP_DRIVE_RANGE_LY` (foreløbig) | `jumpGate`; Task 6 måler og sætter tallet |
| 3 → 4 | `RECIPES`, `partWeightKg`, `applyBuildAction`, `Cargo.parts` | `buildRefusal`, `Printer.start`/`settle` |
| 3 → 5 | `BuildAction`, `BuildResult`, hændelsen `build:action` | skemaets kilde `build`, journalen, `replay`, `schemaDrift` |
| 3 → 7 | `RECIPES`, `costText`, `ITEM_NAME`, `PART_IDS` | BUILD-listen og PARTS-blokken |
| 4 → 5 | `Printer.snapshot()`/`restore(b)`, `SavedBuild`, option `onPaid` | `buildSave`/`applySave`; registry binder `onPaid` til `SaveGame.criticalActions()` |
| 4 → 6 | `build:finished { recipe }` | logbogsposten for det første drev |
| 4 → 7, 8 | `Printer.refusal`/`start`/`settle`/`slots`, `refusalText`, `PrinterView` | BUILD-status, printerlinjer, `build`-hændelsen, `printRows` |
| 5 → 8 | `build:action` i journalen | `SaveReason 'build'` (ny i Task 8) |
| 5, 6 → 10 | format 3 på klient og server; `NO_JUMP_DRIVE_TEXT` | e2e: byg hen over genindlæsning; et format 2-save, der hopper |
| 7 → 8 | `ResourcesView.build/parts/printers/column`, nye `ResourcesEvent` | `Resources.ts` tegner og udfører dem |
| 8 → 9 | `Resources.apply('close')`, `Hud.setBlocks` | pointer lock ved luk; `HudBlocks.deltaV` |

---

### Task 1: Fortløbende spilletid

**Files:**
- Create: `src/game/playClock.ts`, `src/game/playClock.test.ts`, `src/game/Universe.playClock.test.ts`
  (med `src/game/testing/beltFixture.ts`)
- Modify: `src/game/Universe.ts` (`update`, ved `:690`)

**Interfaces:**
- Produces:
  - `PLAY_MODES: readonly BaseMode[] = ['flight']`; `playAdvance(base: BaseMode, simulatedSeconds: number): number`
    — `simulatedSeconds`, når `base` er i `PLAY_MODES` og tallet er endeligt og > 0; ellers 0.
  - `Universe`: `get playSeconds(): number`; `setPlaySeconds(s: number): void` (ikke-endeligt eller
    negativt → 0). `update` lægger `playAdvance(modes.base, this.simulatedSeconds)` til, efter at
    `simulatedSeconds` er sat. `enterSystem` rører den ikke. Gemmes ikke endnu.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - `playAdvance`: `flight` + 0,016 → 0,016 og + 3,33 → 3,33; `title`, `boot`, `review`,
    `resources`, `map`, `yard` → 0; NaN, −1, Infinity → 0.
  - `Universe` i `flight`: efter N `update` er `playSeconds` summen af `simulatedSeconds`; med
    `simRate = 100` vokser den lige så hurtigt som `simulatedSeconds` (Review Focus 4).
  - `paused`, `frozen` og et shot, der ejer scenen: uændret. `modes.base` = `title`/`boot`/`review`
    med universet tikkende: uændret.
  - `enterSystem` nulstiller `orbitSeconds` (precondition), men ikke `playSeconds`.
  - `setPlaySeconds(1234.5)` → 1234,5, og uret fortsætter derfra; NaN og −1 → 0.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit. Godkendte assertions der ændres: ingen.
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite og typecheck → PASS. Commit.

### Task 2: Skibet ejer sine tal

**Files:**
- Create: `src/ship/shipStats.ts`, `src/ship/ShipState.ts` og en test ved siden af hver
- Modify: `src/ship/propellant.ts`, `src/ship/cargo.ts` (`:17,56-60,215`), `src/ship/travelCost.ts`
  (`:123-127,151`), `src/ship/emergency.ts` (`:85,106`), `src/game/extraction.ts` (`:13,31`),
  `src/game/Mining.ts` (`:94,517`), `src/game/Cruise.ts` (`:500`), `src/game/Universe.ts`
  (`:195,287`), `src/save/capture.ts` (`:239`), `src/game/SaveGame.ts` (`:261`),
  `src/ui/conflictScreen.ts` (`:73`), `src/ui/Resources.ts` (`:454,471`), tilhørende tests

**Interfaces:**
- Produces:
  - `shipStats.ts`: `THING_IDS = ['cargo-bay', 'tank-section', 'beam-emitter', 'printer', 'jump-drive'] as const`;
    `type ThingId`; `type Installed = Readonly<Record<ThingId, number>>`; `NOTHING_INSTALLED`;
    `BASE_CARGO_CAPACITY_KG = 8_000`, `BASE_MINE_RATE_KG_S = 150`, `CARGO_BAY_KG = 4_000`,
    `TANK_SECTION_KG = 5_000`, `BEAM_EMITTER_KG_S = 75`, `INHERITED_JUMP_RANGE_LY = 140`,
    `JUMP_DRIVE_RANGE_LY` (foreløbig 15; Task 6 måler);
    `interface ShipStats { tankBaseCapacityKg; cargoCapacityKg; mineRateKgS; printers; hasJumpDrive: boolean; jumpRangeLy }`;
    `shipStats(installed: Installed, inheritedDrive: boolean): ShipStats` = standard + sum af de
    installerede; `hasJumpDrive` = arvet eller bygget; `jumpRangeLy` = 140 (arvet),
    `JUMP_DRIVE_RANGE_LY` (bygget), 0 (intet). `DEFAULT_SHIP_STATS = shipStats(NOTHING_INSTALLED, false)`.
  - `class ShipState`: `constructor(onChange?: (s: ShipStats) => void)`; `get installed(): Installed`;
    `get inheritedDrive(): boolean`; `get stats(): ShipStats`; `install(thing: ThingId): void`;
    `restore(s: { installed: Partial<Record<ThingId, number>>; inheritedDrive: boolean }): void`
    (whitelist: kun de fem id'er; ikke-heltal og negative → 0). `onChange` kaldes ved hver ændring.
  - `propellant.ts`: `PRICE_REFERENCE_KG = 20_000`; `OPENING_TANK_KG = PROBE_TANK_CAPACITY_KG * START_FILL`;
    `Propellant.baseCapacityKg` bliver en getter; `setBaseCapacity(kg: number): void` (massen
    klippes til den nye kapacitet; tabsbrøken er uændret).
  - `cargo.ts`: `CARGO_CAPACITY_KG = BASE_CARGO_CAPACITY_KG`; `Cargo.capacityKg` bliver en getter;
    `setCapacity(kg: number): void` (indholdet røres aldrig; `freeKg` er mindst 0).
  - `extraction.ts`: `MINE_RATE_KG_S = BASE_MINE_RATE_KG_S`; `accrue(e, simSeconds, rateKgS = MINE_RATE_KG_S)`.
    `MiningWorld` får `readonly ship?: { readonly stats: { readonly mineRateKgS: number } }`.
  - `Universe`: `readonly ship: ShipState`; dens `onChange` sætter `cargo.setCapacity` og tankens
    `setBaseCapacity` (også for en tank, der sættes på senere med `attachPropellant`).
  - Priser læser `PRICE_REFERENCE_KG` i stedet for `p.baseCapacityKg`: spool, cruise-ben, hop,
    `jumpPropellantRow`, tank- og last-kannibalisering, `Cruise.ts:500`. Nødsignalets fyld
    (`emergency.ts:106`) bliver `BEACON_FILL_FRAC * PRICE_REFERENCE_KG * (1 - capacityLossFrac)`.
    Bøgernes åbningstank (`capture.ts:239`, `SaveGame.ts:261`) er `OPENING_TANK_KG`.
    `conflictScreen.ts:73` og skærmens shots læser `DEFAULT_SHIP_STATS` (savet har ingen
    `installed` før Task 5).

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - `DEFAULT_SHIP_STATS` er 20 000 / 8 000 / 150 / 1 / `false` / 0, lig dagens konstanter.
  - Én og to af hver ting: last 12 000 / 16 000; tank 25 000 / 30 000; rate 225 / 300; printere 2;
    bygget drev: `jumpRangeLy === JUMP_DRIVE_RANGE_LY` (mod konstanten); arvet: `true` og 140.
  - `ShipState`: `install` ændrer `stats` og kalder `onChange` én gang; `restore` med ukendt nøgle,
    1,5, −1, NaN og `"__proto__"` giver kun rene tal for de fem id'er.
  - `setBaseCapacity(25 000)` med tab 0,1: kapacitet 22 500, masse uændret; ned til 10 000 med
    12 000 kg: massen klippes; `restore` bagefter klipper mod den nye kapacitet.
  - `Cargo.setCapacity(12 000)` og `restore` af 10 000 kg: intet klippes (Review Focus 7); ved
    8 000 klippes som i dag.
  - Priser (Review Focus 1): en tank med grundkapacitet 25 000 betaler præcis samme kg som 20 000
    for spool, 1 AU cruise og et hop på 12 ly, og får samme kg af begge kannibaliseringer og af
    nødsignalet; `jumpPropellantRow` viser andelen af den aktuelle kapacitet.
  - `accrue(e, 2)` giver 300 kg, `accrue(e, 2, 225)` 450; en `Mining` med `mineRateKgS` 225
    udvinder 1,5 gange så hurtigt, uden `ship` som i dag.
  - Et nyt `Universe`: `ship.stats` er `DEFAULT_SHIP_STATS`; efter `ship.install('cargo-bay')` er
    `cargo.capacityKg` 12 000 på samme kald, efter `'tank-section'` er tanken 25 000.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit. Godkendte assertions der ændres: ingen
  forventet (alle tests med egen tank bruger 20 000; konstanterne beholder navn og værdi). Viser
  kørslen andet, listes det for ejeren.
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite, server-suite, typecheck → PASS. Commit.

### Task 3: Opskrifter og dele

**Files:**
- Create: `src/ship/recipes.ts`, `src/ship/recipes.test.ts`
- Modify: `src/ship/cargo.ts` og test, `src/ship/ShipState.ts` og test, `src/core/EventBus.ts`
  (`build:action`), `src/game/miningRules.ts` (de to tider læses fra tabellen)

**Interfaces:**
- Consumes: `ThingId` (Task 2).
- Produces:
  - `recipes.ts`: `PART_IDS = ['frame', 'circuit', 'coil'] as const`; `type PartId`;
    `PRINT_IDS = [...PART_IDS, ...THING_IDS]`; `type PrintId`; `type RecipeId = 'refine' | 'repair' | PrintId`;
    `interface Recipe { id: RecipeId; name: string; by: 'hand' | 'printer'; cost: ReadonlyArray<{ item: Resource | PartId; n: number }>; seconds: number; result: { kind: 'hand' } | { kind: 'part'; part: PartId } | { kind: 'thing'; thing: ThingId }; cap: number | null; knownFromStart: boolean }`.
    `RECIPES`: refine, repair, frame, circuit, coil, cargo-bay, tank-section, beam-emitter, printer,
    jump-drive, med Global Constraints' tal og `cost` i specens rækkefølge; `cap: null` for
    håndrækker og dele; alle `knownFromStart: true`. `recipe(id: RecipeId): Recipe`;
    `partWeightKg(p: PartId): number` (råstofprisens sum: 400 / 320 / 340); `ITEM_NAME` (`ICE`,
    `RARE`, `METAL`, `SILICATE`, `FRAME`, `CIRCUIT`, `COIL`); `costText(r: Recipe): string` — led
    som `400 METAL`, silikat altid `SIL`; ét eller to led samles med ` + `; tre led med ét
    mellemrum og `CIRCUIT` som `CIR`; refine er `ICE → PROPELLANT`.
  - `cargo.ts`: `REPAIR_METAL_KG`/`REPAIR_SILICATE_KG` læses af `recipe('repair').cost`.
    `Cargo.parts(p: PartId): number`; `partsSnapshot(): Readonly<Record<PartId, number>>`; `totalKg`
    og `freeKg` tæller delene med; `restore(record, parts?: Partial<Record<PartId, number>>)`: hele
    dele først (`PART_IDS`' rækkefølge, så mange der er plads til), så råstofferne som i dag.
    `type BuildAction = { kind: 'build-start'; recipe: PrintId } | { kind: 'build-finish'; recipe: PrintId } | { kind: 'jettison-part'; part: PartId; count: number }`;
    `interface BuildResult { ok: boolean; partsOut: number; kgOut: number; reason?: 'unknown' | 'insufficient' | 'hold-full' | 'empty' | 'invalid' }`;
    `applyBuildAction(cargo: Cargo, a: BuildAction): BuildResult` — udsender `build:action` én gang
    pr. kald, også ved afvisning. `build-start` trækker hele prisen eller intet (`insufficient`);
    `build-finish` lægger delen i lasten (`hold-full` uden plads) og er `ok` uden at røre lasten
    for en ting; `jettison-part` smider `min(count, beholdning)` ud (`partsOut`, `kgOut`), `empty`
    uden beholdning, `invalid` for et `count`, der ikke er et heltal ≥ 1; ukendt id: `unknown`.
    `jettison-all` og `cannibalize-cargo` tømmer også delene; `kgOut` og 1 000 kg-grænsen tæller
    dem med. `CargoAction` og `CargoResult` er uændrede.
  - `ShipState`: `get known(): readonly PrintId[]` (start: tabellens `knownFromStart`);
    `knows(id: PrintId): boolean`; `restoreKnown(ids: readonly unknown[]): void` (whitelist, uden
    dubletter, i tabellens rækkefølge).
  - `GameEvents['build:action'] = { action: BuildAction; result: BuildResult }`.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - Tabellen: ti rækker i rækkefølge; én test pr. printerrække med specens pris, tid, resultat og
    loft skrevet ud; refine og repair er `hand` med 8 s og 10 s, og de fire gamle konstanter har
    samme tal (8, 10, 600, 400).
  - `costText`: `400 METAL`, `300 SIL + 20 RARE`, `300 METAL + 40 RARE`, `3 FRAME`,
    `3 FRAME + 1 CIRCUIT`, `2 COIL + 1 CIRCUIT`, `4 FRAME 2 CIR 1 COIL`, `6 FRAME 4 COIL 4 CIR`,
    `600 METAL + 400 SIL`, `ICE → PROPELLANT`; ingen over 20 tegn.
  - For hver delopskrift frigør betalingen mindst delens vægt (`hold-full` kan ikke være svaret
    ved start med dagens tal).
  - `build-start frame` med 400 metal → metal 0; med 399 → `insufficient`, lasten uændret;
    `cargo-bay` med 2 FRAME → `insufficient`, begge bliver; med 3 → delene væk.
  - `build-finish frame` → FRAME 1 og `totalKg` +400; med 399 kg fri → `hold-full`;
    `build-finish cargo-bay` → `ok`, lasten uændret.
  - 7 600 kg is + 1 FRAME: `freeKg` 0, og en `mine` svarer `hold-full`.
  - `jettison-part`: 1 af 3 → 2 (`partsOut 1`, `kgOut 400`); 5 af 3 → 0 (`partsOut 3`); af 0 →
    `empty`; `count` 0, 1,5, −1, NaN → `invalid`; råstofferne røres aldrig.
  - Review Focus 3: `jettison-all` med 1 000 kg is og 2 FRAME → `kgOut 1 800`, tom last;
    `cannibalize-cargo` med 600 kg is + 1 FRAME er lovlig og tømmer begge.
  - `restore` over kapaciteten klipper i den nævnte rækkefølge; negative, NaN og halve dele → 0.
  - `applyBuildAction` udsender én `build:action` og ingen `cargo:action`.
  - `ShipState.known` er de otte; `restoreKnown(['frame', 'gold', 'frame', 3])` → `['frame']`.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit. Godkendte assertions der ændres: ingen
  forventet.
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite, server-suite, typecheck → PASS. Commit.

### Task 4: Printeren

**Files:**
- Create: `src/ship/printRules.ts`, `src/game/Printer.ts` og en test ved siden af hver
- Modify: `src/core/EventBus.ts` (`build:finished`), `src/game/gating.ts` (`printer: ['flight']`),
  `src/game/registry.ts` (registreret efter `mining`), `src/game/gating.test.ts`

**Interfaces:**
- Consumes: `playSeconds` (Task 1); `ShipState` (Task 2); `RECIPES`, `applyBuildAction`,
  `Cargo.parts`, `partWeightKg` (Task 3).
- Produces:
  - `type BuildRefusal = { reason: 'unknown' } | { reason: 'cap' } | { reason: 'need'; item: Resource | PartId } | { reason: 'hold-full' } | { reason: 'printer-busy' }`;
    `buildRefusal(s: { id: PrintId; known: readonly PrintId[]; installed: Installed; inheritedDrive: boolean; building: readonly PrintId[]; printers: number; hold: { kg(r: Resource): number; parts(p: PartId): number; readonly freeKg: number } }): BuildRefusal | null`
    i rækkefølgen: ukendt → `cap` (installeret ≥ loftet; et arvet drev er JUMP DRIVE-loftet nået) →
    `need` (første led i prisens rækkefølge, som lasten mangler) → `hold-full` (en del uden plads
    efter betalingen) → `printer-busy` (ingen ledig plads, eller tingens sidste tilladte eksemplar
    står i en printer nu). `refusalText(r: BuildRefusal): string`: `BUILT`, `NEED <ITEM_NAME>`,
    `HOLD FULL`, `PRINTER BUSY`, `UNKNOWN RECIPE` (kan ikke nås fra skærmen).
  - `interface SavedBuild { recipe: PrintId; remainingS: number }`;
    `interface PrinterView { readonly slot: number; readonly recipe: PrintId | null; readonly progress: number; readonly waiting: boolean }`;
    `class Printer implements GameModule` (`name = 'printer'`),
    `constructor(opts: { universe: { readonly playSeconds: number; readonly cargo: Cargo | null; readonly ship: ShipState }; onPaid?: () => void })`:
    - `refusal(id: PrintId): BuildRefusal | null` — uden bivirkning.
    - `start(id: PrintId): BuildRefusal | null` — `null` = startet (`build-start` gennem
      `applyBuildAction`, færdig ved `playSeconds + recipe.seconds`, `onPaid()` kaldt); en
      afvisning logges som én `warn`-linje med `refusalText` og ændrer intet.
    - `settle(): void` — pladserne i rækkefølge; er tiden gået: en ting, eller en del med plads i
      lasten → `build-finish`, `ship.install` for en ting, log `BUILT · <NAME>` (tone `good`),
      `build:finished { recipe }`, pladsen fri; en del uden plads bliver stående (`waiting`) og
      prøves igen ved næste `settle()`. `update()` kalder `settle()`.
    - `slots(): readonly PrinterView[]` (længde `stats.printers`; `progress` 0–1, 1 mens den venter).
    - `snapshot(): SavedBuild[]` (`remainingS = max(0, færdig − playSeconds)`);
      `restore(b: readonly SavedBuild[]): void` (højst `stats.printers`; ukendte id'er droppes;
      `remainingS` klippes til `[0, recipe.seconds]`).
    - Ingen annullering, ingen kø, ingen `onModeChange`: printeren afbrydes aldrig.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - `buildRefusal`, én pr. grund og én pr. nabopar i rækkefølgen: loft nået og intet metal → `cap`;
    mangler metal og printeren optaget → `need metal`; CIRCUIT uden rare → `need rare`; CARGO BAY
    med 2 FRAME → `need frame`; alt i orden, printeren optaget → `printer-busy`; arvet drev →
    JUMP DRIVE er `cap`; to printere, JUMP DRIVE i den ene og prisen til en til → `printer-busy`.
  - `refusalText`: `BUILT`, `NEED METAL`, `NEED FRAME`, `NEED SILICATE`, `PRINTER BUSY`, `HOLD FULL`.
  - Start FRAME med 400 metal: metal 0, én `build:action`, `onPaid` én gang, `slots()[0]` er
    `{ recipe: 'frame', progress: 0, waiting: false }`. Med 399: loggen `NEED METAL`, intet
    trukket, `onPaid` ikke kaldt. Et `start` mere, mens den kører: `PRINTER BUSY`, intet trukket.
  - Efter 59,9 spillesekunder intet; ved 60: FRAME 1, loggen `BUILT · FRAME`, én `build:finished`,
    pladsen fri. Står `playSeconds` stille, sker intet, uanset antal `settle()`.
  - Review Focus 4: 600 s i skridt à 3,33 med et `enterSystem` midtvejs: JUMP DRIVE bliver færdig
    netop én gang, i skridtet hvor summen når 600.
  - `Mining.onModeChange` til `resources`, cruise og et hop ændrer ikke `slots()`.
  - CARGO BAY færdig: `installed['cargo-bay']` 1 og `cargo.capacityKg` 12 000 på samme `settle()`;
    midt i en udvinding regnes `Mining.status('mine').progress` af 12 000 på næste frame (Review
    Focus 10). PRINTER færdig: `slots()` har længde 2.
  - Fuld last: FRAME færdig med 0 kg fri → `waiting: true`, `progress 1`, intet `BUILT`, ingen
    `build:action` pr. frame; efter 400 kg smidt ud og én `settle()` → FRAME 1, `BUILT · FRAME`.
  - Review Focus 9: to printere færdige i samme `settle()` med 400 kg fri → én FRAME i lasten,
    plads 2 venter.
  - Review Focus 3: `jettison-all` og `cannibalize-cargo`, mens et byg kører og mens en del venter:
    `slots()` uændret; den ventende del lægges i den tomme last bagefter.
  - 40 s inde i FRAME: `snapshot()` er `[{ recipe: 'frame', remainingS: 20 }]`; `restore` ved en
    anden `playSeconds` bliver færdig 20 s senere; 999 klippes til 60; tre byg med én printer → ét.
  - `registry.ts` (som tekst): `printer` efter `mining`; `MODULE_MODES.printer` er `['flight']`.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit. Godkendte assertions der ændres: ingen.
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite og typecheck → PASS. Commit.

### Task 5: Save-format 3

**Files:**
- Create: `src/save/consistency.ts` og test; `src/save/fixtures/v2-golden.json` (format 2: halvt
  fyldt last, tabsbrøk > 0, en `jettison`-post, `beamResource: 'metal'`) og
  `v2-long-checkpoint.json`; `src/save/testing/currentSave.ts` (`asCurrent(raw: unknown): Save` =
  `migrate`, kaster ved fejl)
- Modify: `src/save/schema.ts`, `migrate.ts`, `capture.ts`, `replay.ts`, `actionJournal.ts`,
  `bootLoad.ts`, `wal.ts`, `conflict.ts`, `src/game/SaveGame.ts`, `src/game/registry.ts` (`printer`
  i både `world: {` og `const saveWorld = {`; `onPaid`), `src/ui/conflictScreen.ts`,
  `server/save/repo.ts` (`:211-214`), `src/net/__fixtures__/sync.ts`, og testene til dem alle samt
  `src/save/schemaDrift.test.ts`, `server/save/routes.test.ts`, `server/save/repo.test.ts`,
  `src/net/SyncClient.test.ts`. De øvrige filer fra `git show --stat 3fd54c3` bruger `Save` og
  ændres kun, hvis typecheck peger på dem.

**Interfaces:**
- Consumes: Task 1–4 (se Pre-flight).
- Produces:
  - `schema.ts`: `CURRENT_FORMAT = 3`; `SaveV1Schema` og `SaveV2Schema` uændrede; `SaveV3Schema` =
    format 2 plus `savedAt.playSeconds` (≥ 0) og i `ship`: `installed` (strict, de fem ting-id'er,
    heltal ≥ 0), `inheritedDrive: boolean`, `parts` (strict, de tre del-id'er, heltal ≥ 0),
    `knownRecipes: PrintId[]` (uden dubletter), `builds: Array<{ recipe: PrintId; remainingS }>`.
    Ny journalkilde `entry('build', { action, result })`, som spejler `BuildAction`/`BuildResult`.
    `checkpoint` får det VALGFRI felt `build: { partsNet, installedNet, buildingNet, spentKg }`
    (heltal med fortegn pr. del / ting / print-id; `spentKg` pr. råstof ≥ 0); fraværende = nul, så
    et gammelt checkpoint løftes uændret. `superRefine` kalder `shipConsistencyIssues`.
    `type Save = z.infer<typeof SaveV3Schema>`.
  - `consistency.ts`: `shipConsistencyIssues(ship: Save['ship']): string[]` — installeret ≤ loftet;
    arvet drev ⇒ `installed['jump-drive'] === 0`; `builds.length ≤ shipStats(…).printers`; hvert
    `remainingS ≤ recipe.seconds`; installeret + i gang ≤ loftet. Ikke hvordan noget er erhvervet (D43).
  - `migrate.ts`: `SCHEMAS[3]`; sidste parse er `SaveV3Schema`; `UPGRADES[2]` sætter `format: 3`,
    `savedAt.playSeconds: 0`, `installed` alle 0, `inheritedDrive: true`, `parts` alle 0,
    `knownRecipes` = de otte i tabellens rækkefølge, `builds: []`, og ændrer intet andet.
  - `replay.ts`: `ReplayState` får `parts`, `installed`, `building` (åbne byg pr. print-id) og
    `buildSpentKg`; `applyEntry` får `case 'build'` med udtømmende `never`; `emptyHold` nulstiller
    også `parts`; `checkpoint.build` lægges til. `actionJournal.ts` hører `build:action` (kun
    `result.ok`), og `compactEntries` skriver `build` i checkpointet.
  - `capture.ts`: `SaveWorld` får `readonly printer?: { snapshot(): SavedBuild[]; restore(b: readonly SavedBuild[]): void }`.
    `buildSave` skriver de nye felter gennem whitelister (ukendte id'er væk, antal klippet til
    lofterne, byg klippet til `stats.printers` og opskriftens tid; uden sømmen: forrige saves byg).
    `applySave` i rækkefølgen `setPlaySeconds` → `ship.restore` + `restoreKnown` → tank →
    `cargo.restore(cargo, parts)` → `printer.restore`.
  - `bootLoad.ts`: `mergeCritical` starter replay med savets `parts`/`installed`/`builds` og skriver
    dem tilbage: `build-start` fra WAL'en giver et byg med `remainingS = recipe.seconds`;
    `build-finish` fjerner opskriftens byg med mindst tilbage og lægger delen i lasten eller tingen
    i `installed`. `readWal` giver `newer` videre; `notice ??= SAVE_NEWER_TEXT`.
  - `wal.ts`: `readTagged()` får `newer: boolean` — snapshottets `format` er over `CURRENT_FORMAT`,
    eller en post har en `source` eller `payload.action.kind`, dette build ikke kender. Sådan et
    snapshot overskrives og fjernes aldrig (`writeSnapshot` → `false`; `clear` og `reset` lader det
    ligge); sådan en post mærkes aldrig som dækket, ryddes aldrig, anvendes aldrig. Andre ugyldige
    poster droppes som i dag.
  - `SaveGame.criticalActions(): void` — bogfører forbruget til nu og kopierer journalens ventende
    poster til WAL'en med spillets `saveId` (det `critical(used)` gør i dag efter `noteEmergency`;
    `critical` kalder den). Registry: `onPaid: () => saveGame?.criticalActions()`.
  - `conflict.ts`: `ShipDigest` får `buildSpentKg: Record<Resource, number>` (replay af
    `save.actions`); `readDigest(raw: unknown): ShipDigest` (manglende felt → nuller; `repo.ts` læser
    gamle rækker gennem den). `resolveSameGame`: tabet pr. råstof er
    `max(0, (base.cargo[r] − u.cargo[r]) − max(0, u.buildSpentKg[r] − base.buildSpentKg[r]))`; den
    valgtes `parts`, `installed`, `builds`, `knownRecipes` er urørte; resten som i dag; resultatet
    tjekkes med `SaveV3Schema`. `cardSummary.cargoKg` tæller delene med; `conflictCard` regner
    tanken af `shipStats(s.ship.installed, s.ship.inheritedDrive)`.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - **Skema:** et format 3-save med 1 FRAME, 1 CARGO BAY, et byg og en `build`-post er gyldigt; de
    samme felter eller posten i et save med `format: 2` er `invalid`; hvert nyt felt med ukendt
    nøgle, negativt tal eller 1,5 er `invalid`; `schemaDrift` holder `BuildAction`, `BuildResult`,
    `GameEvents['build:action']` og `SavedBuild` mod skemaet (type og rigtige udfald).
  - **Sammenhæng (Review Focus 5):** `installed['cargo-bay']: 3`; arvet drev plus et bygget; to byg
    med én printer; `remainingS: 61` for FRAME; et drev installeret og ét i gang — hver `invalid`.
  - **Løft (Review Focus 1):** hver format 1- og 2-fixture løftes til 3 med standardværdierne; last,
    tank, tabsbrøk, verden, log og `actions` uændrede; input urørt; to løft er ens bit for bit
    (`Date.now` og `Math.random` kaster i testen); `migrate(migrate(x).save)` er et fikspunkt.
  - **Rundtur (Review Focus 7):** 2 CARGO BAY og 10 000 kg last, 2 FRAME, en TANK SECTION, tabsbrøk
    0,08, et byg 40 s inde, `playSeconds` 1 234,5 → `buildSave` → JSON → `migrate` → `applySave` i
    et nyt spil: alt ens, intet klippet, bygget færdigt 20 s senere. Sømmen leverer skrammel
    (ukendt id, 99 installeret, `remainingS` NaN): savet er stadig gyldigt.
  - **Genspilning:** start, finish og `jettison-part` giver samme `parts`/`installed`/`building` som
    det levende spil; komprimeret til et checkpoint det samme; `jettison-all` efter 2 FRAME → 0 dele.
  - **WAL (Review Focus 2):** byg startet, `onPaid` har skrevet, intet save: `loadForBoot` giver
    prisen trukket én gang og ét byg med fuld tid. Samme start både i WAL og i savet: stadig ét byg,
    prisen én gang. Start og finish i WAL: 1 FRAME, intet byg. Uden nye poster returnerer
    `mergeCritical` samme objekt som før.
  - **Nyere WAL (Review Focus 8):** et snapshot med `format: 4`: `SAVE_NEWER_TEXT`, `writeSnapshot`
    svarer `false`, nøglens bytes uændrede efter `writeSnapshot`, `clear(999)` og `reset()`. En post
    med `source: 'drone'` og én med `payload.action.kind: 'weld'`: samme besked, bytes uændrede
    efter `markCovered` og `clear`, ikke anvendt; en gyldig post ved siden af behandles som i dag.
  - **Konflikt (Review Focus 6):** den fravalgte har betalt 400 metal for en FRAME (i gang, og
    færdig): den valgtes metal, dele, ting og byg er uændrede. Betalt 400 og smidt 250 metal ud:
    den valgte mister 250. Den valgtes eget byg beholdes. Nødsignal og kannibalisering på den
    fravalgte overføres som i dag. En basisrække uden `buildSpentKg` læses som nuller.
  - **Server:** format 3 accepteres; format 1 og 2 accepteres og gemmes som 3; `format: 4` afvises
    som i dag; hvert usammenhængende save ovenfor giver 400 `invalid-save`; et konfliktvalg mod en
    `save_revisions`-række fra før format 3 giver 200.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit.
  **Godkendte assertions der ændres** (aktuelt format 2 → 3; "nyere format" 3 → 4):
  - `src/save/schema.test.ts:26`, `:423` `toBe(2)` → `toBe(3)`
  - `src/save/migrate.test.ts:55-56` forventet `{ …golden, format: 2, ship: + beamResource }` →
    samme løftet til 3; `:373`, `:385`, `:398`, `:415`, `:428` `toBe(2)` → `toBe(3)`; `:441`
    `toEqual(s)` → lig `s` løftet til 3; `:452`, `:652` `r2.migratedFrom toBe(2)` → `toBe(3)`;
    `:498` `[3, 99]` → `[4, 99]`; `:521` `format: 3` → `4`
  - `src/save/capture.test.ts:182` `toBe(2)` → `toBe(3)`; `:185`, `:458`, `:631`, `:654`, `:1060`,
    `:1342`, `:1432`, `:1439`, `:1450` `SaveV2Schema` → `SaveV3Schema`
  - `src/save/bootLoad.test.ts:245`, `:325` `SaveV2Schema` → `SaveV3Schema`; `:951`, `:963`, `:973`
    `format: 3` → `4`; `:997` `toBe(2)` → `toBe(3)`
  - `src/save/conflict.test.ts:79-84` `shipDigest` forventes med `buildSpentKg` (nuller); `:288`
    `SaveV2Schema.parse` → `SaveV3Schema.parse`
  - `src/game/SaveGame.test.ts:403`, `:1410` `SaveV2Schema` → `SaveV3Schema`
  - `src/net/SyncClient.test.ts:2691` `format: 3` → `4`; `:2797` forudsætningen
    `{ …device, format: 2, … }` → enheden løftet til 3
  - `server/save/routes.test.ts:1182`, `:1196` `format: 3` → `4`; `:1230`, `:1232` `toBe(2)` → `toBe(3)`
  - Fixtures, der bygger et aktuelt save i hånden: `src/save/conflict.test.ts:45`,
    `src/save/wal.test.ts:70`, `src/net/__fixtures__/sync.ts:43`, `server/save/routes.test.ts:71`
    og `:1142` `{ …g, format: 2, ship: + beamResource }` → `asCurrent(g)`
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite, server-suite, typecheck, `npm run build` → PASS. Commit.

### Task 6: Strandet

**Files:**
- Create: `src/game/jumpGate.ts`, `src/game/jumpGate.test.ts`
- Modify: `src/game/jumpKey.ts`, `src/game/Pilot.ts` (`:226-247`), `src/game/MapMode.ts`
  (`:140,262-294`), `src/ui/StarMap.ts` (`:330-347,1238-1252,1482-1490`), `src/game/Universe.ts`
  (`:392-436`), `src/ship/shipStats.ts` (det målte tal), `src/game/registry.ts`, tilhørende tests

**Interfaces:**
- Consumes: `stats.hasJumpDrive`, `stats.jumpRangeLy` (Task 2); `build:finished` (Task 4);
  `inheritedDrive` fra `UPGRADES[2]` (Task 5).
- Produces:
  - `jumpGate.ts`: `NO_JUMP_DRIVE_TEXT = 'NO JUMP DRIVE'`; `NO_DRIVE_CELL_TEXT = 'NO DRIVE'`;
    `outOfRangeText(rangeLy: number): string` → `OUT OF RANGE — ${Math.round(rangeLy)} LY`;
    `ALWAYS_IN_RANGE = 3`;
    `nearestSystemIds(charted: ReadonlyArray<{ id: string; position: readonly [number, number, number] }>, origin: readonly [number, number, number], originId: string | null, n?: number): string[]`
    (origo tæller ikke med; uafgjort afgøres af id);
    `type JumpGate = { ok: true } | { ok: false; reason: 'no-drive' | 'out-of-range'; text: string }`;
    `jumpGate(i: { hasJumpDrive: boolean; rangeLy: number; distanceLy: number; systemId: string | null; nearest: readonly string[] }): JumpGate`
    — uden drev altid `no-drive`; ellers `ok`, når `systemId` er blandt `nearest` eller
    `distanceLy ≤ rangeLy`.
  - `jumpKey.ts`: `JumpKeyInput` får `readonly hasJumpDrive?: boolean` (fraværende: et skrog uden
    skibstilstand hopper som i v3, ligesom `tank: null` i `paidJump`); `JumpKeyResult` får
    `{ kind: 'refused'; text: string }`; `hasJumpDrive === false` svarer `refused` med
    `NO_JUMP_DRIVE_TEXT` før alt andet.
    `Pilot.attachJump(chart, drive, ship?: { readonly stats: { readonly hasJumpDrive: boolean } })`;
    `refused` logges med tone `warn`.
  - `MapMode.jump`: først `no-drive` (før `NO CHART FIX` og origo-hintet), efter origo-tjekket
    `out-of-range`; begge logger portens tekst som `warn` og returnerer, FØR kortet lukkes.
    `MapMode` kalder `ui.setJumpGate(…)`.
  - `StarMap.setJumpGate(fn: ((sel: { id: string; distanceLy: number } | null) => JumpGate) | null)`;
    `confirmJump` uden valg og uden drev logger `NO_JUMP_DRIVE_TEXT` (`warn`); med valg sender den
    anmodningen som i dag og lukker ikke, når porten siger nej.
    `jumpCostCell(p, distanceLy, isOrigin, gate?: JumpGate)`: origo `--`, ellers `NO DRIVE`, ellers
    portens `OUT OF RANGE`-tekst (begge i advarselstone), ellers prisen; `fuelKey` tager portens
    svar med.
  - `pickStartSystem`: kandidater uden `hasAsteroidBelt` springes over, pointene er uændrede. Har
    ingen af de 24 et bælte, prøves resten af de 96 i hold à 24 (bedste med bælte i første hold,
    der har et), derefter samme søgning med dobbelt radius, højst tre gange; sidste udvej er dagens.
  - Registry: ved `build:finished` for `jump-drive` får logbogen (`upsert`)
    `{ key: 'drive:built', kind: 'note', title: 'JUMP DRIVE BUILT', body: ['built in <system> · range <n> ly'] }`.

- [ ] **Step 0 (måling):** Et script i scratch udskriver med `sampleSystemsNear(galaxy,
  fyss.position, 140, 220)` afstanden fra Fyss til de 15 nærmeste systemer, og det samme for 20
  andre seeds' startsystemer. Vælg `JUMP_DRIVE_RANGE_LY`, så mindst tre ligger inden for fra Fyss;
  notér målingen til DECISIONS (Task 10). Tallet godkendes sammen med testene.
- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - `jumpGate`: uden drev → `NO JUMP DRIVE`, også for et af de tre nærmeste; drev med 12 ly: 11,9
    og 12 → ok, 12,1 → `OUT OF RANGE — 12 LY`; 40 ly væk, men blandt `nearest` → ok; arvet (140) →
    alt på kortet ok. `nearestSystemIds`: de tre nærmeste uden origo; færre end tre → dem, der er.
  - Review Focus 11: `resolveJumpKey` med `hasJumpDrive: false` svarer `refused` uden valg, med
    origo valgt, med et gyldigt valg og med `warpIdle: false`; `Pilot` logger netop én `warn`-linje
    og sender ingen `nav:jump-requested`. Uden feltet er alle svar som i dag.
  - `MapMode.jump` (falske `ui`/`warp`): uden drev logges `NO JUMP DRIVE`, kortet lukkes ikke,
    `paidJump` kaldes ikke, tanken er urørt; uden for rækkevidde det samme med
    `OUT OF RANGE — n LY`; inden for rækkevidde som i dag.
  - `jumpCostCell`: origo `--`; uden drev `NO DRIVE` med advarsel; uden for rækkevidde
    `outOfRangeText`; ellers dagens tekst; nøglen skifter, når drevet bygges.
  - Et nyt `Universe`: `hasJumpDrive` er `false`. `v2-golden.json` gennem `migrate` og `applySave`:
    `true`, 140 ly, og et hop på 100 ly går gennem porten (Review Focus 1).
  - `build:finished` for `jump-drive`: `hasJumpDrive`, én logbogspost `drive:built`; to hændelser
    giver stadig én post.
  - Startsystemet: standard-seedet giver `Fyss` med `beltFixture`'s id og et bælte; 50 seeds har
    alle et bælte; et seed uden bælte blandt de 24 (testskriveren finder det ved at afsøge seeds
    med dagens kode og skriver det i testen) giver et system med bælte (Review Focus 12).
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit. Godkendte assertions der ændres: ingen
  forventet — hop-testene er rene (`jumpKey.test.ts`, `jumpPayment.test.ts`) eller bruger et
  `Pilot` uden skibstilstand (`Pilot.jumpKey.test.ts`); e2e hopper ikke.
- [ ] **Step 3: ⏸** "godkendt" (også tallet fra Step 0).
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite, server-suite, typecheck → PASS. Commit.

### Task 7: Skærmens regler

**Files:**
- Modify: `src/ui/resourcesState.ts`, `src/ui/resourcesState.test.ts`
- Create: `src/ui/printRows.ts`, `src/ui/printRows.test.ts`

**Interfaces:**
- Consumes: `RECIPES`, `costText`, `ITEM_NAME`, `PART_IDS`, `partWeightKg` (Task 3);
  `BuildRefusal`, `refusalText`, `PrinterView` (Task 4); `actionRow`, `READY_TEXT` (uændret).
- Produces:
  - `printRows.ts`: `interface PrintRow { readonly label: 'PRINT'; readonly text: string; readonly fill: number | null }`;
    `printStatusText(v: PrinterView): string` — `FRAME  62 %` (navn, to mellemrum,
    `Math.floor(progress * 100)`), `FRAME  HOLD FULL` mens den venter, `''` når ledig;
    `printRows(slots: readonly PrinterView[]): readonly PrintRow[]` (genbruger rækkerne; `fill` =
    `progress` mens den kører, ellers `null`).
  - `resourcesState.ts`: `USES` og `Use` fjernes; `RESOURCES_FOOTER` er Global Constraints' linje.
    `ResourcesViewInput` og `ResourcesKeyState` får de valgfri felter `parts`,
    `column: 'hold' | 'build'` (standard `'hold'`), `part: PartId | null`, `recipe: RecipeId`,
    `known: readonly PrintId[]`; visningen desuden `refusal: (id: PrintId) => BuildRefusal | null`
    og `printers: readonly PrinterView[]`.
    `ResourcesView`: `hold` som i dag; `parts: ReadonlyArray<{ part: PartId; text: string; selected: boolean }>`
    (kun dele med antal > 0, `PART_IDS`' rækkefølge, tekst `FRAME 1`);
    `build: ReadonlyArray<{ id: RecipeId; label: string; cost: string; status: string; tone: ActionTone; selected: boolean }>`
    (REFINE, REPAIR, derefter de kendte printerrækker; en ukendt opskrift vises ikke);
    `printers: readonly string[]` (`PRINTER 1  FRAME  62 %`; ledig: `PRINTER 1  IDLE`); `column`;
    `footer`. Headeren tæller delenes vægt med. Højst én række er `selected` i alt. Status:
    håndrækker fra `actionRow` som i dag; printerrækker `READY_TEXT` (tone `ready`), når
    `refusal(id)` er `null`, ellers `refusalText` (tone `blocked`).
    `ResourcesEvent` får `{ kind: 'column'; column: 'hold' | 'build' }`,
    `{ kind: 'select-part'; part: PartId }`, `{ kind: 'select-recipe'; recipe: RecipeId }`,
    `{ kind: 'build'; recipe: PrintId }`, `{ kind: 'jettison-part'; part: PartId; count: number }`.
  - Taster: `←`/`→` giver `column` (står man der, eller holdes tasten: intet). `↑`/`↓` i HOLD går
    gennem de fire råstoffer og derefter de viste dele, i BUILD gennem de viste rækker.
    `Enter`/`NumpadEnter`: råstof → `beam`; del → intet; printerrække → `build` (også når den er
    afvist; printeren svarer); REFINE/REPAIR → intet. `O`: råstof som i dag; del → `jettison-part`
    med 1, `Shift+O` med hele antallet; i BUILD intet. En markeret del, der ikke vises, tæller som
    silikat; en markeret opskrift, der ikke vises, som REFINE.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - Specens skitse (§5.6) som input: header `HOLD 3 600 / 8 000 KG`; PARTS har `FRAME 1`; BUILD har
    ti rækker med label og pris fra `RECIPES`/`costText`; fodlinjen ordret.
  - For hver `BuildRefusal`-grund er rækkens tekst `refusalText(r)` og tonen `blocked`; `null`
    giver `▸ READY`; REFINE og REPAIR er stadig `actionRow`s tekst og tone (ét eksempel pr. tone).
  - En ukendt opskrift vises ikke og kan ikke markeres. Uden dele er `parts` tom, og `↓` fra
    silikat bliver på silikat.
  - `PRINTER 1  FRAME  62 %`, `PRINTER 2  IDLE`, `PRINTER 1  COIL  HOLD FULL`; `printStatusText`
    for 0,629 er `FRAME  62 %`.
  - `→` fra HOLD giver `column build`, `←` tilbage; `→` i BUILD og en holdt `→` giver intet.
  - `↓` fra silikat med FRAME og COIL i lasten → `select-part frame` → `coil` → bliver; i BUILD
    fra REFINE ned til JUMP DRIVE og ikke længere.
  - `Enter` på FRAME i BUILD → `build frame`; på REFINE, REPAIR og en delrække → intet; holdt →
    intet. `O` på FRAME-delen → `jettison-part` 1; `Shift+O` med 3 → 3; i BUILD → intet.
  - Review Focus 13: `part: 'frame'` med 0 FRAME: `Enter` sætter strålen på silikat, `O` smider
    silikat ud; ukendt `recipe`: `Enter` gør intet.
  - Alle nuværende tastetests kører uændret uden de nye felter.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit.
  **Godkendte assertions der ændres** (`src/ui/resourcesState.test.ts`):
  - `:137` `FOOTER = '↑↓ SELECT   ENTER BEAM TAKES THIS   O JETTISON 250 KG   SHIFT+O ALL   I CLOSE'`
    → den nye fodlinje; `:308` `toContain('O JETTISON 250 KG')` → fjernes (trinnet står ikke længere
    i fodlinjen)
  - `:176-177` `'ArrowLeft'`, `'ArrowRight'` ud af `OTHER_KEYS`; `:543` `24 + 10 + 8` → `24 + 10 + 6`;
    `:544` skærmens egne taster får `ArrowLeft`, `ArrowRight`
  - `:197-208` "USES har to rækker" → `RECIPES`' to håndrækker har samme label og pris
  - `:326` `expect(v.uses).toHaveLength(2)` → `v.build` begynder med REFINE, REPAIR; `:327-332`,
    `:338`, `:349-352`, `:369`, `:377` `v.uses` → `v.build` (samme indeks og forventning); `:375`
    `need('USES')` → `RECIPES`' håndrækker
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér.
- [ ] **Step 5:** Klient-suite og typecheck → PASS. Commit.

### Task 8: Skærmen i spillet og HUD'en

**Files:**
- Modify: `src/ui/Resources.ts` (`:49`, `apply` `:223-247`, `liveView` `:254-264`, `render`
  `:302-330`, `build` `:332-405`, shots `:444-484`, CSS), `src/ui/Hud.ts` (`:641-646,905,1646-1652`,
  HUD-shots), `src/game/ActionFeed.ts`, `src/game/saveTriggers.ts`, `src/game/SaveGame.ts`
  (`:101,200-205`), `src/game/registry.ts`, tilhørende tests

**Interfaces:**
- Consumes: Task 7 (`resourcesView`, `resourcesKey`, `printRows`); Task 4 (`Printer`); Task 3
  (`applyBuildAction`); Task 5 (`build:action` i journalen).
- Produces:
  - `RESOURCES_COLUMNS = ['HOLD', 'BEAM', 'BUILD']`; `RESOURCES_PARTS_HEADING = 'PARTS'`.
  - `ResourcesOptions` får `printer: Pick<Printer, 'start' | 'settle' | 'slots' | 'refusal'>` og
    `universe.ship`. `apply`: `column`, `select-part`, `select-recipe` flytter markøren; `build` →
    `printer.start(recipe)`; `jettison-part` → `applyBuildAction` og loggen `JETTISONED · 1 FRAME`
    (antal fra `partsOut`); efter enhver udsmidning `printer.settle()`.
  - DOM: BUILD-rækkerne laves efter visningens længde og bygges om, når den ændres; PARTS står
    under HOLD, kun når der er dele; printerlinjerne står over fodlinjen. Arket ruller selv
    (`max-height`/`overflow-y`, som i dag), og den markerede række holdes synlig
    (`scrollIntoView({ block: 'nearest' })`).
  - `Hud.setPrintRows(rows: readonly PrintRow[]): void` — to rækker bygget én gang i
    handlingsblokken under REPAIR (label `PRINT`, ingen tast); en række ud over `rows.length` er
    skjult; en ledig printer har label uden tekst og bjælke. De ligger i samme element som
    MINE/REFINE/REPAIR og skjules derfor bag arket af `hudBlocks().actions`. `ActionFeed` kalder
    `hud.setPrintRows(printRows(printer.slots()))` hver frame.
  - `SaveReason` får `'build'` med samme regel som `'mined'`; `SaveGame` ønsker det ved hver
    `build:action` med `result.ok`.
  - Review-shots: `resources-build` (alle ti rækker, markøren i BUILD på CIRCUIT, blandede
    statusser, `PRINTER 1  FRAME  62 %`); `resources-parts` (tre slags dele, markøren på en del,
    to printere: `COIL  HOLD FULL` og `IDLE`); `hud-printing` (to PRINT-rækker: `FRAME  62 %` med
    bjælke og `COIL  HOLD FULL`). `resources-empty`/`-full` får beskrivelser, der siger `BUILD`.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - Åben skærm med 400 metal: `→`, `↓`, `↓`, `Enter` → én `build:action` (`build-start frame`),
    metal 0, printerlinjen `PRINTER 1  FRAME  0 %`, og et save ønskes med årsagen `build`. Uden
    metal: loggen `NEED METAL`, og rækkens status er samme tekst.
  - En del smidt ud: `JETTISONED · 1 FRAME`, én `build:action`, save ønsket; `Shift+O` med 3 →
    `JETTISONED · 3 FRAME`.
  - En ventende del: 400 kg is smidt ud på skærmen → efter samme tastetryk er delen i lasten, og
    printerlinjen siger `IDLE`.
  - Mens skærmen er åben, står printerens procent stille; efter luk og 10 spillesekunder er den vokset.
  - `ActionFeed` giver `setPrintRows` én række med én printer og to med to; teksten er
    `printStatusText` for samme plads, som skærmens linje bruger; `actionRows` giver stadig tre rækker.
  - `'build'` svarer i `shouldAutosave` præcis som `'mined'`. `KeyO` står stadig kun råt i
    `resourcesState.ts`; ingen ny `Key…` i `Input.ts`.
  - De tre nye shots er registreret, og deres statusser er dem, `buildRefusal` giver for netop den
    last (som M-2-testen for de gamle shots).
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit.
  **Godkendte assertions der ændres** (`src/ui/Resources.test.ts`):
  - `:342-344` testens titel og `toEqual(['HOLD', 'BEAM', 'USES'])` → `['HOLD', 'BEAM', 'BUILD']`
  - `:888`, `:893`, `:907` `sheetNow(g).uses[0]` → `sheetNow(g).build[0]` (REFINE; samme forventning)
  - `src/ui/actionRows.test.ts`: ingen — 3-tuplen består; PRINT-rækkerne er deres egen funktion
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér DOM og CSS i HUD'ens noir-stil.
- [ ] **Step 5:** `npx vite build`; `node scripts/shoot.mjs resources-empty resources-full
  resources-build resources-parts hud-printing --width 1280 --height 700 --out review/v5-plan1-task8`
  og igen ved 1920×1080; kig på billederne (intet klippet, fodlinjen hel, ti BUILD-rækker synlige
  eller rullet rigtigt); send dem til ejeren. Suiter og typecheck → PASS. Commit.

### Task 9: Tre småting fra v4's slutreview

**Files:**
- Create: `src/ui/pointerLock.ts` og test
- Modify: `src/game/Belt.ts` (`:236`), `src/game/Cruise.ts` (`:125-132,621-622`),
  `src/ui/hudBlocks.ts`, `src/ui/Hud.ts` (`setBlocks`, `:1001`), `src/ui/Resources.ts` (`:242-244`),
  `src/ui/Pause.ts` (`:262-274`), `src/game/registry.ts`, tilhørende tests

**Interfaces:**
- Produces:
  - `Belt.firstRockTarget(fieldId: string, world: Vec3Like, minKg = 1_000, prefer: Resource = 'ice'): string | null`
    — nærmeste sten med mindst `minKg` tilbage af `prefer`, ellers nærmeste sten. `CruiseOptions`
    får `readonly beam?: () => Resource` (registry: `() => mining.beamResource`, sent bundet som
    `critical`); `Cruise` giver den videre som `prefer`.
  - `HudBlocks` får `readonly deltaV: boolean` (`false` bag arket); `Hud.setBlocks` skjuler
    PROP-blokkens Δv med samme klasse som de andre blokke.
  - `requestPointerLockQuietly(el: { requestPointerLock?: () => unknown } | null): void` (det
    `Pause.requestLock` gør i dag; `Pause` kalder den). `ResourcesOptions` får
    `canvas?: { requestPointerLock?: () => unknown } | null`; ved `close` kaldes den efter
    `modes.go('flight')`.

- [ ] **Step 1 (fase A): Skriv de fejlende tests:**
  - `firstRockTarget(…, 1_000, 'metal')` vælger nærmeste sten med ≥ 1 000 kg metal, selv når en
    is-sten er nærmere; findes ingen, nærmeste sten; uden `prefer` som i dag. `Cruise` ved ankomst
    til et felt med strålen på metal udsender `target:changed` for metal-stenen.
  - `hudBlocks('resources').deltaV` er `false`; `flight`, `map`, `review` → `true`.
  - `requestPointerLockQuietly` kalder én gang; et afvist løfte og et kast sluges; `null` gør
    intet. Skærmen lukket med `I` og med `Esc`: bedt om lås netop én gang, efter at tilstanden er
    `flight`; åbning og lukning til et review-shot beder ikke.
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit. **Godkendte assertions der ændres:**
  `src/ui/hudBlocks.test.ts:62` `toEqual({ cargo: false, actions: false, log: true })` →
  `{ cargo: false, actions: false, deltaV: false, log: true }`; `:67`
  `{ cargo: true, actions: true, log: true }` → med `deltaV: true`.
- [ ] **Step 3: ⏸** "godkendt".
- [ ] **Step 4 (fase B):** Implementér; `hudBlocks.ts`' kommentar om, at Δv står stille, rettes.
- [ ] **Step 5:** Klient-suite og typecheck → PASS. Commit.

### Task 10: Opslag, e2e og afslutning

**Files:**
- Modify: `src/ui/pauseState.ts` (`:127`) og test, `README.md`, `scripts/e2e-cloud.mjs`,
  `docs/v5/DESIGN.md`, `docs/v5/DESIGN-1-stranded.md`
- Create: `docs/v5/DECISIONS.md`, `docs/v5/PLAN.md`

- [ ] **Step 1 (fase A): Skriv de fejlende tests:** pausearkets `I`-linje hedder
  `RESOURCES — HOLD, BEAM, BUILD, JETTISON`; arket har stadig 24 linjer og ingen ny tast.
  **Godkendte assertions der ændres:** `src/ui/pauseState.test.ts:603`
  `RESOURCES_TEXT = 'RESOURCES — HOLD, BEAM, JETTISON'` → den nye tekst (titlen i `:675` følger med).
- [ ] **Step 2:** Run → FAIL; typecheck ren; commit.
- [ ] **Step 3: ⏸** "godkendt", også af e2e-ændringen i Step 5.
- [ ] **Step 4 (fase B):** Implementér. README: strandet start, BUILD og PARTS, `←`/`→`.
- [ ] **Step 5:** `scripts/e2e-cloud.mjs` (ændring i en godkendt acceptanstest). Scenarie 1 får
  forrest: `J` i et nyt spil logger `NO JUMP DRIVE`. Efter at strålen står på METAL: min mindst
  400 kg metal, åbn `I`, `→`, vælg FRAME, `Enter`, kræv `PRINTER 1  FRAME`; genindlæs og kræv, at
  linjen stadig er der, og at metallet er trukket én gang; vent på `BUILT · FRAME` og kræv
  `FRAME 1` under PARTS; genindlæs og kræv det igen. Nyt scenarie: `v2-golden.json` lagt i lageret
  før opstart → vælg et system på kortet → `J` → `JUMP AUTHORISED`. Øvrige krav er uændrede.
- [ ] **Step 6:** Klient-suite, server-suite, typecheck, `npm run build`, `npm run e2e:cloud`.
- [ ] **Step 7:** `docs/v5/DECISIONS.md` (fortsætter v4's numre). **D55:** tilgang B, egen printer,
  tidskompression gælder byg. **D56:** skibets tal udledes af `installed`; priser af
  referencekapaciteten; målingen og det valgte `JUMP_DRIVE_RANGE_LY`. **D57:** format 3 — `build`
  som egen kilde, valgfrit `checkpoint.build`, sammenhængstjek i det delte skema, WAL-reglen
  (afgør D54's åbne punkt), og at en senere ændring af en pris, en tid eller et loft ændrer
  betydningen af gamle saves og kræver et formattrin (delplan 5). **D58:** konfliktreglen.
  **D59:** afvisningernes rækkefølge og de tekster, specen ikke gav. `docs/v5/PLAN.md`:
  overblikstabel for de fem delplaner (✅ ud for 1). DESIGN-noter om punkterne nedenfor.
- [ ] **Step 8:** Afsluttende review af hele grenen (mest kapable model) mod Review Focus 1–13, én
  rettelsesrunde, Saga. Push og merge kun på ejerens ord.

---

## Åbne punkter til ejeren (afgjort af planen; kan underkendes før Task 3)

1. **Skitsen i §5.6 modsiger §5.5:** FRAME står som `▸ READY`, mens printeren er optaget. Planen
   spørger i rækkefølgen loft → pris → plads → printer, så rækken siger, hvad der mangler, før
   den siger `PRINTER BUSY`; skitsens FRAME-række ville vise `PRINTER BUSY`.
2. **`HOLD FULL` ved start kan ikke opstå** med §5.4's tal: en del vejer det, den kostede, så
   betalingen frigør altid pladsen. I praksis er `HOLD FULL` kun ventestatus.
3. **`OUT OF RANGE — n LY`:** specen siger ikke, om `n` er målets afstand eller drevets rækkevidde.
   Planen bruger rækkevidden (afstanden står i panelet).
4. **Tekster, specen ikke giver:** `JETTISONED · 1 FRAME`, `PRINTER 1  IDLE`, logbogsposten
   `JUMP DRIVE BUILT`, pausearkets `RESOURCES — HOLD, BEAM, BUILD, JETTISON`, `UNKNOWN RECIPE`.
5. **Tingens sidste tilladte eksemplar i en printer** vises som `PRINTER BUSY`, ikke `BUILT`.
6. **Et byg i printeren er ikke last:** nødsignal og kannibalisering tager delene i lasten, ikke
   bygget og ikke en del, der venter i printeren.
7. **Konflikt:** dele, den fravalgte enhed mistede, overføres ikke som tab; kun de fire råstoffer,
   som i dag, minus det, der blev betalt til byg.
8. **Nyere WAL-snapshot:** det ældre build får intet WAL-snapshot i den session (`writeSnapshot`
   svarer `false`); lageret gemmer som normalt.
9. **HUD'ens CARGO-total** tæller delene med, men viser kun de fire råstoflinjer.

## Rettelser til kodehenvisninger i spec og opgave

- `resourcesState.ts`: `USES` `:69`, `RESOURCES_FOOTER` `:78`, `ResourcesView` `:82`, `resourcesKey`
  `:171`. `Resources.ts`: `RESOURCES_COLUMNS` `:49`, de to faste brugsrækker `:387`, `build()`
  `:332-405`, `render()` `:302-330`.
- Nødsignalet er ikke en pris, men et fyld på 5 % af den AKTUELLE kapacitet (`emergency.ts:106`).
- `conflictScreen.ts` kan først læse savets `installed` i Task 5.
- Nye `CargoAction`-slags før Task 5 ville bryde `schemaDrift.test.ts`' typevagt og
  `actionJournal.ts`; derfor er byg en egen union og en egen journalkilde.
- Spec §6's punkter om `actionRows.test.ts` og "et nyt skib kan hoppe" er tomme: 3-tuplen består,
  og ingen vitest-test bygger et nyt spil og hopper. Uden for §6, men nødvendige:
  `src/ui/hudBlocks.test.ts:62,67` (Task 9) og `src/ui/pauseState.test.ts:603` (Task 10).

## Self-review

- **Spec-dækning:** §5.1 → Task 1 (gemt i 5). §5.2 → Task 2 (gemt i 5). §5.3 → Task 6 (arvet drev:
  5). §5.4 → Task 3 (lofter håndhævet i 4 og 5). §5.5 → Task 4 (journal, WAL, checkpoint,
  `mergeCritical`: 5). §5.5a → Task 5. §5.6 → Task 7, 8. §5.7 → Task 8. §5.8 → Task 5. §5.9 →
  Task 9. §6 → listerne i Task 5, 7, 8, 9, 10. §7 → Review Focus 1–7. §8 → Step 0 i Task 6 og
  navnene i hver tasks Interfaces.
- **Navne på tværs:** `PrintId` er det, printeren, `BuildAction`, `SavedBuild`, `knownRecipes` og
  `build:finished` bærer; `RecipeId` bruges kun af tabellen og skærmens markør. `build:action`
  (Task 3) og `build:finished` (Task 4) er to hændelser. `shipStats.ts` og `ShipState.ts` adskiller
  sig i mere end store bogstaver (D50).
- **Review Focus:** alle 13 linjer har en test i den nævnte task.
- **Ikke placeret eller svagt:** (a) rulning af en lang BUILD-liste bedømmes kun på shots. (b)
  "Første gang drevet er færdigt, logges det" er `BUILT · JUMP DRIVE` plus logbogsposten; specen
  giver ingen særskilt tekst. (c) Overblikkets "systemer med en ankomst i logbogen regnes som
  opdaget" hører til delplan 3. (d) `JUMP_DRIVE_RANGE_LY` er foreløbig (15) fra Task 2 til Task 6.
