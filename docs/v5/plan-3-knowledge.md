# Delplan 3: Viden skal opdages — plan

**Mål:** kortet og HUD'en viser kun det, dronen har set. **Spec:** [DESIGN-3-knowledge.md](DESIGN-3-knowledge.md).
**Udførelse:** i sessionen, tests først, ét uafhængigt review til sidst.

## Faste regler

- Der gemmes kun fakta: `player.known = { systems, scanned, landed }` (id'er, hver én gang). "Kendt" udregnes:
  en klode er kendt, når den er scannet, landet på, eller er en måne af en scannet planet.
- Ét opslag: `Knowledge.knowsBody(id)`. Ingen skærm læser `spec.type`, `spec.gravity` eller måneantal uden det.
- Uden et `Knowledge` (showroom, gamle tests) er alt kendt; spillet giver altid et med.
- Format 4 er frosset. Format 5 = format 4 + `player.known`; løftet læser logbogen (`sys:`, `scan:` af typen
  `world`, `land:`) og det system, savet står i.

## Opgaver

- [x] 1. `src/gen/knowledge.ts`: reglerne (ren) og `knownFromLog`, `unionKnown`.
- [x] 2. `src/game/Knowledge.ts`: modulet; hører `scan:complete`, `planet:landed`, `system:entered`.
- [x] 3. Save-format 5: skema, løft, capture, konflikt (foreningsmængde), autosave-grund `scan`.
- [x] 4. Systemkort, HUD-mål og galaksekort spørger `Knowledge`.
- [x] 5. `NO RETURN FUEL`: `jumpGate`, `MapMode.jump`, `StarMap.confirmJump`. Holdt tast bekræfter ikke.
- [x] 6. Review, bevis B1–B10 i `docs/v5/proof-3/`.

## Særligt at teste

- Månens navn og cirkelstørrelse på kortet røber ikke noget.
- Målets tekst skifter, når kloden scannes, mens den er målet.
- Panelet på galaksekortet er ikke forældet, når kortet åbnes igen efter en scanning.
- Et save skrevet lige ved ankomst har systemet med.
- Et valgt system, fravalgt og valgt igen, skal bekræftes forfra.
