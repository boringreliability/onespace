# oneSpace v5 efter delplan 1: samlet spilbarhedsgennemgang

Gennemgangen er lavet 2026-12-19 på main `65520d4` (tree = v5 `5ae0fd4`) af fire agenter, der kun har læst i repoet.
**Vist** betyder, at påstanden er kørt i et script eller en test, set på et skærmbillede eller citeret fra koden.
**Skøn** betyder, at den er udledt.
De punkter, der er markeret med ✔, har jeg efterprøvet selv.

## Konklusion

Delplan 1 holder, hvad den lovede.
- 12 af 13 af dens egne punkter er opfyldt, og 1 er delvist opfyldt.
- Vejen til drevet findes, og intet blokerer den.
- Saves og production er robuste.

Første akt rammer endnu ikke sit mål. Den er **cirka 10 gange for kort**.
Strandingen føles desuden **for meget som en låst tast**.
Begge dele er input til delplan 2 og 5. Ingen af dem er fejl i det, delplan 1 skulle levere.

## 1. Vejen og tiden (agent 1)

- **Vejen findes (vist).** Et script med de rigtige moduler gennemførte alle 15 byg, fra standard-seedet (Fyss) til `hasJumpDrive`.
- **Drevet koster 3 600 metal, 1 200 silicate og 240 rare, og printetiden er i alt 1 680 s ✔.**
  - Mining af det hele tager cirka 34 s.
  - To sten i det nærmeste felt dækker alt.
- **Tid for en spiller, der kender vejen (skøn):**
  - Cirka 10–14 min, hvis man printer ved ×100 nær en planet.
  - Cirka 32–36 min, hvis man bliver i bæltet.
  - Målet er "et par aftener".
- **Rare er ikke knap ✔.** Hver sten har 0–3 % rare (`gen/belt.ts:178`), og 39 % af stenene har alene nok til hele drevet.
- **×100 er spærret i hele bæltet (vist).** Ingen bæltefelter ligger inden for en planets indflydelsessfære.
  - Den, der bliver i bæltet, venter cirka 24 minutter på printeren. Det er anti-målet "Ventespil".
  - DESIGN-1 §5.1 siger "afvist nær sten", men det er hele bæltet, der er spærret.
- **Byg kan ikke sættes i kø.** Man skal starte 15 byg i hånden, og tiden står stille, mens skærmen er åben.
- **G4 "ægte valg" har intet at vælge imellem endnu.** CARGO BAY, BEAM EMITTER og PRINTER er unødvendige på vejen til drevet.

## 2. Låst dør i browseren (agent 2, 39 skærmbilleder i `2-ui/shots/`)

| Kan spilleren se … | Dom |
|---|---|
| (a) at dronen er strandet | Delvist. HUD'en er tavs ved start. Det ses kun ved et tryk på J (en loglinje i 6 s) eller på kortet (`NO DRIVE`). |
| (b) hvorfor | Ja, men kun når spilleren spørger. |
| (c) hvad drevet kræver | Ja, når I er åbnet. BUILD-tabellen viser hele kæden. |
| (d) første skridt | Delvist. "Min metal" kan udledes, men vejen til at mine er uklar. |

**Fund:**
1. **Afvisningerne er usynlige eller langt væk.**
   - Enter på galaksekortet viser intet, fordi loglinjen ligger bag kortet (`StarMap.ts:1277` ✔ udsender til loggen).
   - `NEED FRAME` og `NEED METAL` lander uden for Resources-arket.
2. **Der står "låst tast" flere steder.**
   - Pauseskærmen viser `J  NO JUMP DRIVE`, og kurskortet viser `[ENTER] NO JUMP`.
   - Intet sted peger videre til I/BUILD.
   - Drevet er sidste række i BUILD og fremhæves ikke som målet.
   - `CIR` er forkortet, og byggetiden står ingen steder.
3. **Vejen til metal kan være en blindgyde (ikke afklaret).**
   - Strålen står på ICE fra start.
   - BELT viser ikke sine råstoffer, og Tab vælger måner, ikke sten.
   - Cruise mod BELT nåede ikke frem på 50 s, og L gav `AUTOPILOT DENIED — NO WORLD IN RANGE`.
   - Agenten nåede ikke at mine på 3 minutter.
   - Det kan skyldes betjeningen. Agent 1 regner med 39 s cruise.
   - **Det skal ejeren afprøve.**

**Mindre fund:**
- **Mulig tilstandsfejl i kortet:** sort skærm uden HUD og rækker på BUSY efter Esc+Esc. Den er ikke reproduceret og var muligvis forårsaget af syntetiske hjul-events.
- **Overlap:** loglinjer ligger oven i kortets footer.
- **WebGL:** mange advarsler af typen "feedback loop" ved åbning af Resources.

## 3. Designmål mod kode (agent 3)

- Delplan 1: 12 punkter opfyldt, 1 delvist (Låst dør), 0 ikke opfyldt.
- G1–G3 er opfyldt, og G4 er delvist opfyldt. G5–G7 er udskudt efter planen. Ingen beslutning fra ejeren modsiges af koden.
- **"Saml nok og tryk" (vist):** den eneste måde, anti-målet brydes på inde i spillet, er at JUMP DRIVE og dets tre dele er `knownFromStart: true` og kun koster råstoffer fra bæltet.
- **Det præcise hul, delplan 2 skal lukke:**
  1. En ny del, som drevet kræver, med `knownFromStart: false`. Agent 3 anbefaler en fjerde del frem for at låse COIL eller CIRCUIT, fordi de også bruges andre steder.
  2. En afvisningstekst, der siger, at delen kræver et fund. Ellers rammes "Låst dør" igen.
  3. `ShipState.learn(id)` findes ikke. Den skal journalføres og WAL-beskyttes som byg. Viden må aldrig gå tabt.
  4. Save-format 4: `PrintIdSchema`, `consistency.ts` og `UPGRADES[3]` skal ændres, og der skal tages stilling til v3-saves, der allerede har drevet.
  5. Steder findes slet ikke: der er ingen generator, intet felt i `WorldSchema`, Scanner kan ikke scanne steder, landing kan kun REFINE og REPAIR, og `pickStartSystem` garanterer ingen steder.
  6. `Resources.ts:719,732` hardkoder `known: PRINT_IDS` til review-skud.
- **Første hop** får ingen særskilt logbogspost. Kun `JUMP DRIVE BUILT` findes.

## 4. Saves og production (agent 4)

- **v4-saves:** de loader, beholder 140 ly og kan hoppe. Det gælder lokalt, via WAL'en og i skyen (vist, 343 tests og prober). En v4-save fra midt i et print kan ikke findes, fordi v4 ikke havde nogen printer.
- **Crash midt i et print:** intet betales to gange, og intet fordobles (vist). Ved et hårdt kill kan den tid, printet har kørt, gå tabt (`bootLoad.ts:154` genstarter med fuld tid). Det kan være op til de 600 s for drevet.
- **Production = main, byte for byte (vist):** index.html og alle 6 assets har samme sha256. Gæsten loader uden JS-fejl.
- **Risici:**
  1. **En v4-fane åben på tværs af deployet:** v4's WAL overskriver v5's snapshot, og `reset()` sletter v5's byg-poster. Intet tvinger en genindlæsning, fordi der hverken er build-id-tjek eller Cache-Control.
  2. **Ingen HTTP-cache, og sourcemaps er offentlige (D51(e)):** cirka 794 KB gzip hentes ved hvert besøg, og ukendte asset-stier svarer 200 med HTML.
  3. **Cloud-stien for v4-saves** har ingen e2e-test.

## Anbefalinger til næste skridt

**Til designet af delplan 2 (Steder):**
- Drevet skal kræve en del, man først kan lære gennem et fund.
- Afvisningen skal sige, at et fund mangler, og pege mod scanning.
- Overvej, om ×100 skal være mulig i bæltet, så printeren ikke giver ventespil.

**Små UX-rettelser, der kan tages før eller i delplan 2:**
- Afvisningen skal kunne ses i kortet og på Resources-arket.
- `NO JUMP DRIVE` skal pege videre: "PRINT ONE — [I] BUILD".
- Drevet skal stå øverst eller fremhæves som målet i BUILD.
- `CIR` skal skrives ud.

**Til delplan 5 (balance):** knaphed på rare, mængder pr. drev og byg-kø.

**Til ejeren:** spil selv en aften. Tjek især vejen fra start til den første sten, der mines (fund 2.3), og kortets tilstand efter Esc+Esc.
