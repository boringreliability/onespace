# oneSpace v5, delplan 1: strandet og udviklende

*Design 2026-11-23. Overblik og hensigt: [DESIGN.md](DESIGN.md) (godkendt af ejeren 2026-11-23).
Markeringer: **[ejer]** = ejeren har besluttet det. **[Claude]** = min beslutning, som ejeren kan
underkende. Alt andet ligger åbent for bygherren.*

## 1. Hensigt

Efter denne delplan vågner en ny spiller uden hop-drev, kan se hvad drevet kræver, og bygger sig frem
til det med printeren om bord: råstoffer bliver til dele, dele bliver til ting, og ting gør dronen
bedre. Det er første gang, ressourcerne kan bruges til andet end brændstof og reparation.

Delplanen er en mellemstation **[Claude]**: drevet kan her bygges af det, bæltet giver. Kravet om et
fund ved en udpost-rest kommer med delplan 2. Tallene er foreløbige; de lægges fast i delplan 5.

## 2. Mål, ikke-mål og anti-mål

**Mål**
- **M1** Et nyt spil har intet hop-drev; et v4-save har.
- **M2** Skibet ejer sine tal: tankkapacitet, lastkapacitet, minerate, hop-rækkevidde, antal printere.
- **M3** Spillet har en fortløbende spilletid, der aldrig nulstilles.
- **M4** Opskrifter er data: én tabel driver skærmen, printeren og HUD'en.
- **M5** Et byg arbejder, mens dronen flyver **[ejer]**.
- **M6** Ressourceskærmens højre kolonne er en liste, man vælger og bygger fra.
- **M7** Save-format 3, og v4-saves løftes uden tab.
- **M8** Tre småting fra v4's slutreview rettes (§5.9).

**Ikke-mål:** vrag og udposter (delplan 2), tåge over kortet (3), minedronen (4), endelige tal (5),
at annullere et byg, en byggekø, nye flyvetaster.

**Anti-mål**
- **Låst dør:** afvisningen af et hop skal sige, hvad der mangler, og skærmen skal vise vejen.
- **Ventespil:** et byg må aldrig tvinge spilleren til at sidde og se på en bjælke; han skal kunne
  flyve og mine imens.
- **To sandheder:** skærmen, HUD'en og loggen må aldrig være uenige om, hvad der bygges, og hvad det
  koster (DESIGN-6 §7.1 gælder videre).
- **Tabt fremdrift:** et byg, der er betalt, må ikke forsvinde ved genindlæsning, konflikt eller
  crash.
- v4's og v5-overblikkets anti-mål gælder uændret.

## 3. Nuværende tilstand (målt i koden)

- **Hop har ét samlingspunkt:** `J` (`Pilot.onJumpKey`) og Enter på kortet (`StarMap.confirmJump`)
  udsender begge `nav:jump-requested`; eneste lytter er `MapMode.jump` (`src/game/MapMode.ts:156,
  262-294`), som kalder `paidJump`. Der findes ingen rækkevidde; afstanden pr. system kendes
  (`StarMap.ts:612-615`).
- **Nyt spil:** `Universe` bygger `Propellant(PROBE_TANK_CAPACITY_KG, START_FILL)` og
  `Cargo(CARGO_CAPACITY_KG)` (`src/game/Universe.ts:195,287`). Begge har `readonly` kapacitet.
  Eneste tal, skibet ejer i dag, er `capacityLossFrac`. `src/ui/conflictScreen.ts:73` regner med den
  faste konstant.
- **Minerate:** modulkonstant `MINE_RATE_KG_S = 150` uden parameter (`src/game/extraction.ts:13`).
- **Tid:** `orbitTime` nulstilles ved hvert systemskift (`Universe.ts:484`). `simulatedSeconds` er
  spillets tid pr. frame: 0 i pause, på kortet og i foto; ×10/×100 under tidskompression, højst
  3,33 s pr. frame (`Universe.ts:643-704`). På ressourceskærmen ticker `universe` slet ikke
  (`src/game/gating.ts:37`), så tallet beholder sin sidste værdi og må ikke læses af et modul, der er
  vågent dér. `universe` ticker i cruise og hop, men også i `title`, `boot` og `review`. Der er intet
  fortløbende ur.
- **Tidsbestemte handlinger:** REFINE (8 s) og REPAIR (10 s) har én fælles plads i `Mining` og
  afbrydes af cruise, hop, pause og enhver skærm (`src/game/Mining.ts:391-399,593-655`).
- **Last:** `Cargo` ændres kun gennem `applyCargoAction`; hver handling journalføres og kan afspilles
  (`src/ship/cargo.ts`, `src/save/replay.ts:90-160`, med udtømmende `never`-tjek).
- **Skærmen:** `USES` er en frossen tabel med to rækker; kun de fire HOLD-rækker kan vælges; DOM'en
  bygger præcis to brugsrækker (`src/ui/resourcesState.ts:73,191`, `src/ui/Resources.ts:399`).
- **HUD:** handlingsrækkerne er en fast 3-tupel hele vejen (`src/ui/actionRows.ts:208`,
  `src/ui/Hud.ts:905`).
- **Taster:** alle 26 bogstaver er optaget (D54f).
- **Startsystemet:** `pickStartSystem` garanterer intet bælte; at Fyss har et, er målt, ikke sikret.
  Fyss er låst af ca. 29 testfiler og tre save-fixtures.
- **WAL:** et snapshot i et nyere format bliver til `null` uden besked, og poster med ukendt slags
  droppes stille (`src/save/wal.ts:206-219`). `mergeCritical` genskaber kun tank og last
  (`src/save/bootLoad.ts:100-170`).
- **Konflikt:** ved et valg overføres kun den fravalgte grens tab; gevinster ignoreres (D43/D45,
  `src/save/conflict.ts:79-96`). Serveren gemmer et `shipDigest` pr. revision som JSONB
  (`server/save/repo.ts:118`).
- **Priser:** spool, cruise, hop, nødsignal og kannibalisering er brøkdele af tankens grundkapacitet
  (`src/ship/travelCost.ts:38-60`, `src/ship/cargo.ts:226`).

## 4. Tilgange

Hvordan et byg kører, mens dronen flyver:

- **A. Udvid `Mining`'s ene plads.** Mindst kode, men `Mining` sover uden for flyvning og afbryder
  ved cruise, og et byg skal netop overleve cruise.
- **B. En selvstændig printer** med egne pladser, der tæller ned på den fortløbende spilletid.
  REFINE og REPAIR bliver i `Mining`, som de er.
- **C. Flyt også REFINE og REPAIR til printeren.** Én mekanisme, men ændrer v4-adfærd, som ejeren har
  prøvet og godkendt, og rører mange godkendte tests.

**Valgt: B [Claude].** Et byg og en raffinering opfører sig forskelligt med vilje: det ene er
minutter i baggrunden, det andet sekunder i hånden. De står i samme tabel og samme liste, som
overblikket kræver (§5.3 dér); tabellen siger pr. række, om den udføres i hånden (REFINE, REPAIR,
uændret v4-adfærd i `Mining`) eller af printeren.

## 5. Designet

### 5.1 Fortløbende spilletid

- Et tal, `playSeconds`, der kun vokser. Det tæller spillets tid (`simulatedSeconds`), ikke vægur:
  det står stille i pause, på kortet, i foto, på ressourceskærmen, på titelskærmen, under opstart og
  i review shots, og det nulstilles ikke ved systemskift. Det tæller i flyvning, cruise og hop.
- **Tidskompression gælder også printeren [Claude].** Ved ×100 bygger den 100 gange hurtigere.
  Begrundelse: verden er én; planeterne flytter sig også 100 gange hurtigere. Det gør ventetid til
  noget, spilleren selv kan fjerne, så tempoet kommer fra at skaffe råstoffer. Kompression er
  allerede afvist nær sten, under fremdrift, i cruise og i hop. Kan omgøres i delplan 5.
- Gemmes i savet.

### 5.2 Skibet ejer sine tal

En skibstilstand med: tankens grundkapacitet, lastkapacitet, minerate, `hasJumpDrive`, hop-rækkevidde
(lysår), antal printere, dele i lasten, kendte opskrifter, installerede ting og igangværende byg.

- Standardværdier er dagens konstanter. Alle, der læser konstanterne i dag, læser tilstanden
  (herunder konfliktskærmen).
- **Én sandhed [Claude]:** savet gemmer, hvor mange af hver ting der er installeret; tallene regnes
  ud af det (standard + summen af de installerede). De gemmes ikke ved siden af.
- `capacityLossFrac` virker som før, oven på den aktuelle grundkapacitet.
- **Priser følger ikke tankens størrelse [Claude].** Spool, cruise, hop, nødsignal og
  kannibalisering regnes af en fast referencekapacitet (dagens 20 000 kg), ikke af den aktuelle. En
  større tank giver dermed flere hop og ikke bare dyrere hop. For et skib uden TANK SECTION er
  priserne præcis som i dag (R17 uændret).
- En ting installeres i det øjeblik, den er færdig, og ændrer tallet med det samme.
- Ved indlæsning sættes kapaciteten, før indholdet lægges i, så en last over 8 000 kg ikke klippes.

### 5.3 Strandet

- Nyt spil: intet drev. Et v4-save får et **arvet drev** med rækkevidde lig hele kortet (140 ly);
  det tæller som JUMP DRIVE-loftet nået, så det ikke kan bygges om til et kortere.
- **Afvisning:** `NO JUMP DRIVE` som én advarselslinje, for både `J` og Enter på kortet, før kortet
  lukker; kortet bliver åbent. Den kommer før alle andre svar på `J`, også før
  `SELECT A SYSTEM ON THE CHART — M`, som i dag afgøres et andet sted (`src/game/jumpKey.ts:36`).
  Kortets `JUMP COST`-celle viser `NO DRIVE`.
- **Rækkevidde:** et mål uden for rækkevidde afvises med `OUT OF RANGE — n LY`, og cellen viser det.
  De tre nærmeste systemer er altid inden for rækkevidde, uanset afstand, så intet startsystem (heller
  ikke med `?seed=`) er en blindgyde. Drevets tal måler bygherren.
- Første gang drevet er færdigt, logges det, og logbogen får en post.
- **Startsystemet [Claude]:** `pickStartSystem` kræver et bælte som filter, uden at ændre pointene,
  så standard-seedet stadig giver Fyss; en test låser begge dele. Har ingen af de 24 kandidater et
  bælte (andre seeds), udvides søgningen, til én har.

### 5.4 Opskrifter, dele og ting

Én tabel. En række har: id, navn, pris (råstoffer og/eller dele), byggetid i spillesekunder, og
resultat (en del i lasten, eller en ting, der installeres). Foreløbige rækker **[Claude]**:

| Opskrift | Pris | Tid | Resultat |
|---|---|---|---|
| FRAME | 400 metal | 60 s | del |
| CIRCUIT | 300 silikat + 20 rare | 90 s | del |
| COIL | 300 metal + 40 rare | 90 s | del |
| CARGO BAY | 3 FRAME | 180 s | lastkapacitet +4 000 kg |
| TANK SECTION | 3 FRAME + 1 CIRCUIT | 180 s | tankens grundkapacitet +5 000 kg |
| BEAM EMITTER | 2 COIL + 1 CIRCUIT | 240 s | minerate +75 kg/s |
| PRINTER | 4 FRAME + 2 CIRCUIT + 1 COIL | 300 s | én printer mere |
| JUMP DRIVE | 6 FRAME + 4 COIL + 4 CIRCUIT | 600 s | `hasJumpDrive`, rækkevidde |

- **Dele vejer og ligger i lasten.** En del vejer det, den kostede i råstoffer **[Claude]**. Dele
  tæller med i `HOLD n / kapacitet`, kan smides ud, og følger lasten ved nødsignal og kannibalisering.
- **Ting ligger ikke i lasten.** De er installeret og kan ikke mistes.
- **Lofter [Claude]:** hver ting kan bygges et begrænset antal gange (forslag: CARGO BAY 2,
  TANK SECTION 2, BEAM EMITTER 2, PRINTER 1 ekstra, JUMP DRIVE 1). Loftet står i tabellen.
- **Kendt eller ikke:** alle otte er kendt fra start i denne delplan. Tabellen har feltet, så
  delplan 2 kan gøre en opskrift afhængig af et fund.
- REFINE og REPAIR er rækker i tabellen, mærket som håndhandlinger (§4); deres pris, tid og adfærd
  er v4's.

### 5.5 Printeren

- En printer har én plads. Et byg startes, hvis opskriften er kendt, loftet ikke er nået, en printer
  er ledig, og prisen er i lasten; for en del også, at der bliver plads til den.
- **Prisen trækkes, når bygget starter**, alt eller intet. Et byg kan ikke annulleres **[Claude]**.
- Bygget tæller ned på `playSeconds`. Det fortsætter under flyvning, mining, cruise og hop, og står
  stille, når spilletiden står stille.
- Når det er færdigt: delen lægges i lasten, eller tingen installeres; én loglinje
  (`BUILT · FRAME`). Er lasten blevet fuld imens, venter delen i printeren, pladsen er optaget, og
  status siger `HOLD FULL` — intet går tabt. Delen lægges selv i lasten, så snart der er plads; der
  er ingen særskilt handling for at hente den.
- **Afvisninger** siger hvorfor, med samme ord på skærmen og i loggen: `NEED METAL`, `NEED FRAME`,
  `PRINTER BUSY`, `HOLD FULL`, `BUILT` (loftet nået).
- At starte og fuldføre et byg er handlinger, der journalføres og kan afspilles, som lastens
  handlinger i dag. Et betalt byg overlever genindlæsning og WAL-genopretning; checkpoint og
  `mergeCritical` udvides, så en byg-start, der kun nåede WAL'en, genskabes.
- Printeren genbruger ikke `Mining`'s afbrydelser; den har sine egne regler.

### 5.5a Konfliktvalg [Claude]

Når to enheder er gået hver sin vej, og spilleren vælger den ene (`KEEP THIS`), gælder den valgte
enheds byg, dele og ting. Den fravalgte enheds byg tæller hverken med pris eller resultat: det, den
betalte for et byg, er ikke et tab, der overføres. Det følger D43's regel om, at gevinster fra den
fravalgte gren ignoreres, og det holder kravet om, at en pris aldrig trækkes uden sit resultat.
Reglen for tab, der skal overføres (nødsignal, kannibalisering), er uændret. Et gammelt `shipDigest`
uden de nye felter læses med standardværdier.

### 5.6 Skærmen

```
RESOURCES                                   HOLD 3 600 / 8 000 KG
HOLD                 BEAM   BUILD
▸ ICE      1 000 KG   ◉     REFINE        ICE → PROPELLANT       ▸ READY
  RARE         0 KG         REPAIR        600 METAL + 400 SIL    TANK UNDAMAGED
  METAL    1 800 KG         FRAME         400 METAL              PRINTER BUSY
  SILICATE   400 KG         CIRCUIT       300 SIL + 20 RARE      NEED RARE
PARTS                       COIL          300 METAL + 40 RARE    NEED RARE
  FRAME        1            CARGO BAY     3 FRAME                NEED FRAME
                            JUMP DRIVE    6 FRAME 4 COIL 4 CIR   NEED FRAME
PRINTER 1  FRAME  62 %
↑↓ SELECT   ←→ COLUMN   ENTER BEAM / BUILD   O JETTISON   SHIFT+O ALL   I CLOSE
```

- Kolonnen `USES` hedder `BUILD`. Under HOLD står `PARTS` (kun dele, man har). Nederst én linje pr.
  printer.
- **Valg:** `←`/`→` skifter mellem venstre og højre kolonne; `↑`/`↓` vælger i kolonnen. `Enter` på en
  HOLD-række sætter strålen som i dag; på en BUILD-række starter den bygget; på REFINE og REPAIR gør
  den intet (de har stadig `U` og `N` i flyvning). `O` og `Shift+O` virker på HOLD og PARTS.
- **Ingen ny flyvetast [Claude]:** et byg startes kun på skærmen. Alle bogstaver er optaget.
- Listen kan blive længere end arket; bygherren vælger, hvordan den ruller.
- Statusteksterne kommer fra samme regel som printerens afvisninger. Reglen spørger i rækkefølgen
  loft → pris → plads → printer, så en række siger, hvad der mangler, før den siger `PRINTER BUSY`.
- I `OUT OF RANGE — n LY` er `n` drevets rækkevidde; afstanden til målet står allerede i panelet.

### 5.7 HUD

En række pr. printer under MINE / REFINE / REPAIR: `PRINT   FRAME  62 %` med bjælke, eller tom, når
printeren er ledig. Rækken har ingen tast. Den skjules bag arket som de andre handlingsrækker.

### 5.8 Save-format 3

- Nyt i `ship`: installerede ting (antal pr. opskrift), arvet drev ja/nej, dele, kendte opskrifter,
  igangværende byg. Nyt i `savedAt`: `playSeconds`. Nye handlinger i journalen for byg og for
  udsmidning af dele.
- `UPGRADES[2]` er en ren funktion af det gamle save (ingen vægur, intet tilfældigt; D54e): ingen
  installerede ting, arvet drev, ingen dele, alle opskrifter kendt, intet byg, `playSeconds: 0`.
- Alt hvidlistes ved læsning og skrivning (Zod), på klient og server. Serveren tjekker, at savet
  hænger sammen med sig selv: kendte opskrifts-id'er, antal inden for lofterne, et byg, der ikke er
  længere end sin opskrift, ikke flere byg end printere. Den tjekker ikke, hvordan tingene er
  erhvervet; serveren er ikke snydebeskyttelse (D43).
- **Nyere snapshot i WAL'en [Claude]:** behandles som et nyere save i en slot: det beholdes urørt,
  spilleren får beskeden `SAVE IS FROM A NEWER VERSION — KEPT, NOT LOADED`, og et ældre build skriver
  ikke oven i det. Det samme gælder WAL-poster af en ukendt slags. Reglen virker fra v5 og frem; den
  allerede udrullede v4-klient kan ikke ændres, og dér dækker skrive-låsen (D32) det meste. Dette
  afgør D54's åbne punkt, før format 3 skrives.
- Serveren og klienten udrulles sammen (D54d); ingen databaseændring.

### 5.9 Tre småting fra v4's slutreview

1. **Cruise-ankomstens automatiske mål** foretrækker en sten med det, strålen er sat til; findes
   ingen, falder det tilbage til nærmeste sten som i dag.
2. **Δv bag arket:** PROP-blokkens Δv skjules sammen med CARGO, mens ressourceskærmen er åben, så
   HUD'en ikke viser et forældet tal.
3. **Musen ved luk:** skærmen beder om pointer lock igen, når den lukkes, på samme måde som pausen
   gør ved RESUME.

Den fjerde (en `W`, der holdes hen over skærmen, kræver et nyt tryk) rettes ikke **[Claude]**: det er
samme regel som efter pause og kort, og den er ærlig.

## 6. Godkendte tests, der må ændres

Disse låser v4-adfærd, som delplanen ændrer med vilje. Den præcise liste (fil:linje, før → efter)
lægges frem for ejeren pr. opgave, før noget ændres:

- kolonnenavnet `USES` og "præcis to brugsrækker" (`src/ui/Resources.test.ts:342-350`,
  `src/ui/resourcesState.test.ts:192-208`), og footer-teksten
- handlingsrækkernes faste 3-tupel (`src/ui/actionRows.test.ts`)
- alt, der låser `format: 2` som det nuværende (`migrate`, `capture`, `bootLoad`, `conflict`,
  `schema`, serverens tests)
- "et nyt skib kan hoppe" i hop-testene, hvor de bygger et nyt spil

## 7. Review focus

- Et v4-save med et halvt fyldt lastrum og en beskadiget tank løftes til format 3 og opfører sig
  præcis som før.
- Et byg startet lige før et crash, en genindlæsning eller et konfliktvalg: prisen er trukket præcis
  én gang, og resultatet kommer præcis én gang.
- Nødsignal, udsmidning og kannibalisering med dele i lasten og et byg i gang.
- Tidskompression ×100 hen over et byg, et systemskift og en gemning.
- Et save, der ikke hænger sammen med sig selv (ukendt opskrift, flere ting end loftet, flere byg
  end printere): afvises af serveren.
- Et konfliktvalg, hvor den fravalgte enhed har startet eller fuldført et byg: den valgte enheds
  last er urørt af det.
- En last over 8 000 kg efter en CARGO BAY overlever gemning og indlæsning uden at blive klippet.

## 8. Overladt til bygherren

Alle tal i §5.4 og drevets rækkevidde; navne på moduler og felter; hvordan dele ligger i lasten
teknisk; hvordan listen ruller; om en afspillet journal eller et gemt øjebliksbillede er kilden til
skibstilstanden; opdelingen i opgaver.

## 9. Noter: afgjort af planen

Afgjort i [plan-1-stranded.md](plan-1-stranded.md) og ført ud i koden; beslutningerne står i
[DECISIONS.md](DECISIONS.md) D55–D59.

1. **§5.6's skitse modsiger §5.5:** FRAME står dér som `▸ READY`, mens printeren er optaget. Reglen
   spørger loft → pris → plads → printer (D59), så FRAME-rækken i skitsens situation viser
   `PRINTER BUSY`.
2. **`HOLD FULL` ved start kan ikke opstå** med §5.4's tal (en del vejer det, den kostede); i praksis
   er det kun ventestatus for en færdig del.
3. **`OUT OF RANGE — n LY`:** `n` er drevets rækkevidde (§5.6).
4. **Tekster, specen ikke gav:** `JETTISONED · 1 FRAME`, `PRINTER 1  IDLE`, logbogsposten
   `JUMP DRIVE BUILT`, pausearkets `RESOURCES — HOLD, BEAM, BUILD, JETTISON`, `UNKNOWN RECIPE` (D59).
5. **Tingens sidste tilladte eksemplar i en printer** vises som `PRINTER BUSY`, ikke `BUILT`.
6. **Et byg i printeren er ikke last:** nødsignal og kannibalisering tager delene i lasten, ikke
   bygget og ikke en del, der venter i printeren.
7. **Konflikt:** dele, den fravalgte enhed mistede, overføres ikke som tab; kun de fire råstoffer,
   som i v4, minus det, der blev betalt til byg (D58).
8. **Nyere WAL-snapshot:** det ældre build får intet WAL-snapshot i den session (`writeSnapshot`
   svarer `false`); lageret gemmer som normalt (D57).
9. **HUD'ens CARGO-total** tæller delene med, men viser kun de fire råstoflinjer.

Desuden, fra udførelsen: skærmen åbner altid i HOLD-kolonnen (et byg er et bevidst valg); startsystemet
og dets udvidede søgning er målt og beskrevet i D56; kendte følger af WAL-reglen står i D57, og
`journal.drain()`-fejlen er rettet (journalen tømmes først, når savet er bygget, D57).

**Rettelser til kodehenvisningerne i §3 og §6** (som de stod, da planen blev skrevet):

- `resourcesState.ts`: `USES` `:69`, `RESOURCES_FOOTER` `:78`, `ResourcesView` `:82`, `resourcesKey`
  `:171`. `Resources.ts`: `RESOURCES_COLUMNS` `:49`, de to faste brugsrækker `:387`, `build()`
  `:332-405`, `render()` `:302-330`.
- Nødsignalet er ikke en pris, men et fyld på 5 % af den aktuelle kapacitet (`emergency.ts`); i v5
  regnet af referencen minus tabet, bit for bit det samme for en 20 000 kg-tank (D56).
- `conflictScreen.ts` kunne først læse savets `installed` fra Task 5.
- Nye `CargoAction`-slags ville have brudt `schemaDrift.test.ts`' typevagt og `actionJournal.ts`;
  derfor er byg en egen union og en egen journalkilde (D57).
- §6's punkter om `actionRows.test.ts` og "et nyt skib kan hoppe" var tomme: 3-tuplen består, og
  ingen vitest-test byggede et nyt spil og hoppede. Uden for §6, men ændret med godkendelse:
  `src/ui/hudBlocks.test.ts:62,67` (Task 9) og `src/ui/pauseState.test.ts:603` (Task 10).
