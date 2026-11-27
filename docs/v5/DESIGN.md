# oneSpace v5: første akt — strandet

*Design 2026-11-23, aftalt med ejeren i chatten. Bygger på `main` efter PR #8 (v4 er færdig).
Markeringer: **[ejer]** = ejeren har besluttet det. **[Claude]** = min beslutning, som ejeren kan
underkende. Alt andet ligger åbent for bygherren.*

## 1. Hensigt

v4 gav fundamentet: flyve, mine, raffinere, gemme, logge ind. v5 gør det til et spil med et mål.

**Det store billede [ejer].** Spilleren er en von Neumann-drone, der vågner uden hukommelse. Den ved
ikke, hvem eller hvor den er. Den har ét direktiv: *overlevelsen af den civilisation, der har sendt
den ud*. Hvem og hvor de er, ved den ikke; den ved kun, hvad der skal til, for at de kan overleve på
en planet. Buen er:

1. sikre, at den selv overlever (brændstof — det v4 byggede)
2. få fodfæste i et solsystem: printere uden for skibet, rumstationer
3. finde en livsegnet planet, eller geo-engineere en, der ikke er helt håbløs
4. replikere sig selv — på et tidspunkt, måske
5. måske møde fremmede livsformer; ven eller fjende er åbent

**Første akt [ejer].** Dronen er strandet i det system, den vågner i. Den kan ikke forlade det. Den
er alene. Akten handler om at udforske systemet, finde ressourcer og udvikle sig selv, og den slutter,
når dronen har bygget et hop-drev. *"Lige nu er der ingen grænser — det skal der være."*

**Inspiration [ejer]:** Bobiverse. Som i v4 gælder: egen fiktion og egne navne, ikke en genskabelse.

**Succeskriterium [Claude]:** en ny spiller vågner uden hop-drev, kan se hvad drevet kræver, må ud i
systemet for at skaffe det, og hopper til sin første nye stjerne efter et par aftener **[ejer: "et
par aftener"]**.

## 2. Mål, ikke-mål og anti-mål

**Mål**
- **G1 Strandet [ejer]:** et nyt spil starter uden virkende hop-drev. Drevet bygges.
- **G2 Dronen udvikler sig selv [ejer]:** skibets evner (last, tank, stråle) kan forbedres ved at
  bygge.
- **G3 Dele, der bygges til større ting [ejer: valgte B]:** printeren laver dele; ting kræver dele.
- **G4 Et ægte valg [ejer]:** spilleren skal prioritere mellem automatiseret mining og at kunne hoppe
  videre.
- **G5 Grund til at udforske startsystemet [ejer]:** vragrester i rummet kan scannes (opskrifter,
  små hemmeligheder) og bjærges (noget, der opgraderer). På planeter og måner kan der ligge rester af
  en udpost med teknologi, der skal bruges for at komme videre, og spor til narrativet.
- **G6 Viden skal opdages [ejer]:** på afstand ses kun stjernen. Planeter kendes først, når man er
  rejst til systemet; detaljer først ved scanning.
- **G7 Noget arbejder for dronen [ejer]:** en minedrone, der udvinder ressourcer i et asteroidebælte
  (senere på en planet), mens dronen er et andet sted.

**Ikke-mål i v5 (designes der plads til, bygges ikke)**
- **Opfindelser [ejer]:** dronen kender fra start opskriften på drev, små droner og printere. Den
  kender ikke fx en selvkørende fabrik (printer med droner, der henter materialer); den opstår ved at
  kombinere viden. Ejeren lagde det efter "noget, der arbejder for dronen", altså efter delplan 4 i
  §6 og dermed efter v5.
- **Narrativet [ejer]:** detaljeres, når G1–G7 er på plads. v5 bygger stederne, sporene kan ligge på,
  ikke sporene.
- Stationer, geo-engineering, replikation, fremmede, handel, multiplayer, Railway-udrulning.
- Ressourcer på planeters overflade (ud over udpost-rester).

**Anti-mål**
- **Låst dør:** "strandet" må ikke føles som en spærret tast. Dronen mangler noget bestemt, og
  spilleren kan se hvad.
- **Saml nok og tryk:** drevet må ikke kunne bygges ved kun at stå i ét bælte.
- **Grind:** et par aftener må ikke være et par aftener med samme håndbevægelse. v4's anti-mål om
  grind gælder stadig.
- **Alvidende kort:** kortet må ikke fortælle noget, dronen ikke har set.
- **Tabt fremdrift og ødelagt flyvning:** v4's anti-mål gælder uændret.
- **Multiplayer låst ude:** verdens-tilstand (opdaget, bjærget, placeret udstyr) skal kunne deles
  senere uden omskrivning.
- **Gamle saves ødelagt:** et v4-save skal kunne indlæses og fortsættes.

## 3. Nuværende tilstand (målt i koden 2026-11-23)

- **Hop:** `J` → `MapMode.jump` → `paidJump` → `Warp.engage`. Pris 4–30 % af tankens grundkapacitet
  (`src/ship/travelCost.ts:38-47`). Et nyt skib har 12 000 kg og kan hoppe med det samme. Et hop
  afvises kun, når drevet er optaget eller målet er det nuværende system
  (`src/game/jumpPayment.ts:35-41`), når der mangler brændstof (`JUMP · NO PROPELLANT`, `:46-50`),
  eller når målet ikke er blandt kortets systemer (`NO CHART FIX`, `src/game/MapMode.ts:263-267`).
  Der er ingen spærre, der har med fremdrift i spillet at gøre.
- **Kortet:** viser op til 220 systemer inden for 140 ly. Vælges et system, genereres hele systemet,
  og panelet viser spektralklasse, lysstyrke, planetantal, BELT og hop-pris — besøgt eller ej
  (`src/game/MapMode.ts:140-145`, `src/ui/StarMap.ts:74-85,1116-1124`). Civilisations-noten når ikke
  frem (panelet viser altid `NO SURVEY ON FILE`, `StarMap.ts:1136,1520`), og beskrivelsen vises ikke.
  Det, der skal skjules, er altså planetantal og BELT; spektralklasse og lysstyrke må ses.
- **Et system:** 1–3 stjerner, planeter med måner, højst ét bælte (`hasAsteroidBelt`). Generering er
  deterministisk fra seed (`src/gen/system.ts:208`). Planeter har type, temperatur, atmosfære, hav
  osv., men ingen ressourcer (`src/gen/types.ts:246-279`).
- **Skibe i systemet:** op til 4 parkerede fartøjer styret af `civilisation`; kan scannes, gør intet
  (`src/game/Traffic.ts:60,223`). `civilisation` er dokumenteret som styrende for "station/wreck
  density" (`src/gen/types.ts:121`), men hverken stationer eller vrag er bygget.
- **Landing:** virker (`L`, eller manuelt). På overfladen kan man intet ud over REFINE og REPAIR.
- **Asteroider:** ca. 6–15 000 sten pr. bælte; sammensætning pr. sten med rare på 0–3 %
  (`src/gen/belt.ts:59-62,172-189`); sten tømmes; scanning med `T`.
- **Mining er forberedt til droner:** en udvinding er en "operation" med kilde, sten og tilstand
  (DESIGN-5 §"Klar til droner"); i dag højst én. Kendt begrænsning: to operationer på samme sten
  deler nedslagspunkt (D53, M3).
- **Skibets tal er globale konstanter:** tank 20 000 kg, last 8 000 kg, minerate 150 kg/s, raffinering
  0,8 (`src/ship/propellant.ts:9`, `src/ship/cargo.ts:17-19`, `src/game/extraction.ts:13`).
- **Opskrifter:** REFINE og REPAIR er to håndskrevne regler; ressourceskærmens `USES` er en læseliste.
- **Tid:** uret går i rigtig tid (×1/10/100), står stille i pause, på kortet og på ressourceskærmen,
  og nulstilles ved hvert systemskift (`src/game/Universe.ts:484,654-664`). Intet sker uden spilleren.
- **Gemt verden:** kun minede sten (`world.entries`) og logbogen. Save-format 2.

## 4. Tilgange

Tre måder at lade dronen bygge på blev lagt frem:

- **A. Flad opskriftsliste:** hver ting koster råstoffer og tid. Mindst at bygge, men drevet bliver
  "saml nok og tryk", og printere og droner findes ikke som ting, der senere kan kombineres.
- **B. Dele, der bygges til større ting:** printeren laver dele; ting kræver dele. Delene kan
  genbruges til droner, printere og stationer. Mere at gemme og vise.
- **C. Trin, der låser op:** forbedringer i fast rækkefølge. Tydelig kurve, men kan føles som en
  skinne.

**Valgt: B i en lille udgave [ejer].** Grunden **[Claude]**: opfindelser (ikke-mål, men næste skridt)
er at kombinere ting, dronen allerede kan bygge. Det forudsætter, at printer og drone er ting, der
findes hver for sig.

## 5. Designet

### 5.1 Strandet

- Et nyt spil starter uden hop-drev. `J` og Enter på kortet afvises med én loglinje. Kortet kan
  stadig åbnes. **[Claude]** Tekst: `NO JUMP DRIVE`.
- Drevet er en ting, der bygges (§5.3). Når det er bygget, virker hop som i dag.
- **Rækkevidde [Claude]:** det første drev når kun de nærmeste stjerner; rækkevidde er et tal,
  skibet ejer, og kan senere forbedres. Den præcise rækkevidde er bygherrens, men skal give mindst
  tre mulige mål fra ethvert startsystem.
- **Eksisterende saves [Claude]:** et save fra v4 beholder et virkende drev med dagens rækkevidde
  (hele kortet), så ingen v4-spiller mister noget, han kunne før. Kun nye spil starter strandet.
  De systemer, logbogen har en ankomst for, regnes som opdaget.
- **Efter akten [Claude]:** det første hop markeres med en logbogs-post. Derefter er galaksen spilbar
  som i v4. Steder (§5.4) og videns-lagene (§5.5) gælder i alle systemer, ikke kun startsystemet;
  generatoren er den samme, og `civilisation` styrer tætheden.
- **Startsystemet [Claude]:** skal altid have et bælte og mindst ét sted af hver slags i §5.4.
  `pickStartSystem` skal garantere det.

### 5.2 Skibet ejer sine tal

Tankkapacitet, lastkapacitet, minerate og hop-rækkevidde flytter fra konstanter til tilstand, skibet
ejer og gemmer. En forbedring ændrer tallet. Standardværdierne er dagens konstanter.

### 5.3 Printer, dele og ting

- Printeren om bord virker fra start **[Claude]**.
- **Opskrifter som data [Claude]:** én tabel. Hver række: navn, hvad den kræver (råstoffer og/eller
  dele), hvor lang tid, hvad den giver. REFINE og REPAIR bliver rækker i samme tabel og opfører sig
  som i dag.
- **Kendt fra start [ejer]:** drev, små droner, printere. **Fundet [ejer]:** opskrifter fra vrag.
  En opskrift er enten kendt eller ikke; kun kendte vises.
- **Dele [Claude, navne og tal er forslag]:** FRAME (metal), CIRCUIT (silikat + lidt rare), COIL
  (metal + rare). Dele vejer og fylder i lasten.
- **Ting [Claude]:** CARGO BAY (større last), TANK SECTION (større tank), BEAM EMITTER (hurtigere
  udvinding), JUMP DRIVE (akten slutter).
- **Små droner og printere [ejer]:** den lille drone er minedronen (§5.6). En ekstra printer om bord
  lader dronen bygge to ting samtidig. Begge er ting for sig, så de senere kan kombineres.
- **Drevet kræver viden, dronen ikke har [ejer: "teknologi der skal bruges for at komme videre";
  valgte "viden"]:** dronen kender drevets opskrift, men mindst én af dets dele kan først printes,
  når dronen har scannet en udpost-rest (§5.4). Viden kan ikke gå tabt; nødsignalet, udsmidning og
  kannibalisering rører den ikke.
- **Et byg arbejder, mens dronen flyver [ejer]:** spilleren starter et byg på skærmen og lukker den;
  printeren arbejder videre under flyvning, mining og cruise. Ét byg ad gangen pr. printer. Større
  ting tager minutter. Tiden står stille, når spillets tid står stille (pause, kort, skærme). Et byg
  har derfor brug for den fortløbende tid fra §5.6 allerede i delplan 1.
- **Skærmen:** ressourceskærmens `USES` bliver `BUILD`, og lasten får en `PARTS`-del. Et byg vælges
  og startes på skærmen, og hvor langt det er, kan ses i HUD'en. REFINE og REPAIR beholder deres
  korte, låsende form fra v4.

```
RESOURCES                                   HOLD 3 200 / 8 000 KG
HOLD                 BEAM   BUILD
  ICE      1 000 KG   ◉     REFINE        ICE → PROPELLANT     ▸ READY
  METAL    1 800 KG         FRAME         400 METAL            ▸ READY
  SILICATE   400 KG         CIRCUIT       300 SIL + 20 RARE    NEED RARE
  RARE         0 KG         COIL          300 METAL + 40 RARE  NEED RARE
PARTS                       CARGO BAY     3 FRAME              NEED FRAME
  FRAME        1            JUMP DRIVE    6 FRAME 4 COIL …     NEED PARTS
```

### 5.4 Steder i systemet

- **Vragrester i rummet [ejer]:** kan scannes og giver en opskrift eller en lille hemmelighed. Kan
  bjærges med strålen og giver dele eller noget, der opgraderer.
- **Udpost-rester på planeter og måner [ejer]:** kræver landing. Her ligger den teknologi, drevet
  mangler, og her kan narrativets spor senere ligge.
- **[Claude]** Steder genereres deterministisk fra systemets seed, som alt andet. Hvad der er
  scannet og bjærget, er verdens-tilstand og gemmes som minede sten gør i dag.
- **[Claude]** En hemmelighed er i v5 en logbogs-post med tekst. Indholdet skrives med narrativet.

### 5.5 Viden skal opdages

| Hvor er dronen | Hvad den ved |
|---|---|
| lysår væk | kun stjernen: farve, lysstyrke, afstand, hop-pris |
| ankommet | planeter, måner og bælte, og hvor de er |
| scannet | hvad en sten eller et sted indeholder (planeter har ingen ressourcer i v5; for en planet er det, der kan afsløres, om der ligger udpost-rester) |

- Kortets panel viser `--` for det, der ikke er set.
- **[Claude]** Steder (§5.4) vises først, når dronen er tæt nok på til at se dem, eller har scannet
  noget, der peger på dem.
- **[Claude]** Bedre sensorer er en senere forbedring (fx røbe store planeter på afstand); v5 bygger
  kun de tre lag.
- "Opdaget" er verdens-tilstand og gemmes.

### 5.6 Noget, der arbejder for dronen

- En minedrone er en ting fra opskriftslisten, bygget af dele, og den sættes ved en sten i bæltet.
- Den udvinder én ressource, har et lager, og dronen henter lasten. Den er en mining-operation som
  spillerens egen (DESIGN-5).
- **Tiden går uden spilleren, men kun mens der spilles [ejer].** Hvor meget en minedrone har hentet,
  regnes ud fra spilletid, der er gået, ikke fra vægur; et lukket spil producerer ikke. Uret, der
  nulstilles ved systemskift, får en fortløbende søster, som også bygget i §5.3 bruger.
- Minedronens opskrift er kendt fra start, men den kan først bygges, når delplan 4 er inde
  **[Claude]**; om den vises som utilgængelig før det, er bygherrens valg.

### 5.7 Save-format

Delplan 1 løfter formatet til 3 (skibets tal, dele, kendte opskrifter, drev ja/nej). Hver senere
delplan, der tilføjer tilstand, løfter det igen: delplan 2 (scannet, bjærget, fundet), delplan 3
(opdaget), delplan 4 (placeret udstyr, fortløbende tid). Hvert løft følger R4 og opskriften fra 1 → 2.
**[Claude]** Hvad dronen ved og har fundet, gemmes pr. spiller; hvad der fysisk er fjernet fra verden
(bjærgede dele), gemmes som verdens-tilstand ved siden af minede sten, så det senere kan deles. Før format 3 afgøres, hvad et ældre build gør ved et nyere WAL-snapshot
(parkeret i D54). *Afgjort i delplan 1: [DECISIONS.md](DECISIONS.md) D57.*

## 6. Delplaner

| # | Delplan | Indhold | Mål |
|---|---|---|---|
| 1 | Strandet og udviklende | intet drev, skibets tal ejes, fortløbende tid, opskriftstabel, dele, ting, ekstra printer, BUILD-skærm, fire småting fra v4's slutreview (se nedenfor) | G1, G2, G3 |
| 2 | Steder | vragrester og udpost-rester; scanning, bjærgning; drevet kræver et fund | G5 |
| 3 | Viden skal opdages | kortet og systemet viser kun det sete | G6 |
| 4 | Noget arbejder for dronen | minedrone i bæltet | G7, G4 |
| 5 | Balance | tallene lægges fast for "et par aftener" | succeskriteriet |

**[Claude] Rækkefølgen** afviger fra ejerens oprindelige 1–2–3 på ét punkt: steder er skilt ud som
sin egen delplan 2, fordi ejeren senere tilføjede vrag og udposter, og fordi G1's anti-mål ("saml nok
og tryk") først er opfyldt, når drevet kræver et fund. Efter delplan 1 alene kan drevet bygges i
bæltet; det er en mellemstation, ikke akten.

**[Claude] G4's valg** (automatik eller hop først) findes fuldt ud først efter delplan 4. Indtil da
står valget mellem at forbedre skibet og at spare op til drevet.

**De fire småting fra v4's slutreview** (PR #8, "Known, left open"): cruise-ankomstens automatiske
mål vælger en is-sten uanset strålens valg; musen tages ikke igen, når ressourceskærmen lukkes; Δv i
HUD'en står stille bag arket; en `W`, der holdes hen over skærmen, kræver et nyt tryk. DESIGN-1 retter de
tre første og lader den fjerde stå, med begrundelse. Dertil skal
D54's åbne punkt om et nyere WAL-snapshot i et ældre build afgøres, før format 3 skrives.

Hver delplan får sit eget design (`DESIGN-n-….md`) og sin egen plan, som i v4, og udføres med GS-TDD.
Status pr. delplan: [PLAN.md](PLAN.md) (delplan 1 ✅; noter om det, planen afgjorde, i
[DESIGN-1-stranded.md](DESIGN-1-stranded.md) §9).

## 7. Overladt til bygherren

- Alle tal: priser, tider, rækkevidde, hvor mange steder pr. system.
- Navne på dele, ting og steder (egne navne, ikke Bobiverse's).
- Hvordan et sted ser ud i 3D, og hvordan bjærgning tegnes.
- Hvordan `BUILD` og `PARTS` får plads, hvis listen bliver længere end skærmen.
- Om en ukendt opskrift vises som `???` eller slet ikke.

## 8. Åbne spørgsmål til ejeren

Ingen. Ejeren svarede 2026-11-23 på de fire, der stod her: fundet er viden; de små droner er
minedroner, og en ekstra printer bygger parallelt; et byg arbejder, mens dronen flyver; en minedrone
producerer kun, mens der spilles. Svarene står i §5.3 og §5.6.

**Afgjort af [Claude], kan omgøres:** et vrag bliver stående som sted, men kan kun tømmes én gang.
Første akt tilføjer ingen nye måder at miste noget på ud over dem, v4 har.
