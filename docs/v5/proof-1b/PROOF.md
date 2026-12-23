# Bevis for delplan 1b (vejvisning)

Målt 2026-12-22 på `v5` umiddelbart før commit, i rigtig browser med GPU og rigtige taster,
1280×700. "Før"-billederne er 1440×810. Spec: [DESIGN-1b-signposts.md](../DESIGN-1b-signposts.md).

| # | Resultat | Bevis |
|---|---|---|
| A1 | Opfyldt | `nodrive-J.png`, `nodrive-pause.png` |
| A2 | Opfyldt | før: `before-chart-enter.png`; efter: `nodrive-chart-selected.png` → `-flash` → `-after` |
| A3 | Opfyldt; linjen forsvinder igen efter ca. 4 s | `nodrive-chart-notice.png` |
| A4 | Opfyldt | `nodrive-resources.png` (0 dele), `parts-resources.png` (2 FRAME, 1 CIRCUIT) |
| A5 | Opfyldt | `drive-resources.png`, `drive-chart-selected.png`, `drive-jump.png`, hop-testene |
| A6 | Opfyldt: 0 gange `ETA —`, 0 forkerte navne på 115 s | `flight-log.txt` |
| A7 | Opfyldt: 73 målinger uden `+`, alle inden for grænsen | `flight-log.txt` |
| A8 | Opfyldt for de ændrede linjer | alle billeder |
| A9 | Opfyldt: 5.667 tests grønne, typecheck grøn | `npm test`, `npm run typecheck` |

**Forbehold**
- Dele i lasten og et drev er lagt ind ved spillets start af testscriptet (ikke spillet frem). Skærmene
  og hoppet er spillets egne.
- A6 og A7 er målt på én tur: standardstarten til nærmeste bælte-felt.
- Pausearkets knapper er skåret af i bunden ved 700 px højde; arket kan rulle. Det er ikke ændret her.

**Tilføjet under byggeriet**
- HUD'ens ETA får samme `+` som kortet, mens en verden forude vil bremse skibet. Uden det lovede den
  1:01, mens der var 95 s tilbage.
- Mens drevet printes, viser mål-linjen fremdriften (`TO LEAVE: JUMP DRIVE  62 %`), fordi delene da er
  brugt. Dækket af unit-test, ikke af skærmbillede.

**Ændrede assertions i eksisterende tests** (kun tekst)
- `NO JUMP DRIVE` → `NO JUMP DRIVE — PRINT ONE: I`
- `4 FRAME 2 CIR 1 COIL` → `4 FRAME 2 CIRCUIT 1 COIL`; `6 FRAME 4 COIL 4 CIR` → `6 FRAME 4 COIL 4 CIRCUIT`
- pristekstens længste længde: 20 → 24 tegn

Steder:
- `src/game/MapMode.jumpGate.test.ts:39`
- `src/game/jumpGate.test.ts:7`
- `src/game/jumpGate.test.ts:85`
- `src/game/jumpGate.test.ts:110`
- `src/game/jumpGate.test.ts:116`
- `src/game/jumpGate.test.ts:123`
- `src/game/jumpKey.drive.test.ts:49`
- `src/save/jumpGate.format2.test.ts:186`
- `src/save/jumpGate.format2.test.ts:207`
- `src/ship/recipes.test.ts:326`
- `src/ship/recipes.test.ts:336`
- `src/ship/recipes.test.ts:340`
- `src/ui/StarMap.confirmHint.test.ts:40`
- `src/ui/StarMap.jumpGate.test.ts:56`
