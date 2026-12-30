# Bevis for delplan 3 (viden skal opdages)

Målt 2026-12-30 på `v5` før commit, i rigtig browser med GPU, 1280×700.
Spec: [DESIGN-3-knowledge.md](../DESIGN-3-knowledge.md). Udskrifter: `log.txt`, `b8-log.txt`.

| # | Man skal kunne | Resultat | Bevis |
|---|---|---|---|
| B1 | se et ubesøgt system som kun en stjerne | Opfyldt: `PLANETS --`, `UNVISITED`; 100 systemer i test | `b1-ubesoegt.jpg`, `MapMode.knowledge.test.ts` |
| B2 | se kortet blive fyldt ud | Opfyldt: `unscanned · ? moons` → `ocean · 1 moon`; ringen får farve; `0 / 8` → `1 / 8 SCANNED` | `b2-1` til `b2-5` |
| B3 | flyve rundt uden at få noget foræret | Opfyldt: kort, HUD og mål siger `unscanned` for samme klode og måne; alle ringe er ens | `b2-1`, `b3-*`, `b4-1`, `unscanned.test.ts` |
| B4 | lære månerne at kende gennem planeten | Opfyldt: `moon · unscanned` → `moon · barren` efter `T` på planeten | `b4-1`, `b4-2` |
| B5 | blive advaret og hoppe alligevel | Opfyldt: første Enter bruger intet brændstof, andet Enter hopper; `J` følger samme regel; grænsen og et besøgt bæltesystem er testet | `b5-*`, `MapMode.knowledge.test.ts` |
| B6 | gemme og hente det, man ved | Opfyldt: samme viden efter gem og indlæs; to enheder forenes i test | `b6-*`, `capture.test.ts`, `format5.test.ts` |
| B7 | fortsætte et gammelt save med sin viden | Opfyldt for v4, v5 før delplan 2 og v5 med delplan 2: planeten og dens måne er kendt | `b7-*.jpg`, `log.txt` |
| B8 | stadig komme fra nyt spil til første hop | Opfyldt: Fyss → Skruzvir Margin på 13 min. 52 s med tidskompression | `b8-*` |
| B9 | bruge skærmene i 1280×700 | Opfyldt | alle billeder |
| B10 | bygge videre på grøn kode | Opfyldt: 5.897 tests, 402 servertests og typecheck er grønne | `npm test`, `npm run test:server` |

## Forbehold

- Scenerne er spillet af scripts med rigtige taster og museklik, som læser spillets tilstand for at vide,
  hvornår næste tast skal trykkes.
- **B5** starter opstillet: skibet har fået et drev og en tank til 1,5 hop.
- **`b2-5`:** skibet er flyttet til bæltet af scriptet efter den ægte scanning, fordi dets ikon ellers dækker
  kloden på kortet.
- **B6 med to enheder** er bevist af tests, ikke i spillet. Login og synkronisering online er ikke prøvet.
- **B7 og B8** er kørt, før afstanden i bekræftelsespanelet blev rettet (kun CSS). B7 er også kørt før
  review-rettelserne, som ikke rører saves.
- En scanning gemmes med autosave. Et nedbrud få sekunder efter kan tabe den.
- Servertestene kørte mod en midlertidig Postgres 17 uden for Docker.

## Fundet og rettet undervejs

- `LAST CONTACT`-mærket viste klodens tyngdekraft før scanning, og en klode med måner havde en større ring.
- Enter under et igangværende hop kunne lade kortets paneler blive stående over flyvningen (review).
- Et `J` langt efter advarslen hoppede uden at spørge igen; spørgsmålet udløber nu efter 15 s (review).
- Ældre fejl: Escape på galaksekortet lukkede panelerne, men lod stjernebilledet stå med spillet på pause.
- `PRESS AGAIN TO JUMP` stødte op til `[ESC]`.

## Ændrede assertions i eksisterende tests

Save-tests er løftet fra format 4 til 5, og "nyere format" i dem er nu 6. Forventede saves har fået
`player.known`. Ingen spilleregler i ældre tests er ændret.
