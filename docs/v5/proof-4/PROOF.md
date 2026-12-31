# Bevis for delplan 4 (noget arbejder for dronen)

Målt 2026-12-31 på `v5` før commit, i rigtig browser med GPU, 1280×700.
Spec: [DESIGN-4-drone.md](../DESIGN-4-drone.md). Udskrifter: `log-*.txt`.

| # | Man skal kunne | Resultat | Bevis |
|---|---|---|---|
| D1 | printe en minedrone og sætte den ud | Opfyldt: 240 s i printeren, ligger i lastrummet som en del, sættes ud med Enter; model og stråle kan ses | `d1-*`, `d8-0-fire-ved-samme-sten.jpg` |
| D2 | rejse væk og komme tilbage til et større lager | Opfyldt: 47 → 10.147 kg på 1.010 s spilletid, tur til Fyss I og tilbage; ×1 og ×100 giver samme udbytte | `d2-*`, `drone.test.ts`, `Drones.test.ts` |
| D3 | hente med `B`, også når det hele ikke kan være der | Opfyldt: 8.000 kg om bord, 5.696 kg blev i dronen | `d3-*` |
| D4 | se den gå videre og stoppe | Opfyldt: helt felt i test; `MINING`, `FULL` og `FIELD EMPTY` på samme skærm | `d4-tre-tilstande.jpg`, `Drones.test.ts` |
| D5 | pakke den ned, tage den med og sætte den ud igen | Opfyldt: spørger om de 119 kg, hop fra Fyss til Skruzvir Margin, sat ud der | `d5-*` |
| D6 | lade den arbejde, mens man er i et andet system | Opfyldt: 30 → 686 kg på 65,6 s spilletid i Skruzvir Margin og tilbage | `d6-*` |
| D7 | stole på regnskabet | Opfyldt i test: delt sten, genindlæsning efter en afhentning og nedbrud midt i en gemning | `Drones.test.ts`, `SaveGame.test.ts` |
| D8 | følge fire droner og få nej til den femte | Opfyldt: fire rækker, fire navne på systemkortet, `4 DRONES AT MOST` | `d4-*`, `d8-*` |
| D9 | gemme, hente og fortsætte gamle saves | Opfyldt: samme droner, lagre og sten efter `SAVE` og efter en genindlæsning uden; saves fra v4 og tre udgaver af v5 fortsætter og kan printe en drone; to enheder i test | `d9-*`, `format6.test.ts` |
| D10 | stadig komme fra nyt spil til første hop uden drone | Opfyldt: Fyss → Skruzvir Margin på 13 min. 51 s med tidskompression | `d10-*`, `log-d10.txt` |
| D11 | bruge skærmene i 1280×700 | Opfyldt, også med fire droner og dele i lastrummet | alle billeder |
| D12 | bygge videre på grøn kode | Opfyldt: 5.969 tests, 402 servertests og typecheck er grønne | `npm test`, `npm run test:server` |

## Forbehold

- Scenerne er spillet af scripts med rigtige taster og museklik, som læser spillets tilstand for at vide,
  hvornår næste tast skal trykkes.
- **Opstillet:** delene til den første drone, de fire droner i D4/D5/D8, hop-drevet og brændstoffet til
  hoppene er lagt i skibet af scriptet (`[stillet]` i udskrifterne). Resten er spillet.
- **D9 gem og hent:** de to droner er sat ud af scriptet uden at flyve derhen.
- **D7** og **to enheder i D9** er bevist af tests, ikke i spillet. Synkronisering online er ikke prøvet.
- **Tidskompression kræver kredsløb om en klode** (ældre regel). Ved en sten i bæltet går tiden ×1, så et
  stort lager bygges op, mens man er et andet sted.
- D1–D5, D8 og D10 er kørt, før dronens plads ved stenen blev flyttet op over skibet. Det ændrer kun, hvor den
  svæver; `d1-5` og `d8-0` er taget bagefter.
- Browseren melder `Feedback loop formed between Framebuffer and active Texture`. Det samme sker lige så
  mange gange i delplan 3's kode, så det er ikke rettet her.
- Efter et hop husker galaksekortet det forrige søgeord og den forrige kurs, så man skal trykke `Esc` to gange
  før næste søgning. Det er ældre end denne delplan og ikke rettet her.
- Servertestene kørte mod en midlertidig Postgres 17 uden for Docker.

## Fundet og rettet undervejs

- Et nedbrud, mens en autosave var på vej, lige efter en afhentning kunne skabe råstof af ingenting: 500 kg i
  testen (review). WAL'en har nu også det, dronerne har taget, indtil savet er gemt.
- Droner i flere fjerne felter byggede felterne op igen i hver frame (review).
- Enter to gange, når den sidste drone blev sat ud, skiftede strålen til silikat (review).
- En nyudsat drone startede et tilfældigt sted om stenen, og ved nogle vinkler gemte den sig bag skibet.

## Ændrede assertions i eksisterende tests

Save-tests er løftet fra format 5 til 6, og "nyere format" i dem er nu 7. Forventede saves har fået
`world.drones`, delen `drone` og opskriften `drone`. Tabellen over opskrifter har fået én række mere.
Ingen spilleregler i ældre tests er ændret.
