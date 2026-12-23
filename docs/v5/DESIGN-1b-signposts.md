# oneSpace v5, delplan 1b: vejvisning (små rettelser før delplan 2)

> Status: godkendt af ejeren 2026-12-22 og bygget; bevis i [proof-1b](proof-1b/PROOF.md). **[ejer]** er sagt af ejeren, **[Claude]** er
> mit valg og kan rettes.

## 1. Hvorfor

Strandet må ikke føles som en låst tast (DESIGN.md §2). Spillet afviser hoppet, men peger ikke videre,
og på vejen til den første sten giver HUD'en forkerte eller ingen oplysninger.

Afprøvet 2026-12-22 i browser med rigtige taster, standardstart (Fyss), én fuld gennemspilning:

| Set | Fakta |
|---|---|
| Første sten kan nås | Ja: første is ca. 2 min 50 s efter start. Ingen blindgyde. |
| Turen til bæltet | Kortet lover 39 s; den tog 115 s, fordi planeten og dens måne ligger i vejen. |
| HUD under turen | `ETA —` næsten hele vejen, og en overgang `ETA 0:06` til en måne, man ikke er på vej til. Fejl: `Instruments.publishCruise` slår kun `body:`-mål op, ikke `field:` (`src/game/Instruments.ts:273`). |
| Enter på galaksekortet uden drev | Ingen synlig reaktion. Panelet siger `[ENTER] NO JUMP`, foden `ENTER ENGAGE`. |
| J uden drev | `NO JUMP DRIVE`, uden at vise vejen til at få et. |
| BUILD | Afvisningen står i rækken og i loggen (synlig). JUMP DRIVE er sidste række og ligner ikke målet. |

## 2. Hvad der bygges

**R1. Afvisningen peger videre.** Uden drev siger loggen ved `J` og pausearkets J-linje:
`NO JUMP DRIVE — PRINT ONE: I`. Tasten skrives ud fra tastekortet, ikke som fast tekst.

**R2. Galaksekortet svarer på Enter.** Kursuspanelet viser grunden i stedet for `NO JUMP`: samme tekst
som R1, eller `OUT OF RANGE — n LY`. Enter får linjen til at blinke kort. Er intet system valgt, vises
teksten ved kortets fod i ca. 4 s. Foden viser kun `ENTER ENGAGE`, når et hop er muligt.

**R3. Målet står på ressourceskærmen.** Uden drev står der én linje under overskriften, fx
`TO LEAVE: JUMP DRIVE   FRAME 2/6 · COIL 0/4 · CIRCUIT 1/4`. Tallene er dele i lasten mod opskriftens
pris, læst fra opskriftstabellen, så delplan 2's nye del kommer med af sig selv. Linjen forsvinder, når
drevet er bygget. `CIR` skrives ud som `CIRCUIT`.

**R4. Cruise mod bæltet fortæller sandheden.** HUD'en viser ETA og navn for det bælte-felt, man er på
vej til. Er en verden i vejen, vises `SKIRTING · <navn>` som i dag. En verden, man ikke har valgt,
får aldrig sin ETA vist, når et mål er låst. Kortets tid får et `+` (`39 s +`), når en verden
spærrer den lige linje.

## 3. Ikke med

- Selve turens længde, ×100 i bæltet, byg-kø, priser og knaphed (delplan 5).
- Fund, steder og scanning (delplan 2). Tåge på kortet (delplan 3).
- Mulig sort skærm efter Esc+Esc på kortet: ikke genskabt. Rettes, hvis den ses igen.
- Ingen ændring af save-format, server eller spilleregler.

## 4. Tilgange

- **A. Ret teksterne der, hvor spilleren allerede kigger (anbefalet).** Lille, og intet nyt at lære.
- **B. En tutorial, der fører til drevet.** Fjerner opdagelsen og skal skrives om efter delplan 2.
- **C. Vent til delplan 2.** Så bygges fund oven på en vejvisning, der ikke virker.

## 5. Acceptkriterier og bevis

Testtilgang **[Claude]**: regler og tekster dækkes af unit-tests, skrevet før koden. Alt, spilleren skal
kunne se, bevises med skærmbilleder fra spillet, styret af rigtige taster, før og efter. Ejeren
godkender beviserne, ikke testlisten **[ejer]**. Ændres en eksisterende test, fordi en tekst er ny,
står den på en liste med før og efter.

| # | Man skal kunne … | Bevis |
|---|---|---|
| A1 | trykke J uden drev og læse, hvad man skal gøre | skærmbillede af flyvning og pauseark |
| A2 | trykke Enter på et valgt system og se hvorfor ikke | skærmbilleder før, under og efter blinket |
| A3 | trykke Enter uden valgt system og få svar | skærmbillede |
| A4 | se, hvad drevet mangler, uden at lede i listen | skærmbilleder med 0 dele og med nogle dele |
| A5 | med drev: ingen mål-linje, og hop virker som før | skærmbillede og de eksisterende hop-tests |
| A6 | flyve til bæltet og hele vejen se rigtigt navn med ETA eller `SKIRTING` | log af HUD'en hvert sekund fra start til ankomst; ingen `ETA —`, mens skibet nærmer sig, og intet forkert navn |
| A7 | stole på ETA'en | når intet er i vejen, rammer den ankomsten inden for 20 % eller 5 s, det største af de to |
| A8 | bruge skærmene i 1280×700 uden afskåret tekst | skærmbilleder i den størrelse |
| A9 | spille videre på et gammelt save | hele testsuiten og typecheck er grønne |

Kan et kriterium ikke bevises, afleveres det som ikke opfyldt.
