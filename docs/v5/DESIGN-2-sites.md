# oneSpace v5, delplan 2: Steder

> Status: **godkendt af ejeren 2026-12-28.** Plan: [plan-2-sites.md](plan-2-sites.md); beslutninger: D60–D65. **[ejer]** er besluttet af ejeren, **[Claude]** er
> mit valg og kan rettes. Bygger på [DESIGN.md](DESIGN.md) §5.4 og på `main` efter PR #10.

## 1. Hvorfor

I dag kan drevet bygges ved at blive i bæltet. Det er "saml nok og tryk" (anti-mål i DESIGN.md §2).
Efter delplan 2 mangler dronen noget, den ikke ved, og den må ud i systemet for at finde det.

**Turen, som spilleren oplever den:**

1. Du flyver til bæltet efter is og metal. Skibet fanger `UNKNOWN CONTACT`.
2. Du flyver derhen: et vrag. Du scanner det og får at vide, hvilken klode det havde kontakt med.
3. Du bjærger det med strålen og får dele.
4. Du flyver til kloden og scanner den. Udposten bliver markeret.
5. `L` lander dig ved siden af den. Du scanner den og lærer at printe den del, drevet mangler.
6. Du printer delen, så drevet, og hopper.

## 2. Hvad der bygges

**S1. Vraget melder sig [ejer].** Startsystemet har altid ét vrag, ved det bælte-felt, der er nærmest,
når et nyt spil starter. Når skibet er i et felt i bæltet, dukker vraget op som mål, også hvis det er et
andet felt, man er fløjet til **[Claude]**. Før det vises det ikke på kortet.

**S2. Vraget kan scannes og bjærges.**
- `T` på vraget peger på udpostens klode **[ejer]**: en loglinje, en logbogspost og et mærke på kortet.
- `B` på vraget bjærger det én gang: 2 FRAME og 1 CIRCUIT, efter ca. 20 s **[Claude]**. Er der ikke
  plads til det hele, afvises det med `HOLD FULL`, og intet går tabt. Vraget bliver stående, tømt.

**S3. Udposten markeres.** Når vraget er scannet, og man scanner den klode, det pegede på, bliver
udposten et mål på HUD og kort. Uden vraget siger scanningen intet om udposten **[ejer: A]**.

**S4. `L` lander ved udposten [ejer].** Er udposten målet, lander autopiloten højst 1 km fra den. Er
noget andet målet, lander `L` som i dag. En manuel landing inden for 5 km tæller lige så meget. HUD'en
viser retning og afstand til udposten, også når autopiloten ikke er med i flyve-presettet.

**S5. Udposten lærer dig den manglende del.** Landet inden for 5 km giver `T` opskriften på en ny del,
**CORE** **[Claude, navn og tal]**. Viden kan ikke mistes. Hver udpost har også en kort logbogspost,
hvor historien senere kan stå.

| | Før | Efter |
|---|---|---|
| CORE | findes ikke | 4 CIRCUIT, 120 s, skal findes |
| JUMP DRIVE | 6 FRAME, 4 COIL, 4 CIRCUIT | 6 FRAME, 4 COIL, 1 CORE |

Drevet koster altså de samme råstoffer som før. Det nye er turen, ikke mere mining.

**S6. Mål-linjen viser næste skridt.** På ressourceskærmen står, hvad der mangler, og hvor man leder:
først bæltet, så vraget, så kloden, så udposten. Når CORE er lært, vises `CORE 0/1` som de andre dele.
Før det står CORE i BUILD-listen som ukendt, så man kan se, at noget mangler.

**S7. Andre systemer [Claude].** Samme generator kan lægge vrag og udposter i andre systemer, og
systemets `civilisation` styrer hvor mange. De giver dele og logbogsposter. Kun startsystemet er
garanteret at have begge.

**S8. Gemte spil.** Save-formatet løftes til 4: scannet, bjærget, fundet.
- Har du et drev, eller er et i gang i printeren, beholder du det.
- Er du strandet uden drev, skal du nu finde CORE. Dele og råstoffer beholdes **[Claude]**.
- Et byg af drevet, der blev betalt med den gamle pris, genspilles med den gamle pris.

## 3. Ikke med

- Selve historien, stationer, minedroner og tåge på kortet (delplan 3 og 4).
- Balance af priser og tider (delplan 5).
- At gå ud af skibet eller mine på overfladen.

## 4. Grundlag, målt i koden

- **Kloder:** 100 startsystemer har alle mindst én luftløs klode (median 8). Udposten lægges på en af
  dem, helst en anden end den, man starter ved.
- **Landing:** `L` styrer i dag lige ned og kender intet sted. Et mål skal ind i autopilotens
  hastighedsfelt (`src/ship/autopilot.ts`, `fieldAt`) og følge klodens rotation.
- **Opskrifter:** `knownFromStart` findes og er sand for alle rækker. Printeren afviser allerede en
  ukendt opskrift.

## 5. Tilgange

- **A. Et spor: vrag, klode, udpost (valgt af ejeren).** Man ved altid, hvad næste skridt er.
- **B. Led selv på alle kloder.** Mest frihed, men samme håndbevægelse mange gange.
- **C. Begge dele.** Straffer ikke nysgerrighed, men sporet kan springes over ved et tilfælde.

**Største risiko:** præcisionslandingen. Den bygges og måles først. Kan den ikke nå 1 km, kommer jeg
tilbage med tallene, før resten bygges.

## 6. Acceptkriterier og bevis

Testtilgang **[Claude]**: regler, generator og save dækkes af tests, skrevet før koden. Alt, spilleren
skal kunne, bevises i det rigtige spil med rigtige taster. Kan et kriterium ikke bevises, afleveres det
som ikke opfyldt.

| # | Man skal kunne … | Bevis |
|---|---|---|
| B1 | gå hele vejen fra nyt spil til første hop | én gennemspilning uden snyd med start-tilstanden, med skærmbillede af hvert trin. Tidskompression må bruges |
| B2 | finde vraget uden at kende det i forvejen | skærmbilleder: intet på kortet før bæltet, kontakt i feltet; test fra nærmeste felt og fra et andet |
| B3 | bjærge vraget præcis én gang | skærmbilleder før og efter, også med fuld last; test af gem og indlæs |
| B4 | lande ved udposten med `L` | mindst 20 målte landinger på mindst 5 kloder, alle højst 1 km fra og uden skade |
| B5 | lande selv og få det samme ud af det | én manuel landing i spillet |
| B6 | se udposten fra det sted, man lander | skærmbilleder fra mindst 3 kloder, dag og nat |
| B7 | altid vide, hvad næste skridt er | skærmbillede af mål-linjen på hvert trin |
| B8 | aldrig sidde fast | 100 startsystemer: alle har vrag og udpost, og kloden kan landes på |
| B9 | fortsætte et gammelt save | v4-save med arvet drev, v5-save uden drev, og v5-save med drevet i printeren |
| B10 | lande og mine som før, når udposten ikke er målet | de eksisterende landings- og mining-tests uændret grønne |
| B11 | bruge skærmene i 1280×700 | skærmbilleder i den størrelse |
| B12 | bygge videre på en grøn kode | hele testsuiten og typecheck er grønne |
