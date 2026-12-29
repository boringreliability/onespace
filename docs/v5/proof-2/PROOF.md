# Bevis for delplan 2 (steder)

Målt 2026-12-29 på `v5` før commit, i rigtig browser med GPU, 1280×700.
Spec: [DESIGN-2-sites.md](../DESIGN-2-sites.md).

| # | Man skal kunne | Resultat | Bevis |
|---|---|---|---|
| B1 | gå fra nyt spil til første hop | Opfyldt: Fyss → Skruzvir Margin på 13 min. 46 s med tidskompression | `b1-log.txt`, `b1-NN-*.jpg` |
| B2 | finde vraget uden at kende det | Opfyldt: intet på kortet før bæltet; kontakt fra det nærmeste felt og fra et andet, 4,07 mio. km væk | `b1-03`, `b1-06`, `b1-08`, `b2-andet-felt*.jpg`, `Sites.test.ts` |
| B3 | bjærge vraget præcis én gang | Opfyldt: `HOLD FULL` ved fuld last; bagefter 2 FRAME og 1 CIRCUIT; `ALREADY SALVAGED`, også efter gem og indlæs | `b1-14`–`b1-17`, `b3-*.jpg`, `format4.test.ts` |
| B4 | lande ved udposten med `L` | Opfyldt: 44 ture, heraf 24 på otte af spillets egne kloder, højst 3 m fra pladsen, ingen skade | `landings.txt` |
| B5 | lande selv og få det samme | Opfyldt: håndfløjet, 2,67 km fra udposten, `T` lærte CORE | `b5-*.jpg`, `b5-log.txt` |
| B6 | se udposten, hvor man lander | Opfyldt: tre kloder, dag og nat | `b6-*.jpg` |
| B7 | altid vide næste skridt | Opfyldt: mål-linjen skifter rigtigt på alle otte viste trin | `b1-NN-maal-*.jpg` |
| B8 | aldrig sidde fast | Opfyldt: 100 startsystemer har alle ét vrag og én udpost på en klode, der kan landes på | `src/gen/sites.test.ts` |
| B9 | fortsætte et gammelt save | Opfyldt for alle tre: arvet drev beholdt; uden drev fortsat uden; det betalte drev i printeren blev bygget færdigt uden CORE | `b9-*.jpg` |
| B10 | lande og mine som før | Opfyldt: landings- og mining-tests uændrede og grønne, på nær én ny linje (`ALREADY SALVAGED`) i `miningRules.test.ts` | `npm test` |
| B11 | bruge skærmene i 1280×700 | Opfyldt | alle billeder |
| B12 | bygge videre på grøn kode | Opfyldt: 5.836 tests, 402 servertests og typecheck er grønne | `npm test`, `npm run test:server` |

Desuden S4: uden autopilot (PILOT) vises retning og afstand til udposten stadig (`s4-pilot.jpg`).

## Forbehold

- **B1** er spillet af et script med rigtige taster og museklik. Det læser spillets tilstand for at vide,
  hvornår næste tast skal trykkes, og for at finde navnet på det nærmeste system.
- **B2 (andet felt), B3 (fuld last), B5 og B6** starter opstillet: skibet, lasten, sporet eller tidspunktet
  er sat af scriptet. Handlingerne derefter er spillets egne. I B5 begynder turen cirka 1 km over jorden.
- **B9:** de gamle saves er skrevet af de rigtige gamle udgaver af spillet. Delene til drevet i det tredje
  save var lagt i lasten af scriptet.
- Efter gennemspilningen er én ting rettet: HUD'en viste `+29 m/s` til udposten, mens skibet stod stille.
  Det ses på `b1-30` til `b1-32`. Rettelsen er dækket af en test og set i spillet på alle seks B6-landinger (`+0 m/s`).
- Én test i `belt.test.ts` (uændret) fejlede to gange, mens maskinen var hårdt belastet, og består ellers. Den
  bruger 3,1 s af en grænse på 5 s, så det er sandsynligvis en timeout; fejlteksten blev ikke gemt.
- Billederne til B2, B3, B9 og S4 er taget før de sidste rettelser nedenfor. De rører ikke det, billederne viser.
- Servertestene kørte mod en midlertidig Postgres 17 uden for Docker, fordi Docker Desktop krævede login.
  De kørte før de sidste rettelser, som kun er i klienten.
- Konfliktskærmen med mærker fra to enheder er dækket af tests, ikke af et billede.

## Fundet og rettet undervejs

- Udposten drejede på sit fundament, når kloden roterede (`SiteModels.test.ts`).
- Farten til udposten viste `+0 m/s`, selv om jorden bevægede sig 31 m/s under skibet (`Sites.test.ts`).
- Et mål valgt under en scanning blev overskrevet, når udposten blev fundet (`Sites.test.ts`).
- Lange linjer i scan-panelet blev klippet (`sites.test.ts`).
- Ældre fejl: `M` i stjernekortets søgefelt lukkede kortet, så et navn med M ikke kunne skrives
  (`SystemMap.keys.test.ts`).

## Ændrede assertions i eksisterende tests

Save-tests er løftet fra format 3 til 4. Opskrifts- og skærmtests kender CORE: fire dele i stedet for tre,
elleve rækker i stedet for ti, og drevets nye pris. En ukendt CORE vises nu som `UNKNOWN` i stedet for at
være skjult.
