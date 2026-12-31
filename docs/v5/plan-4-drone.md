# Delplan 4: Noget arbejder for dronen — plan

**Mål:** op til fire minedroner, der arbejder på spilletiden, også når spilleren er væk.
**Spec:** [DESIGN-4-drone.md](DESIGN-4-drone.md). **Udførelse:** i sessionen, tests først, ét uafhængigt
review til sidst.

## Faste regler

- **Den færdige drone er en del** (`'drone'` i `PART_IDS`). Vægt, udsmidning, nødsituation og ventende print
  gælder derfor uden ny kode. Loftet på fire tæller udsatte + i lasten + i printere (`buildRefusal`).
- **Lager og tømning skifter altid sammen**, i samme kald (`advance` i `src/ship/drone.ts`). Et save
  behøver derfor intet tidsstempel pr. drone. Tiden er forskellen i `universe.playSeconds`.
- **Stenene i et felt afhænger kun af system-id, seed og feltnummer** (`fieldRocks`), så en drone i et andet
  system regnes uden at indlæse systemet.
- **Journalkilden `drone`** har fire handlinger: `place`, `haul`, `pack` og `work` (det samlede udbytte siden
  sidst, én post pr. drone pr. save). Hver post bærer dronens tilstand bagefter og det, der blev taget fra
  stenene. `place`, `haul` og `pack` går i WAL'en med det samme.
- **`L` på en drone parkerer ved dens sten**, og `B` måler afstanden til stenen. Dronen svæver selv om på
  skibets side. Ellers kunne den ligge bag stenen.
- Format 5 er frosset. Format 6 = format 5 + `world.drones`, delen og opskriften `drone`, journalkilden
  `drone`. Format 4 og 5 får deres egne, udskrevne id-lister. WAL-poster fra format 5 løftes også.
- Konflikt: det valgte saves droner og dele beholdes; tømte sten forenes som før.

## Opgaver

- [x] 1. `fieldRocks` (`src/gen/belt.ts`) og `src/ship/drone.ts`: tal, id, tilstand, `advance`.
- [x] 2. Opskrift, del, loft: `recipes.ts`, `printRules.ts`, `cargo.ts`, `Printer`.
- [x] 3. Save-format 6: skema, løft, replay, WAL-fletning, capture, konflikt, autosave-grund `drone`.
- [x] 4. `src/game/Drones.ts`: arbejde, sæt ud, hent, pak ned, log. `WorldState.deplete`.
- [x] 5. `B` ved en drone (`Mining`, `actionRows`), mål, kort, cruise, `L`, `T` (`src/game/places.ts`).
- [x] 6. Ressourceskærmen: `DRONES`, sæt ud og pak ned med bekræftelse.
- [x] 7. Model og stråle (`src/render/SiteModels.ts`).
- [x] 8. Uafhængigt review, bevis D1–D12 i `docs/v5/proof-4/`.

## Særligt at teste

- Dronen og spilleren miner samme sten i samme frame.
- Genindlæsning mellem en afhentning og det næste save.
- To droner ved samme sten, og en drone, hvis sten spilleren tømmer.
- En drone, der pakkes ned og sættes ud igen, får det samme nummer: gamle poster må ikke ramme den nye.
- `HOLD FULL` ved nedpakning, og bekræftelsen glemmes, når man vælger noget andet.
- Fire droner i samme felt på systemkortet: navnene må ikke ligge oven i hinanden.
