# oneSpace v5, delplan 3: Viden skal opdages

> Status: **godkendt af ejeren 2026-12-30.** Plan: [plan-3-knowledge.md](plan-3-knowledge.md). **[ejer]** er besluttet af ejeren (2026-12-30, hvis intet
> andet står), **[Claude]** er mit valg og kan rettes. Bygger på [DESIGN.md](DESIGN.md) §5.5 (G6) og på
> `main` efter PR #11.

## 1. Hvorfor

Kortet ved i dag alt. Galaksekortet viser planetantal og bælte for systemer, ingen har besøgt, og
systemkortet viser alle kloders type ved ankomst. Derfor er der intet at opdage, og en scanning ændrer
ikke noget. Efter delplan 3 er kortet dronens egen hukommelse: det viser det, den har set.

**Turen, som spilleren oplever den:**

1. Du ankommer til et system. Kortet viser banerne og navnene, men kloderne er grå: `UNSCANNED`.
2. Du flyver til en planet og trykker `T`. Den får farve og type på kortet, og dens måner bliver kendt.
3. På galaksekortet kan du se, hvor du har været, og hvor meget du har scannet. Resten er stjerner.
4. Du vælger en ukendt stjerne. Kan du ikke komme tilbage igen, siger kortet det, før du hopper.

## 2. Hvad der bygges

**K1. Galaksekortet viser kun stjernen for et ubesøgt system [ejer, DESIGN.md §5.5].** Navn, klasse,
lysstyrke, afstand og hop-pris ses som i dag. `PLANETS` er `--`, og noten er `UNVISITED`.

**K2. Et besøgt system huskes.** `PLANETS` viser antal og bælte som i dag, og noten viser, hvor langt
man er, fx `3 / 7 SCANNED` **[Claude]**. Måner tælles ikke med.

**K3. Systemkortet viser bane og navn, resten er ukendt [ejer].** En uscannet planet er grå. Type, måner
og tyngdekraft står som `?`, og klassen er `UNSCANNED`. Afstand og rejsetid vises, og man kan sætte
kurs mod alt. Bæltet vises ved ankomst.

**K4. `T` på en planet gør også dens måner kendte [ejer].** Rækkevidde og varighed er som i dag. En måne
kan stadig scannes for sig og giver sine fulde data. Scannes en måne først, bliver kun den kendt
**[Claude]**.

**K5. HUD'en følger samme regel [Claude].** Målets type er `UNSCANNED`, til kloden er kendt. En landing
gør også en klode kendt: man står på den.

**K6. Advarsel før et hop uden vej tilbage [ejer].** Rækker tanken til hoppet, men ikke til samme tur
retur, viser kortet `NO RETURN FUEL`, og første Enter hopper ikke. Enter igen hopper. Vælges et andet
system, starter det forfra. Der advares ikke, når målet er et besøgt system med bælte, for der kan man
lave brændstof **[Claude]**. `J` følger samme regel.
Spørgsmålet udløber efter 15 sekunder **[Claude, tilføjet efter review]**.

**K7. Gamle saves beholder det, de ved [Claude].** Logbogen husker allerede ankomster, scanninger og
landinger. De bliver til viden, når et gammelt save indlæses. Intet andet i savet ændres.

**Uændret:** vraget og udposten fra delplan 2. En scanning afslører stadig kun en udpost, hvis et vrag
har peget på den **[ejer, delplan 2]**.

## 3. Ikke med

- Bedre sensorer, der ser planeter på afstand (senere forbedring, DESIGN.md §5.5).
- Belønning for at scanne et helt system, og historien.
- At tegne måner på systemkortet. Det gør det heller ikke i dag; de vælges med `Tab`.
- Minedroner (delplan 4) og balance (delplan 5).

## 4. Grundlag, målt i koden

- **Kloder:** 100 startsystemer har i snit 7 planeter og 9 måner. Med K4 er et helt system ca. 7
  scanninger i stedet for ca. 17.
- **Bælter:** ca. 41 % af systemerne omkring 100 startsystemer har et bælte. Et blindt hop rammer altså
  oftest et system uden is. Det er grunden til K6.
- **Scanneren** når 60 gange klodens radius, så man skal flyve derhen.
- **Logbogen** har poster for ankomst, scanning og landing, men rummer højst 500 og smider de ældste
  ud. Den kan derfor give viden til gamle saves, men ikke være stedet, viden bor.

## 5. Tilgange

- **A. Viden gemmes for sig i savet (valgt [Claude]).** Kræver save-format 5, fordi format 4 er udgivet.
  Viden kan ikke gå tabt, og den kan senere deles mellem spillere.
- **B. Viden læses ud af logbogen.** Intet nyt format, men efter 500 poster glemmer kortet det ældste.
- **C. Viden huskes kun, mens spillet kører.** Mindst arbejde, men kortet er tomt efter hver indlæsning.

Spiller man på to enheder, forenes det, de ved, som mærkerne i delplan 2.

**Største risiko:** at en klodes type slipper ud et sted, jeg har overset. Derfor går alle visninger
gennem ét opslag, og B3 leder efter lækager i det rigtige spil.

## 6. Acceptkriterier og bevis

Testtilgang **[Claude]**: som i delplan 2. Regler og save dækkes af tests, skrevet før koden. Alt,
spilleren skal kunne, bevises i det rigtige spil med rigtige taster. Kan et kriterium ikke bevises,
afleveres det som ikke opfyldt.

| # | Man skal kunne … | Bevis |
|---|---|---|
| B1 | se et ubesøgt system som kun en stjerne | skærmbillede af galaksekortet; test af 100 ubesøgte systemer |
| B2 | se kortet blive fyldt ud, når man scanner | skærmbilleder af systemkortet før og efter `T`, og af noten på galaksekortet |
| B3 | flyve rundt uden at få noget foræret | skærmbilleder af kort, HUD og mål for samme uscannede klode og dens måne |
| B4 | lære månerne at kende gennem planeten | skærmbillede af en måne som mål, før og efter scanning af planeten |
| B5 | blive advaret, før man hopper uden vej tilbage, og hoppe alligevel | skærmbilleder: advarsel, andet Enter, ankomst; test af grænsen og af et besøgt system med bælte |
| B6 | gemme og hente det, man ved | gem og indlæs i spillet; test af to enheder, der ved noget forskelligt |
| B7 | fortsætte et gammelt save med sin viden | tre saves skrevet af rigtige gamle udgaver: v4, v5 før delplan 2 og v5 med delplan 2 |
| B8 | stadig komme fra nyt spil til første hop | gennemspilningen fra delplan 2 kørt igen på den nye kode |
| B9 | bruge skærmene i 1280×700 | alle skærmbilleder er i den størrelse |
| B10 | bygge videre på en grøn kode | hele testsuiten, servertests og typecheck er grønne |
