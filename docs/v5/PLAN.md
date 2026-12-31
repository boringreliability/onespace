# oneSpace v5: implementeringsplan (overblik)

> **For agentic workers:** Hver delplan udføres task for task med superpowers:subagent-driven-development
> eller superpowers:executing-plans. Trin bruger checkbox-syntaks (`- [ ]`).

**Mål:** Opfylde [`docs/v5/DESIGN.md`](DESIGN.md), første akt — strandet: en drone uden hop-drev
bygger sig frem med printeren om bord, finder steder, opdager systemet og får noget til at arbejde
for sig.

**Spec:** `docs/v5/DESIGN.md` (overblik) og ét `DESIGN-n-….md` pr. delplan.
**Beslutningslog:** [`docs/v5/DECISIONS.md`](DECISIONS.md) (fortsætter v4's numre fra D55).

## Delplaner

| # | Delplan | Leverer | Afhænger af |
|---|---|---|---|
| 1 | [Strandet og udviklende](plan-1-stranded.md) ✅ — design: [DESIGN-1-stranded.md](DESIGN-1-stranded.md) | intet drev i et nyt spil (arvet drev for v4-saves), skibets tal udledt af det installerede, fortløbende spilletid, opskriftstabel, dele og ting, printeren (ekstra printer), BUILD og PARTS på ressourceskærmen, PRINT-rækker i HUD'en, hop-port med rækkevidde, save-format 3, tre småting fra v4's slutreview | v4 |
| 1b | Vejvisning ✅ — design og bevis: [DESIGN-1b-signposts.md](DESIGN-1b-signposts.md), [proof-1b](proof-1b/PROOF.md) | mål-linje på ressourceskærmen, grund på et afvist hop, ETA til et bælte-felt | 1 |
| 2 | [Steder](plan-2-sites.md) ✅ — design: [DESIGN-2-sites.md](DESIGN-2-sites.md); bevis: [proof-2](proof-2/PROOF.md) | vrag og udpost; scanning, bjærgning; `L` lander ved udposten; CORE skal findes, og drevet kræver den; save-format 4 | 1 |
| 3 | [Viden skal opdages](plan-3-knowledge.md) ✅ — design: [DESIGN-3-knowledge.md](DESIGN-3-knowledge.md); bevis: [proof-3](proof-3/PROOF.md) | kort og HUD viser kun det sete; advarsel før et hop uden vej tilbage; save-format 5 | 2 |
| 4 | [Noget arbejder for dronen](plan-4-drone.md) ✅ — design: [DESIGN-4-drone.md](DESIGN-4-drone.md); bevis: [proof-4](proof-4/PROOF.md) | minedroner i bæltet: print, sæt ud, hent med `B`, pak ned, højst fire; de arbejder på spilletid, også i et andet system; save-format 6 | 3 |
| 5 | Balance | tallene lægges fast for "et par aftener"; formattrin, hvis en pris, en tid eller et loft ændres (D57) | 4 |

**Rækkefølge:** hver delplan skrives først, når den forrige er landet, på den faktiske kode.

## Til release notes (delplan 1)

- Et nyt spil har intet hop-drev; gemte spil fra før v5 beholder deres (D56).
- Ca. 40 % af seeds starter nu i et andet system (startsystemet kræver et bælte); gemte spil er
  urørte (D56).
- Kør ikke en ældre fane (v4) ved siden af v5: v4-klienten overskriver v5's WAL-snapshot og dropper
  byg-poster (D57).
- Server og klient udrulles sammen; databasen er uændret (D57).

## Til release notes (delplan 2)

- JUMP DRIVE kræver nu en CORE, som læres ved en udpost. Et drev, der allerede er bygget eller betalt i
  printeren, beholdes og bygges færdigt til den gamle pris (D65).
- Save-format 4: ældre saves løftes ved indlæsning. Server og klient udrulles sammen; databasen er
  uændret (D65).
- Kør ikke en ældre fane ved siden af den nye.

## Til release notes (delplan 3)

- Kortet viser kun det, dronen har set. Gamle saves beholder det, deres logbog husker (D67).
- Save-format 5: ældre saves løftes ved indlæsning. Server og klient udrulles sammen; databasen er
  uændret (D67).
- Kør ikke en ældre fane ved siden af den nye.

## Til release notes (delplan 4)

- Ny opskrift, MINING DRONE, kendt fra start. Gamle saves får den med, men ingen droner (D71).
- Save-format 6: ældre saves løftes ved indlæsning. Server og klient udrulles sammen; databasen er
  uændret (D71).
- Kør ikke en ældre fane ved siden af den nye.

## Rettet i slutreviewets rettelsesrunde

- `buildSave` læser journalen med `peek()` og tømmer den (`drain()`) først, når savet er bygget, så
  et kast undervejs ikke taber journalposter (D57).
- Et JUMP DRIVE, der kun kom tilbage gennem WAL'en, får sin logbogsnote `drive:built` (D57).
- Hop-porten tåler float-støv på rækkeviddens kant (`RANGE_EPSILON_LY` = 1e-6 ly, D56).
