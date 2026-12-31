# oneSpace v5, delplan 4: Noget arbejder for dronen

> Status: **godkendt af ejeren 2026-12-30.** Plan: [plan-4-drone.md](plan-4-drone.md). **[ejer]** er besluttet af ejeren (2026-12-30, hvis intet andet
> står), **[Claude]** er mit valg og kan rettes. Bygger på [DESIGN.md](DESIGN.md) §5.6 (G7, G4) og på
> `main` efter PR #12.

## 1. Hvorfor

I dag sker der intet i verden, uden at spilleren selv gør det. Efter delplan 4 kan dronen bygge en
hjælper, der arbejder videre, mens den selv udforsker. Det giver et valg: skal delene bruges på en
minedrone nu eller spares op til hop-drevet?

**Turen, som spilleren oplever den:**

1. Du printer en `MINING DRONE`. Den ligger i lastrummet, til du sætter den ud.
2. Du flyver til en sten, vælger fx RARE og sætter dronen ud. Den begynder at mine.
3. Du rejser væk, scanner planeter eller lander. På ressourceskærmen kan du se lageret vokse.
4. Du kommer tilbage og fylder lastrummet på få sekunder.
5. Når du vil videre, lader du den blive, eller du pakker den ned og tager den med.

## 2. Hvad der bygges

**M1. Minedronen er en ting fra printeren [ejer, DESIGN.md §5.6].** Opskriften er kendt fra start. Den
færdige drone ligger i lastrummet, og vejer det, dens dele vejer. Den følger delenes regler, også når
lasten smides ud eller brændes af i en nødsituation **[Claude]**.

**M2. Den sættes ud ved en sten [ejer, §5.6].** Du skal holde stille ved stenen som ved mining. Den får
det råstof, din stråle står på **[Claude]**. Det gøres fra ressourceskærmen, så der ikke skal læres en ny
tast **[Claude]**.

**M3. Den går selv videre [ejer].** Er stenen tom for råstoffet, tager den den nærmeste sten i samme
felt, der har det. Er feltet tømt, stopper den. Stenene bliver rigtigt tomme, også for dig.

**M4. Lageret er større end dit lastrum [ejer].** Er det fuldt, stopper dronen, til du har hentet.

**M5. Du henter med `B` ved dronen [Claude].** Lastrummet fyldes, så langt der er plads. Resten bliver
liggende.

**M6. Den kan pakkes ned igen [ejer].** Er der stadig noget i lageret, siger skærmen, hvor meget der går
tabt, og du skal bekræfte **[Claude]**. Skal den mine noget andet, pakkes den ned og sættes ud igen.

**M7. Op til fire droner [ejer].** Både de udsatte, dem i lastrummet og dem, der er ved at blive printet,
tæller med **[Claude]**.

**M8. Den arbejder, mens der spilles [ejer, §5.6].** Også når du er i et andet system. Den står stille, når
spillets tid gør: i pause, på kort og skærme, og når spillet er lukket.

**M9. Du kan altid se, hvordan det går [Claude].** Ressourceskærmen viser hver drones råstof, lager, sted
og tilstand (`MINING`, `FULL`, `FIELD EMPTY`). Systemkortet viser den, og man kan sætte kurs mod den.
Loggen siger det én gang, når en drone er fuld eller feltet er tomt.

**M10. Den kan ses [Claude].** Ved stenen ses dronen og dens stråle, og den er et mål som et vrag.

**Startværdier [Claude], låses i delplan 5:**

| | Værdi | Begrundelse |
|---|---|---|
| Pris | 2 FRAME, 2 CIRCUIT, 1 COIL | ca. en tredjedel af drevets metal og rare |
| Printetid | 240 s | som BEAM EMITTER |
| Tempo | 10 kg/s, dog 1 kg/s for rare | din egen stråle er 15 gange hurtigere, men kræver, at du er der |
| Lager | 24 000 kg | tre standard-lastrum; fuldt efter 40 minutters spilletid |

## 3. Ikke med

- Droner på planeter, droner der leverer til skibet, og droner der laver brændstof.
- At droner kan gå i stykker, blive angrebet eller stjålet.
- Endelige priser og tempo (delplan 5). Med dagens priser kan drevet bygges så hurtigt, at en drone
  ikke er nødvendig for at nå det. Valget i §1 får først fuld vægt, når delplan 5 hæver priserne.

## 4. Grundlag, målt i koden

- **Strålen** fylder et tomt lastrum på 53 s (8 000 kg ved 150 kg/s). Dronen er derfor kun noget værd,
  fordi den arbejder, mens du er væk.
- **Et typisk felt** (median af 2 000) har 21 sten med 154 t is, 118 t metal, 119 t silikat og kun 6 t
  rare. En typisk sten har 183 kg rare. Rare kræver altså en flyvetur pr. sten, og det er dronens
  stærkeste side.
- **Drevets printetid** er 1 680 s i alt. Imens kan én drone hente op til 16,8 t metal.
- **Fortløbende spilletid** og verdens tømte sten findes og gemmes allerede (delplan 1 og v4).

## 5. Tilgange

- **A. Udbyttet regnes ud af den spilletid, der er gået (valgt [Claude]).** Samme regnestykke, uanset
  om du ser på, er i et andet system eller spiller med ×100. Billigt, også med fire droner.
- **B. Hver drone simuleres i hvert billede.** Mest levende, men feltet skal være indlæst, og det er det
  kun, når du er der.
- **C. Droner arbejder kun i det system, du er i.** Enklest, men strider mod M8.

Droner gemmes i savet, så det bliver save-format 6, fordi format 5 er udgivet. Gamle saves får ingen
droner, men kan bygge dem. Ved en konflikt mellem to enheder gælder dronerne fra det save, du vælger
**[Claude]**.

**Største risiko:** at råstof opstår eller forsvinder, fx hvis en drone og du miner samme sten, eller hvis
spillet genindlæses midt i en afhentning. Derfor er regnskabet sit eget kriterium (D7).

## 6. Acceptkriterier og bevis

Testtilgang **[Claude]**: som i delplan 3. Regler og save dækkes af tests, skrevet før koden. Alt,
spilleren skal kunne, bevises i det rigtige spil med rigtige taster. Kan et kriterium ikke bevises,
afleveres det som ikke opfyldt.

| # | Man skal kunne … | Bevis |
|---|---|---|
| D1 | printe en minedrone og sætte den ud ved en sten | skærmbilleder: print, lastrum, udsat drone med stråle |
| D2 | rejse væk og komme tilbage til et større lager | skærmbilleder af lageret før og efter en tur til en planet; test af 1 time ved ×1 og ×100 med samme udbytte |
| D3 | hente lasten med `B`, også når der ikke er plads til det hele | skærmbilleder af last og lager før og efter |
| D4 | se den gå videre til næste sten og stoppe, når den er fuld eller feltet er tomt | test af et helt felt; skærmbilleder af de tre tilstande |
| D5 | pakke den ned, tage den med gennem et hop og sætte den ud i et nyt system | skærmbilleder hele vejen, også af bekræftelsen |
| D6 | lade den arbejde, mens man er i et andet system | spillet: hop væk og tilbage, lageret er vokset med den spillede tid |
| D7 | stole på regnskabet: intet opstår eller forsvinder | test: råstof i sten, lager og last giver altid samme sum, også når du og dronen deler sten, og efter genindlæsning midt i en afhentning |
| D8 | følge sine droner på ressourceskærmen og systemkortet | skærmbilleder med fire droner; afvist forsøg på den femte |
| D9 | gemme, hente og fortsætte gamle saves | gem og indlæs i spillet; saves skrevet af v4 og de tre udgaver af v5; test af to enheder |
| D10 | stadig komme fra nyt spil til første hop uden en drone | gennemspilningen fra delplan 3 kørt igen på den nye kode |
| D11 | bruge skærmene i 1280×700 | alle skærmbilleder er i den størrelse |
| D12 | bygge videre på en grøn kode | hele testsuiten, servertests og typecheck er grønne |
