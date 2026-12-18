# fxtests

Tests for demo-effect ideas on the real chipset, kept apart from the editor (like `vectorplayer/`).

## Maze line (test 9)

**What:** a flat-shaded maze drawn by the display hardware: one 320 x 1 scan line of wall shades, shown on all 180 lines, plus a one-plane mask for floor and ceiling. Static data for now, no raycasting.

**Why:** almost no CPU or blitter work to show a maze. The per-frame work is only finding the visible walls, drawing the mask edges and filling them.

**How it displays:**
- Dual playfield, 3 planes. Playfield 1 = planes 1 + 3 = the line (3 greys + black), `BPL1MOD = -40` re-reads the same row every line. Playfield 2 = plane 2 = the mask, in front.
- The mask stores only the rows above the horizon (90). At line 90 the copper points plane 2 at the last stored row and sets `BPL2MOD = -80`: the bottom half reads the same rows backwards (a mirror, so the eye is at mid-height).
- Each playfield has its own modulo, which is why it is dual playfield: planes 1, 3 share `BPL1MOD`, planes 2, 4 share `BPL2MOD`.

**Files:**
- Page: `tests/09-maze-line.html`, `tests/09-maze-line.ts`, data in `tests/maze-line/data.ts` (generated).
- `data/`: `line.png` (the scan line), `mask.png` (the mask, top half used), `reference.png` (the picture the idea should give: hand-made mock-up).
- `tools/extract.py`: makes `tests/maze-line/data.ts` from the images (`python3 -I fxtests/tools/extract.py`).
- `tools/run.py`: headless run, prints the diff of the picture against the model and the reference, saves the picture 1:1 (`python3 -I fxtests/tools/run.py out.png [diff.png]`).

**Needs for run.py:** `npm run emu`, `cp amigo/prebuilt/host.adf public/`, `npm run dev`, playwright and google-chrome.

**Result:** the picture equals the model (the mirror rule applied to the data), 0 of 57,600 px differ. It differs from `reference.png` in 1,600 px (rows 105-169): the mock-up's bottom half is not an exact mirror of its top half (the eye is slightly off mid-height there).

## Maze live (test 10)

**What:** test 9's display trick fed every frame while you walk through a maze (arrows: turn, move). Page `tests/10-maze-live.html`.

**Why:** to see what the live work costs: finding the visible walls, the line planes, and the mask drawn by the real blitter.

**How a frame goes:**
- Sparse rays (every 8 / 16 / 32 columns, grid DDA). Where neighbours hit different wall planes the exact column is found by bisection. A flat plane has a straight top edge (1/z is linear in x), so a **span** = columns + grey + two edge ends.
- Grey from the wall's angle to the view: |cos| >= 0.80 light, < 0.60 dark, else mid (`LIGHT_MIN`, `DARK_MAX` in `maze.ts`).
- Spans become the two 40-byte line planes (direct writes) and the edge lines of the mask: a sloped line per span, a vertical line at every step between columns, one at each screen edge (the mask row has a padding word on the left for column -1). Lines are XOR, one pixel per row; the exclusive fill then gives the ceiling exactly (rule checked against the real blitter in test 8).
- The host CPU feeds the blit list (clear, lines, fill); the copper only does the display (test 9). Line planes and mask are double buffered: 1 frame latency.

**Files:** `tests/maze-live/maze.ts` (map, rays, spans), `tests/maze-live/mask90.ts` (edge lines, blits, software model).
- `tools/check.ts`: sparse result vs a 320-ray ground truth, no emulator (`npx esbuild fxtests/tools/check.ts --bundle --platform=node --format=esm --outfile=/tmp/maze-check.mjs && node /tmp/maze-check.mjs [tune]`).
- `tools/run10.py`: headless Verify + pictures 1:1. `tools/cost10.py`: cost split (clear / lines / fill).
- Needs as for test 9 (`npm run emu`, `public/host.adf`, `npm run dev`, playwright, google-chrome).

**Fixed 2026-12-17 — a corridor mouth was swallowed.** Walking down a corridor, a side opening disappeared
for a few frames and the wall became one long flat run. Two wall pieces on either side of an opening are
**coplanar**, so they shared the span key, and the "same key = one flat plane" test skipped the gap whenever
no ray happened to land inside it. The test is now "same key **and** the face is unbroken between the two
cells the rays hit" (`faceUnbroken` in `maze.ts`): every cell in between must be solid with open space on the
viewer's side. A gap, or a cell hidden behind a nearer wall, fails it and the columns in between get bisected.
It costs no rays, just 4-12 cell lookups a frame (worst 16). A thin pillar standing clear of a far wall can
still hide between two rays; that one is accepted.

**Result (the fixed poses: corridor views + random):**
- Blitter vs software model: 0 px differ. Whole picture (copper, mirror, planes) vs model: 0 px differ.
- Sparse vs 320-ray truth: **0 wrong grey columns** at every ray spacing (8, 16, 32), corridor views included.
- Mask vs truth: about 24 px of 28,800 a frame (worst 46), all within 1 px of the true edge: a straight line
  between rounded ends is not the same as rounding every column.
- With the camera on an exact half cell (the start pose 1.5, 1.5) the edge values land on `.5` and float noise
  flips the rounding on some columns. Harmless, and it goes away in fixed point.
- Cost, % of the 313-line frame: clear 5.8, lines about 3, fill about 10; 19.1 average, 23.0 worst.
- Per frame (JS only, no asm twin yet): 27-52 rays, 130-185 grid steps, 4-12 cell lookups, about 5 spans, 6 edges.

### Dither (2026-12-17)

Three greys everywhere, made to look like many. Colours: #333, #777, #BBB, plus black for the border.

- **Walls: vertical lines.** Only one scan line is stored and repeated down the screen, so a per-column
  mix is the only dither possible there, and it is free: the pattern repeats every 16 px, so one word per
  bitplane holds it and a span is drawn by writing that word across its words (asm: `move.w d0,(a0)+`
  with a mask at each end). Ordered (Bayer) spacing. Period 4 / 8 / 16 px give 9 / 17 / 33 levels, picked
  in the page.
- **Floor and ceiling: horizontal lines.** That bitplane holds one bit, so a row of them can only be one
  colour: the copper writes COLOR09 going down. Their shade depends only on the row
  (z = K / rows from the horizon, then a fog curve, `FOG` in `dither.ts`), so the list is **static** -
  built once per period, never touched again. Darkest at the horizon, lightest at the top and bottom edges.
- The two dither directions are what separate wall from floor when their shades meet.
- **Wall shade = angle to the camera** (facing the camera lightest, edge on darkest), one level per wall.

**Cost:** nothing on the blitter or the CPU (the line planes are the same 80 bytes a frame). The whole
copper list, display and gradient together, is 182 instructions: about **0.64% of a frame**, estimated from
the measured 0.35% per 100 instructions, and it is written once, not per frame.

**Verify (24 poses x 3 ray spacings):** hardware vs model 0 px, whole picture vs model 0 px, 0 wrong level
columns. Blitter 19.1% average, 23.0% worst - unchanged by the dither.

### Depth fog and a 70 degree FOV (2026-12-17)

- **FOV 90 -> 70.1 degrees**: `FOCAL` 160 -> 228, and `K` follows it (`FOCAL / 2`) so walls stay one cell
  tall. Walls are noticeably bigger on screen.
- **Depth fog on the walls**, multiplied into the angle lighting:
  `level = 2 * period * (AMBIENT + (1 - AMBIENT) * |cos angle|) * fog(z)`, with the same fog curve the
  floor uses, so wall and floor meet at the same shade at the horizon. Fog fades to #333, never to black
  (COLOR00 is only the border).
- The fog is normalised so the nearest thing on screen is a full 1. That also means the floor gradient
  barely moved when `K` changed.
- **One level per wall had to go**: a corridor wall runs from z about 1 to z about 20, so each span is cut
  into **runs** of one level. 1 / z is linear along a flat plane, so a 68000 walks this with one add and
  one fog-table lookup a column, no divides.
- **Runs feed the two line planes only.** The mask and its edges still come from the spans, so splitting
  for fog costs nothing on the blitter: 19.0% average / 22.7% worst, against 19.1 / 23.0 before fog.
  About 6.3 runs a frame (worst 11) against 5.0 spans. The copper list is 190 instructions, ~0.66%.
- Verify: hardware vs model 0 px, whole picture vs model 0 px, 0 wrong level columns.

**What it looks like:** fog does cure the 45 degree collision, because two walls at the same angle and
different distances now differ. But with the three greys spread right across the range (#333 / #777 /
#BBB) only the 50/50 mixes read as a shade - the sparse ones read as lines. Now that fog puts nearly every
surface on an intermediate level, almost nothing on screen is flat, and the picture reads as texture more
than as shading. Three colours really buy about **5 usable shades** (the 3 flat ones plus the 2 half
mixes), not 17. Levers if that matters: move the three greys closer together, or quantise to those 5.

### Quantised levels and the per-line wall shift (2026-12-17)

Two things to try by eye, both in the page's dropdowns, both defaulting to off.

- **`5 clean levels`** snaps every shade to 0, 1/4, 1/2, 3/4, full, the only ones whose pattern is flat or
  a plain one-on-one-off. Applies to walls and floor alike. Free.
- **`offset 1..4 px`** has the copper write **BPLCON1** (the horizontal scroll register) on every line,
  delaying **playfield 1 only** by that many pixels on odd lines. The vertical lines become a two-row
  pattern, which blends far better. Playfield 2 is untouched, so the silhouette stays crisp.

**Cost:** the copper list grows from 190 to 460 instructions, **0.66% -> 1.61% of a frame** (+0.95%).
Still static, still built once. Blitter and CPU unchanged (19.2% / 23.0% worst). `offset off` falls
straight back to the 190-instruction list.

**Measured, not assumed: the left edge.** On a shifted line the N pixels scrolled in at the far left are
**index 0**, not a wrap of the row: with BPL1MOD = -40 no extra word is fetched, so the shifter holds
nothing. Index 0 in playfield 1 is transparent, so those pixels show the mask where it is set and black
where it is not - a 1-4 px dashed black edge down the left of the screen on alternate lines. The first
model guessed a wrap and the picture compare caught it at exactly N x 90 px; the model now matches the
hardware and the compare is back to 0. The clean fix, not done: give the line planes a leading pad word
(42-byte rows, as the mask already has) and move DDFSTRT one word earlier.

**Interaction worth knowing:** in `5 clean levels` the dithered patterns are one-on-one-off, period 2, so
an **even** offset is invisible. Measured at the same pose: offset 1 changes 17,556 px, offset 2 only 426
(which is just the left edge). Use odd offsets with clean levels.

**Verify at offset 4:** hardware vs model 0 px, whole picture vs model 0 px, 0 wrong level columns.

### Seven greys: 3 bitplanes on playfield 1 (2026-12-17)

A `planes` dropdown: 2 planes / 3 greys (as before) or **3 planes / 7 greys**. Playfield 1 is the odd
bitplanes, so 3 of them means BPLCON0 must enable **5** (0x5600): plane 4 comes along with plane 5 whether
it is wanted or not, and is pointed at a zeroed buffer mirrored exactly like the mask (4 copper
instructions). Seven is the most dual playfield allows on playfield 1 - COLOR01 to COLOR07.

Palette #333 #444 #555 #666 #777 #888 #999: seven greys **one 4-bit intensity step apart**, so the mix
between neighbours barely reads as lines at all. 49 levels at period 8, against 17 before. The offset
dropdown now goes to 6 px.

**Cost of the 5th plane, measured.** In lores up to 4 bitplanes leave the CPU alone; the 5th steals a DMA
slot per 16 pixels across the fetch window, and the host's blit list overlaps the display for part of its
run. Blitter **19.2% -> 21.8% average, 23.0% -> 27.2% worst**: +2.6 and +4.2 points. The CPU also loses
about 18% of its slots on display lines, which will matter once the ray code is asm. Runs went 6.3 -> 11.2
a frame (worst 18), since 49 levels change more often along a wall; that is line-plane writes only, not
blitter work.

**The emulator's colour curve is not v * 17.** Read back off vAmigaHook: 0->0, 3->43, 4->59, 5->74, 6->90,
7->107, 8->124, 9->140, 11->173, which fits `16.25v - 5.75` to within 2. With greys 4 steps apart the old
assumption was harmless; one step apart it would have made the picture compare report nonsense.
`emuRed` in `dither.ts` now carries the measured curve, and the classifier counts any pixel further than 6
from the colour it was read as and reports it as **unclear**, so it can never guess quietly.

**Verify, 3 planes, offset 3:** hardware vs model 0 px, whole picture vs model 0 px, 0 wrong level
columns, 0 unclear pixels.

### A second, open map (2026-12-17)

A `map` dropdown: `corridors` (one-cell corridors, walls one cell thick) and **`open`** - halls with
islands of wall and single-cell pillars. Both 16 x 16, both fully connected (flood filled from the start).

**Work per frame**, 500 random poses, ray spacing 16, 3 planes:

| map | rays | DDA steps | spans avg/worst | runs | mask edges avg/worst | wrong columns |
|-----|------|-----------|-----------------|------|----------------------|---------------|
| corridors | 26 | 61 | 2.3 / 9 | 8.0 | 2.8 / 13 | 0.00 |
| open | 31 | 146 | 3.6 / 12 | 12.8 | 5.8 / 21 | 0.00 |

**Measured on the chipset**, 24 poses x 3 ray spacings: blitter **21.8% average, 31.3% worst** against
21.8 / 27.2 on the corridor map. The average does not move, because most poses face a near wall either
way; the worst frame goes up 4 points. The richest views measured 28-32%.

**The CPU side is where openness really shows**: grid steps a frame roughly double (61 -> 146 on random
poses, and up to 574 in the most open view against 214 in a corridor). That is JS today and costs nothing
measurable, but it is the part that becomes asm.

**Accuracy is unaffected: 0.00 wrong columns on both maps at every ray spacing.** A single-cell pillar
could only fall between two rays past about 14 cells at focal 228, and nothing in a 16 x 16 map is that
far. At the old 90 degree FOV it would have started slipping through at 10 cells.

Verify on the open map: hardware vs model 0 px, picture vs model 0 px, 0 unclear pixels.

### Two blitter savings, both behind a dropdown (2026-12-17)

The clear and the fill ran over the whole 320 x 90 mask however simple the picture was, and they were
most of the blitter cost. Two independent switches, both defaulting to **off** so the page opens as before.

**`mask half height` (scale 2).** The buffer holds 45 rows and the copper shows each one on two screen
lines, alternating BPL2MOD between -ROW (stay) and STRIDE-ROW (advance), mirrored past the horizon.
Clear, fill **and** the edge lines all halve. Price: the ceiling edge gains 2-pixel vertical steps.

**`fill band only`.** The mask is a height field, so above the highest ceiling every column is open and
below the lowest every column is wall. Only the band between them is cleared, drawn and filled; outside
it a plain one-channel blit writes all-ones or all-zeros, and the edges are clipped to the band. **Exact**
- checked over 600 poses at both scales, the resulting mask is byte-identical to filling the whole buffer.
The band averages 32 of 90 rows, so the fill does about a third of the work.

**Measured on the chipset**, 3 planes, 5 poses on the corridor map, blitter as % of the frame:

| mask | band | avg | change |
|------|------|-----|--------|
| full | off  | 23.6 | baseline |
| full | on   | 19.4 | -4.2 |
| half | off  | 11.0 | -12.7 |
| half | on   | **10.1** | **-13.5** |

Half height beats the predicted halving because the line blits shrink too, not just clear and fill.

**Verify, 24 poses x 3 ray spacings, 3 planes:**

| setting | blitter avg / worst | copper | mask px vs truth |
|---------|--------------------|--------|------------------|
| full, band off | 21.8 / 27.2 | 173 instr, 0.61% | 21.2 / 48 |
| full, band on | 17.3 / 25.2 | 176 instr, 0.62% | 21.2 / 48 (identical: exact) |
| half, band on | **8.7 / 11.5** | 450 instr, 1.57% | 49.8 / 138 |

Half height costs about +0.95% of a frame on the copper (a BPL2MOD write per line) to save 13 points on
the blitter. Its mask error roughly triples against the per-column truth - that is the 2-pixel stepping,
0.27% of the picture on average - and it is invisible at a glance in a corridor.

Hardware vs model 0 px, picture vs model 0 px and 0 unclear pixels in every mode, so the per-line
BPL2MOD row doubling and the band blits both do exactly what the model says.

### Four colours down to black, and a draw distance (2026-12-17)

**Index 0 is now a shade, not just a background.** Playfield-1 index 0 is transparent, so inside a wall
it shows COLOR00 - black. The 2-plane palette therefore has **four** levels, not three:
**#000 #222 #444 #666**, two intensity steps apart. 25 levels at period 8. The 3-plane palette is
unchanged (seven greys from #333, index 0 unused there).

**Draw distance.** `DRAW_FRACTION = 2/3` of the map's width, so **10.67 cells** on a 16-wide map. The fog
curve is the same one as before, rescaled to read a full 1 at the nearest thing on screen and a full 0 at
the draw distance, so anything at or past it is the darkest colour - black, with the 2-plane palette.
Walls fade out at z ~ 10 cells instead of standing lit at the far side of the map. The floor and ceiling
use the same function, so **16 ceiling rows around the horizon go fully black at the same z**.

Wall levels (0 = black) at 2 planes, by distance in cells:

| angle | 1 | 2 | 3 | 4 | 5 | 7 | 9 | 10 | 10.7 |
|-------|---|---|---|---|---|---|---|----|------|
| face on | 24 | 18 | 13 | 10 | 7 | 4 | 1 | 0 | 0 |
| 45 deg | 18 | 14 | 10 | 7 | 5 | 3 | 1 | 0 | 0 |
| edge on | 4 | 3 | 2 | 1 | 1 | 1 | 0 | 0 | 0 |

**Strafe** on `a` (left) and `s` (right), along the camera's right vector, sliding on walls like the
existing movement. Arrows are unchanged.

**Measured:** blitter 19.1% average / 22.7% worst at 2 planes, copper 191 instructions (0.67%). Verify:
hardware vs model 0 px, picture vs model 0 px, 0 wrong level columns, 0 unclear pixels - so the
extrapolated `emuRed(2)` holds up: the emulator shows 0, 28, 59, 90 against the predicted 0, 27, 59, 92,
inside the classifier's slack of 6.

## Maze live: the ray stage in 68000 asm (stages 0 + 1)

**What:** the ray stage (pose → sparse rays → bisection → span list) runs on the emulated 68000, as the host's
per-frame hook. JS writes the pose, reads back the span list and does the rest as before (line planes, mask
blits). Dropdown **CPU: god / asm** on test 10.

**Why:** the first real CPU number for the effect. God mode does this work in JS for free.

**Stage 0, the integer twin** (`tests/maze-live/fixed.ts`): the same algorithm in integers only, so asm can
match it bit for bit.
- Pose: x, y in 8.8 cells, yaw 0..1023. Sin/cos 2.14 from one 1280-word table. Column offsets from a 320-word table.
- DDA without reciprocals: compare `distX·|dy|` with `distY·|dx|` (same order as the float `tx < ty`).
- 1/z at both span ends from a 4096-word reciprocal table, 4.12 format. No divides anywhere.
- Map as bytes with a one-cell solid frame (32 wide, 18 rows), so a ray can never leave it.
- Check against float (`tools/checkfixed.ts`, 300 poses, both maps, spacing 8/16/32): span lists differ in
  5 / 300 (corridors) and 3 / 300 (open), all a one-column shift of a boundary, same planes. Wrong level
  columns 0.28 (corridors) / 0.84 (open) a frame on average, worst 6: a shade boundary moves a column because
  1/z is 4.12. Mask and top edges equal to float within 0.06 rows.

**Stage 1, the asm** (`asm/mazeray.s` → `prebuilt/mazeray.bin`, 1098 bytes, chip RAM at $60000; layout in
`tests/maze-live/asmmap.ts`):
- Control block: JS writes the pose and the ray spacing; the hook latches them at its start.
- Two output buffers: the hook writes the one the last finished list is not in, then flips `READY` and counts
  `FRAME`. JS always reads a whole list, even when a run overruns the frame.
- Optional per-ray timing (`PROF`): column, grid steps, beam position at start and end.
- Build: `vasmm68k_mot -quiet -Fbin -m68000 -o fxtests/prebuilt/mazeray.bin fxtests/asm/mazeray.s`
  (vasm 2.0f from the Amiga-framework kit's pinned sources; CI does not assemble, commit the .bin).

**Checked:** every list the 68000 writes is compared with the twin, word for word plus the work counts.
- `tools/asm10.py`: 360 random poses, both maps, spacing 8/16/32: **1,905 frames, 0 different**.
- In-page Verify in asm mode, both maps: 0 of 24 different at every spacing; hardware vs model and picture
  vs model 0 px, except one overrun (below).

**Measured, ray stage only, % of a PAL frame** (hook start to end, host timer):

| map | spacing | random poses avg | median | worst | Verify poses avg / worst |
|-----|---------|------------------|--------|-------|--------------------------|
| corridors | 8 | 47.1 | 44.7 | 80.3 | 58.2 / 76.9 |
| corridors | 16 | 27.4 | 25.8 | 54.0 | 42.1 / 65.4 |
| corridors | 32 | 19.8 | 17.7 | 63.3 | 35.2 / 60.9 |
| open | 8 | 54.4 | 51.5 | 85.5 | 59.5 / 81.9 |
| open | 16 | 39.2 | 33.6 | 80.9 | 43.5 / 75.2 |
| open | 32 | 27.9 | 24.1 | 67.4 | 36.8 / 71.3 |

**One ray** (`tools/prof10.py`, 551 rays): **0.63% of a frame to set up (~900 CPU cycles) + 0.038% per grid
step (~53 cycles)**. A 1-step ray costs 0.67%, a 24-step ray 1.54%. So the setup and the bookkeeping around
the rays dominate, not the grid walk: on a typical corridor frame, ray setup ~23%, grid steps ~9%, the rest
(bisection, plane tests, 1/z, spans) ~17%.

**Overrun:** on the open map at spacing 8 one Verify pose needs ~82% for rays + ~27% blitter = more than a
frame. The blit list starts after the hook, so it ran late and that frame's picture differs from the model
(11,297 px). Real behaviour, not a bug: it is what an A500 would show.

**Tools:** `tools/checkfixed.ts` (stage 0, no emulator), `tools/asm10.py` (bit-exact sweep + cost per
spacing), `tools/prof10.py` (per-ray fit and per-frame split). Needs as for test 9.

## Maze live: shading and line planes in asm (stage 2)

**Cost first, % of a PAL frame** (`tools/asm10.py`, 30 random poses per row, avg / worst). Busy end = where
the frame's work ends: the 68000 hook, then the blitter list it feeds. JS still builds the mask's line list
and the blit list (stage 3), so that part is not in these numbers yet.

| map | rays every | busy end | whole hook | rays | shade | line planes | blitter |
|-----|-----------|----------|-----------|------|-------|-------------|---------|
| corridors | 8 | 68.0 / 92.7 | 50.1 / 75.0 | 46.3 / 79.4 | 2.2 / 9.0 | 2.7 / 8.2 | 22.3 / 28.1 |
| corridors | 16 | 57.5 / 97.1 | 34.7 / 77.7 | 28.8 / 63.3 | 2.4 / 7.5 | 2.8 / 6.6 | 22.8 / 25.2 |
| corridors | 32 | 44.0 / 73.5 | 21.4 / 49.1 | 16.7 / 37.2 | 1.7 / 5.7 | 2.2 / 5.6 | 22.5 / 24.9 |
| open | 8 | 81.7 / 117.6 | 61.7 / 85.8 | 56.2 / 87.9 | 3.5 / 7.2 | 3.7 / 6.4 | 21.8 / 30.4 |
| open | 16 | 61.9 / 89.5 | 38.3 / 70.2 | 32.1 / 59.4 | 2.6 / 5.6 | 2.9 / 5.7 | 23.5 / 26.8 |
| open | 32 | 54.1 / 89.8 | 30.2 / 66.8 | 23.4 / 53.7 | 2.8 / 6.5 | 3.3 / 5.9 | 23.8 / 27.5 |

Open map, rays every 8: 4 of 30 frames go past the frame (busy end over 100%).

**What:** after the span list, the 68000 cuts the spans into runs of one shade level and writes the line
planes (2 or 3 rows of 40 bytes). JS takes both back; it still builds the mask edges and the blit list.

**How the shading avoids per-column work:** a column's level is its wall's angle times the depth fog, and the
fog only depends on 1/z. So for one wall angle the level is a step function of 1/z: level >= L exactly when
1/z >= TH[L]. JS builds those thresholds once per shade setting, as data (65 angles x 128 levels,
`makeThresholds` in `fixed.ts`). Along a flat plane 1/z is linear in x and the level only goes one way, so a
span needs its two end levels (a 7-step binary search each) and one mulu + divu per level boundary. The rule
is exact (rational), so asm and twin agree to the column.

**Line planes:** each level is one pattern word per plane, locked to column 0: a run is its word masked into
its first and last words and moved into the words between.

**Checked:** span list, work counts, runs and line-plane bytes against the twin every run: 993 runs in the
sweep + 1,465 in the in-page Verify, **0 different**. Wrong level columns vs the float truth: corridors 0.75
a frame (unchanged), open 0.54 (worst 9; was 0.21 / 1): the wall angle is now in 64ths.

**Known (fixed in stage 3):** on frames that go past the frame, the picture compare fails (up to 35,242 px).
Not the asm: JS writes the single blit list every frame, so a late list is overwritten while the host still
runs it. Stage 3 gives the 68000 two blit lists of its own.

## Maze live: the whole frame in asm (stage 3)

**Cost first, % of a PAL frame** (`tools/asm10.py`, 30 random poses per row, avg / worst). Busy = the 68000
hook, then the blitter list it feeds, one after the other: the whole frame's work. JS does nothing per frame
any more but write the pose and the settings.

| map | rays every | busy | 68000 | rays | shade | line planes | mask list | blitter | busy > 100% |
|-----|-----------|------|-------|------|-------|-------------|-----------|---------|-------------|
| corridors | 8 | 77.7 / 127.2 | 58.4 / 126.9 | 46.9 / 80.6 | 2.2 / 8.6 | 2.7 / 8.1 | 6.5 / 29.8 | 19.3 / 35.5 | 4 of 30 |
| corridors | 16 | 63.5 / 118.8 | 41.4 / 99.4 | 29.3 / 63.8 | 2.4 / 7.5 | 2.8 / 6.7 | 6.9 / 21.9 | 22.1 / 30.7 | 1 of 30 |
| corridors | 32 | 47.8 / 84.0 | 25.8 / 64.5 | 17.2 / 37.7 | 1.7 / 5.7 | 2.3 / 5.9 | 4.6 / 15.6 | 22.1 / 24.6 | 0 of 30 |
| open | 8 | 91.6 / 125.7 | 76.0 / 125.7 | 56.8 / 88.9 | 3.5 / 6.9 | 3.7 / 6.3 | 12.1 / 26.8 | 15.6 / 21.7 | 9 of 30 |
| open | 16 | 69.5 / 121.6 | 47.0 / 89.6 | 32.6 / 59.9 | 2.6 / 5.6 | 2.9 / 5.8 | 8.9 / 20.0 | 22.5 / 31.9 | 1 of 30 |
| open | 32 | 61.3 / 113.5 | 38.8 / 91.2 | 23.9 / 54.2 | 2.8 / 6.4 | 3.3 / 6.0 | 8.8 / 24.5 | 22.6 / 25.9 | 1 of 30 |

A frame over 100% is dropped: the next run starts late and is skipped (1,144 runs in the sweep, 225 skipped).

**The mask list is the surprise: 1.4% of a frame plus about 1.8% per edge line** (measured per pose: 0 edges
1.4%, 6 edges 11-12%, 16 edges 29.6%), so about 2,600 CPU cycles a line. The line routine is closed form
(no stepping through the clipped part) but it keeps its state in memory and does 2-3 divides a line.

**What:** after the line planes, the 68000 builds the mask's blit list for its own buffer (two lists, one per
buffer) and points the host at it; the host runs it right after the hook. Double buffering is the 68000's
too: a run first shows the buffer the last run drew (copper list + COPJMP1, still in the vertical blank; that
buffer is complete, since its blits ran right after the last run), then draws the other one. A run that
starts late (line 40 or later: the display has begun) is skipped and gives the host an empty list, so it never
draws into the buffer on show.

**Edges without stepping:** the blitter walks a line top to bottom, one pixel per row. Before step i it has
taken k(i) = floor((e0 + 4m (i - 1)) / 4M) + 1 minor steps (M major, m minor, e0 = 4m - 2M), so where a
clipped line starts, its error term there and its last kept step are a divide each. `tools/checkedges.ts`
checks the integer edges (`planRowsI`, `edgePlansI` in `fixed.ts`) against the float ones: 2,000,000
random lines (278,034 clipped) and 7,200 whole blit lists, 0 different.

**Checked:** every run against the twin, now including the blit list word for word: 1,144 runs in the
sweep, 1,370 in the in-page Verify (both maps), **0 different**. Picture vs model and blitter vs model
**0 px** at every ray spacing on both maps - also on the frames that went past the frame, which failed in
stage 2 (JS owned the blit list then).

**Tools:** `tools/checkedges.ts` (no emulator):
`npx esbuild fxtests/tools/checkedges.ts --bundle --platform=node --format=esm --outfile=/tmp/checkedges.mjs && node /tmp/checkedges.mjs [lines] [poses]`

## Maze live: optimisation pass

Same 180 random poses before and after each step (`tools/asm10.py 30`, seed fixed), % of a PAL frame,
avg / worst; busy = 68000 hook + blitter list. Single items from a least-squares fit over all poses.

| step | busy, corridors 16 | busy, open 16 | frames > 100% (all 180) | one edge line | one ray + per grid step |
|------|-------------------|---------------|-------------------------|---------------|-------------------------|
| before | 63.5 / 118.8 | 69.5 / 112.8 | 18 | 1.68% (2,381 cycles) | 0.88% (1,243) + 0.062% (88) |
| 1. mask line routine | 62.0 / 113.3 | 66.8 / 98.8 | 11 | 1.09% (1,545) | unchanged |
| 2. ray setup | 61.4 / 125.3 * | 65.8 / 98.9 | 10 | unchanged | 0.83% (1,182) + 0.059% (84) |
| 5. CPU + blitter in parallel | 40.1 / 93.4 ** | 44.9 / 95.8 ** | 8 | unchanged | unchanged |

**Step 1, the mask's line routine:** everything in registers (was: 13 words of state in memory), and at
most one divide a line (was 2-3): for a top-cut x-major line the walk's row count at the first kept step
is the cut itself, so only the step needs a divide; a vertical line never steps sideways, so it needs none.
Mask list 6.9 / 21.9 -> 5.1 / 15.3 (corridors, 16), 8.9 / 20.1 -> 6.3 / 13.7 (open, 16). Bit-exact: 1,126
runs, 0 different. Not done: a reciprocal table instead of the divide - at these widths (21-bit numerator)
it needs two 16x16 multiplies on the 68000, no cheaper than one divs; and prebuilt list words - the list's
layout moves every frame (1 to 3 area blits before the lines), so it would change the output.

**Step 2, the ray setup:** the camera's cell pointer and its position in the cell are worked out once a
frame instead of once a ray, and the grid walk lost its step counter: every step moves one cell, so the
steps are the cell distance |dx| + |dy|, worked out once at the hit. One ray 1,243 -> 1,182 cycles, one grid
step 88 -> 84: only 5%. What is left of a ray is mostly fixed: two muls for its direction, two mulu for
the DDA's start, two 8-bit shifts, and the key / cell bookkeeping. Rays at 16: corridors 29.3 / 63.8 ->
28.1 / 60.9, open 32.6 / 60.2 -> 31.2 / 57.8. Bit-exact: 1,179 runs, 0 different.
\* the blitter column moves a few % between sweeps of the same poses (35.1 here, 25.6 in step 1): the worst
busy frame follows it.

**Step 3, corners instead of bisection: does not pay, parked.** Where two neighbouring rays hit different
planes, walk both faces to their ends and project the end corners (one divide each) instead of casting
bisection rays. `tools/checkcorners.ts` (no emulator, 300 random poses per map) against the truth (a ray
through every column), rays every 16, corridors / open:

| rule | rays a frame | wrong columns a frame (worst) |
|------|-------------|-------------------------------|
| bisection (what the asm does) | 26.4 / 31.3 | 0.00 (0) / 0.00 (0) |
| corners, no rays | 21.3 / 21.6 | 0.52 (13) / 1.10 (17) |
| corners, a ray either side to check | 24.6 / 27.4 | 0.00 (0) / 0.00 (0) |
| corners only where both faces end at the same one | 23.9 / 27.7 | 0.14 (3) / 0.16 (2) |

Without rays it misses thin things between the two faces (a pillar, the end of a third wall: up to 36
columns wrong at rays every 32) and lands a column off where the projection and the integer DDA round
differently. The safe variant saves 1.8-3.9 rays (1.5-3.2% of a frame) before the walks and projections are
paid for. Not in the asm. The code (`fixed.ts`: `vertexColumn`, `faceEndI`, `cornerColumn`, corner modes)
and `tools/checkcorners.ts` are kept on the branch `exp/maze-corners-far`, not on main.
Also seen: bisection has 0 wrong columns at every spacing on these 600 poses, rays every 32 included.

**Step 4, rays stop at the draw distance: does not pay, parked.** Past the draw distance everything is
black, so a ray could stop there and report one far plane (no bisection, spans or edges among walls nobody
sees). Exact per axis: one mulu a ray gives how many x and y crossings are nearer than the cutoff, the grid
walk counts them down. `tools/checkfar.ts` (300 random poses per map): it changes nothing visible (0 wrong
columns, 0 changed columns nearer than the cutoff) - and saves almost nothing: 0.3 (corridors) to 1.6
(open) grid steps a frame and 0.1 edge lines, about 0.1% of a frame, against two more mulu a ray (about 4%).
The draw distance (10.7 cells) is past nearly everything these 16 x 16 maps show. Worth a new look on
bigger maps: the code (castI's `far` flag) and `tools/checkfar.ts` are on the branch `exp/maze-corners-far`.

## Maze live: CPU and blitter in parallel (optimisation step 5), rays every 32 by default

**Cost first, % of a PAL frame** (`tools/asm10.py 30`, the same 180 poses, avg / worst). Busy is now the
frame's CPU work: rays, shade, line planes, mask list, and waiting for last frame's blits. The blits run
alongside. fps = new pictures a second (50 = every frame), the lowest pose's in the worst column.

| map | rays every | busy | rays | shade | line planes | mask list | wait for blits | fps |
|-----|-----------|------|------|-------|-------------|-----------|----------------|-----|
| corridors | 8 | 56.7 / 116.3 | 46.4 / 78.2 | 2.3 / 9.1 | 2.8 / 8.9 | 4.9 / 20.7 | 0.3 / 0.4 | 49.0 / 36.7 |
| corridors | 16 | 40.1 / 93.4 | 29.3 / 65.5 | 2.4 / 7.6 | 2.9 / 6.9 | 5.2 / 16.1 | 0.3 / 0.4 | 49.8 / 42.9 |
| corridors | 32 | 25.3 / 60.1 | 17.3 / 37.3 | 1.7 / 5.8 | 2.4 / 6.3 | 3.7 / 10.9 | 0.3 / 0.3 | 50.0 / 50.0 |
| open | 8 | 72.9 / 116.4 | 56.6 / 86.4 | 3.6 / 7.3 | 3.9 / 6.9 | 8.5 / 18.5 | 0.3 / 0.4 | 47.5 / 35.3 |
| open | 16 | 44.9 / 95.8 | 32.5 / 71.3 | 2.6 / 5.6 | 3.0 / 6.2 | 6.4 / 14.0 | 0.3 / 0.6 | 50.0 / 50.0 |
| open | 32 | 37.1 / 96.8 | 24.2 / 67.3 | 2.9 / 6.5 | 3.5 / 6.2 | 6.3 / 16.5 | 0.3 / 0.4 | 50.0 / 50.0 |

\*\* before step 5, busy also held the blitter list (about 22% avg), which the CPU waited for after its own
work. Now the CPU waits 0.3% for it.

**How:** three buffers - one shown, one whose blit list runs, one the CPU draws. The host blits nothing; the
68000 feeds the blitter itself, one blit at a time, whenever it finds it idle (a check between rays, spans,
runs and edges: about 26 cycles when there is nothing to do). A frame that ends early feeds its own new list
in its spare time (up to line 300), so on light frames the picture is still shown one frame after its pose;
on heavy ones last frame's blits run while this frame is cast (two frames from pose to picture). A run that
starts late (the display has begun) still hands its finished picture over: the copper takes it at the next
vertical blank (no COPJMP1), and until then neither of those two buffers is drawn into.

**Checked:** 4,583 runs in the sweep + 1,688 in the in-page Verify (both maps): 0 different from the twin.
Picture vs model and blitter vs model 0 px at every spacing, both maps.

**Default:** rays every 32 (was 16): bisection has 0 wrong columns against the truth at every spacing on 600
random poses (`checkcorners.ts` on `exp/maze-corners-far`), and every pose in the sweep above keeps 50 fps.

## Maze live: storing frames along a preset path (measured, not built)

**Headline: the span lists of a path pack about 90%: ~2 KB per second of path -> ~0.2 KB per second (about
12 KB a minute), for an estimated ~1% of a frame to unpack** (measured once built: 3.6-3.9%, see path
playback below; estimate from the instruction count: recomputing
1/z at both ends of ~3 spans a frame; unpacking ~7 bytes a frame is next to nothing). Rays are two thirds of
the frame's work, so storing only the span lists leaves ~9-14% of a frame on average for playback.

How the -90% builds up (`tools/pathpack.ts` + `tools/pathpack.py`, a 30 s walk per map, rays every 32):
- per span only the start column (9 bits) and the wall (7 bits): -82% unpacked. The end column is the next
  span's start; 1/z is recomputed from the wall.
- then LZ4: -90% (fast to unpack). A deflate-class packer (Shrinkler and the like): -93 / -94%, slower.
- RLE does nothing (+5%): the data has no runs. LZ4 on the full 12-byte records alone: -46 / -54%.

Per-frame sizes on random views (`tools/spansizes.ts`, rays every 32), avg / worst: span list 29-44 / 156
bytes, shade runs 39-59 / 168, mask blit list 236-367 / 928.

## Maze live: path playback in asm (built)

**Headline (30 s walk, rays every 32, % of a frame, avg / worst):**

| map | CPU live | CPU path | path data | unpack once (LZ4) |
|---|---|---|---|---|
| corridors | 36.3 / 68.4 | **15.7 / 29.6** (-57%) | 1898 -> **261 B/s** with LZ4 (-86%) | 4.8 frames (~0.1 s) |
| open | 42.8 / 107.7 | **18.4 / 43.2** (-57% / -60%) | 2126 -> **246 B/s** with LZ4 (-88%) | 4.9 frames (~0.1 s) |

50 fps on every frame of the walk in path mode; live mode drops frames where it goes over 100%.
Every run checked against the integer twin: 9394 runs, 0 different.

**What:** a toggle, not a fork: `CPU: asm path` on the page. The 68000 plays a baked walk instead of casting
rays. `CPU: asm` (live) is unchanged: same code path, control run against main gave the same averages
(within 0.3%, `tools/asm10.py`).

**How:**
- The page bakes the walk (1500 frames) for the current map and ray spacing: per frame the pose steps (3 signed
  bytes) and the span list, 2 bytes a span (start column, side, step, wall). The end column is the next span's
  start; 1/z at both ends is worked out again on the 68000 (`invz`, the live code's own routine).
- The 68000 unpacks the whole path once when JS hands it a new one (`PATHGEN`), at load: packed at `$30000`
  (up to 32 KB), unpacked to `$38000` (up to 28 KB). Then per frame: the pose, the spans, and on from there as
  live (shade, line planes, mask list, blits).
- Three packers (`pack` dropdown): **none**, **LZ4** (the standard block format), **LZG** (a bit-LZ in the style
  of ZX0, my own format: not ZX0-compatible).

**Per packer (bytes per second of path; full span records 1898 / 2126 B/s):**

| packer | corridors | open | unpack once (% of a frame) |
|---|---|---|---|
| none | 500 (-74%) | 538 (-75%) | 678 / 729: only a test copy, a real build plays the bytes in place |
| LZ4 | 261 (-86%) | 246 (-88%) | 484 / 489 |
| LZG | 194 (-90%) | 185 (-91%) | 865 / 753 |

LZ4 is the pick: twice as fast to unpack as LZG for 25% more data (about 15 KB a minute against 11).

**Where the path frame's CPU goes (corridors, avg / worst):** spans from the path 3.6 / 6.5 (rays live: 23.9 /
45.6), shade 2.6 / 5.7, line planes 3.0 / 6.5, mask list 6.2 / 12.6, waiting for blits 0.3 / 0.6. The span
step is more than the ~1% estimate: 1/z at both ends of each span is two multiplies and a table read.

**Files:**
- `tests/maze-live/path.ts`: the walk, bake, LZ4 and LZG packers (and unpackers, for the checks).
- `asm/mazeray.s` v6: `pathpose`, `pathload`, `unlz4`, `unlzg`, the path span step. `tests/maze-live/asmmap.ts`:
  the new control fields (`MODE`, `PATHGEN`, `PACKER`, `PDATA`, `PLEN`, `PBUF`, `UNPCC`, `PFRAMES`).
- `tools/checkpath.ts`: bake both maps, round-trip every packer, plus 300 random inputs per packer.
  `npx esbuild fxtests/tools/checkpath.ts --bundle --platform=node --format=esm --outfile=/tmp/checkpath.mjs && node /tmp/checkpath.mjs`
- `tools/path10.py`: the numbers above, headless (live on the same walk vs path, every packer, the 68000's
  unpacked bytes against the bake). Needs as for test 9.


## Maze roll (test 12)

**Headline (god mode, rays every 32, 2 maps x 12 poses x rolls -24..24, % of a frame):** blitter **56 avg /
65 worst** (test 10 unrolled: ~22), copper ~120 instructions (~0.4% CPU, estimated). Blitter vs model 0 px,
picture vs model 0 px (the copper shear checked on the chipset), on screen vs a 3D truth 0.2% of pixels
(edge rounding).

**What:** test 10's maze rolled around the view axis, up to +-24 degrees. Page `tests/12-maze-roll.html`
(roll slider). JS does the CPU work; display, copper and blitter are real.

**How:** the roll is split in two (`tests/maze-roll/roll.ts`):
- the drawing: a 400-column buffer, rays with an x zoom (cos), walls still vertical columns (the line
  planes stay one row, repeated), only the roof and floor edge points move: `cos (sin X - K/z)` and
  `cos (sin X + K/z)`, two multiplies per wall edge for both.
- the copper: a horizontal shear, one whole pixel per line. BPLCON1 for the pixels (both playfields),
  the modulos for whole words, DDFSTRT one word early. The 400 px buffer allows 40 px each way.
- the floor is not the roof mirrored any more (the horizon is tilted in the buffer): one full-height mask
  holds both outlines, one fill. The floor's sloped lines use the same shifts as the roof's
  (`checkroll.ts tune`).

**Cost by roll (blitter, avg):** 0 deg 51%, 12 deg 57%, 24 deg 58%: the full-height, 400-wide clear and
fill are most of it. The per-line floor gradient (`floor: bands`) can't follow a tilted horizon; `flat` is
one colour.

**Files:** `tests/12-maze-roll.ts`, `tests/maze-roll/roll.ts` (geometry, mask blits, model, truths),
`maze-live/maze.ts` (`castU`: a ray at a view-plane position).
- `tools/checkroll.ts`: model vs per-column truth and screen vs 3D truth, no emulator (`tune`: search the
  line shifts). `npx esbuild fxtests/tools/checkroll.ts --bundle --platform=node --format=esm --outfile=/tmp/checkroll.mjs && node /tmp/checkroll.mjs`
- `tools/run12.py`: headless Verify on both maps, pictures at 1:1 (`shots`: pictures only).

### Test 12 in asm (roll mode, mazeray.s v7)

**Headline (CPU asm, rays every 32, rolls -24..24 x 12 fixed poses, % of a frame, avg / worst):**

| map | CPU, roll held | fps (lowest) | copper list rebuild, when the roll changes |
|---|---|---|---|
| corridors | **80.7 / 138.7** | 37.9 (26.7) | +69 / +100 |
| open | **67.9 / 126.1** | 38.8 (27.1) | - |

Roll 0 in the same run: corridors 72.0 / 101.0, open 62.5 / 89.5. Every run checked: 4448 of 4448 the same
as the integer twin (spans, runs, line planes, blit list, copper list); blitter vs model 0 px, picture vs
model 0 px.

**Where it goes (corridors, roll held):** rays 49.8, mask list 20.8, shade 4.8, line planes 5.0, waiting for
blits 0.4. The blitter's work is ~2.5x test 10's (full height, 400 wide) and runs alongside: the CPU, whose
code and data are in chip RAM, waits for the bus much more. Then 25% more columns, and two outlines.

**Test 10 on v7:** output unchanged (0 different), CPU +0.6 to +1.0% of a frame on average (`tools/asm10.py`
against the v6 control): the layout switch and stride / width / u table read from variables.

**How:** `CTL RMODE = 1` switches the layout (400 columns, 52-byte rows, 180-row mask); `CTL ROLL` is the
roll (-68..68 of 1024). Per frame, once: the right vector times cos roll (the rays' x zoom), K cos, cos sin,
tan (`rollset`). Per span end: roof and floor rows, 2 multiplies (`edgerows`). Both outlines go through the
same `outline` routine into one plane. The copper list is written per buffer when its roll changed
(`rollcop`, one add a line). Twin: `tests/maze-roll/fixed-roll.ts`. `tools/run12.py asm`: the Verify in asm.

### Erase by redraw instead of the mask clear (measured, parked)

**Headline: no CPU gain.** Blitter **-7% of a frame on average** (god mode: corridors 56.2 -> 49.5, open
56.4 -> 49.1), worst frames unchanged (63-65%). CPU in asm, roll held: corridors 80.7 / 138.7 -> 79.6 /
123.6, open 67.9 / 126.1 -> 69.9 / 129.2; fps unchanged (~37-38).

**What:** the lines go into a separate edge plane, kept clean by drawing last frame's lines again (XOR); one
fill reads the edges and writes every word of the mask, so there is no clear.

**Why it didn't pay:** the clear is one channel and cheap; drawing every line twice doubles the line work,
and long vertical lines dominate the worst frames. Copying last frame's line groups into the list costs the
CPU about what the rays gained from the lighter bus.

**Code:** branch `exp/maze-roll-erase` (asm, twin, page; all checks exact: 3490 of 3490 runs, 0 px).

### Half-height mask (toggle) and a cheaper copper rebuild (test 12)

**Headline (CPU asm, roll held, rays every 32, rolls -24..24 x 12 poses, % of a frame, avg / worst):**

| map | full height | half height |
|---|---|---|
| corridors | 81.5 / 138.7, 37.6 fps (lowest 26.3) | **72.6 / 108.1, 44.7 fps** (lowest 32.8) |
| open | 68.0 / 126.2, 39.2 fps (lowest 28.3) | **63.1 / 110.7, 43.4 fps** (lowest 36.3) |

- **Blitter** (god mode): full 56 / 63-65 -> half **31-32 / 37-38**.
- **Copper rebuild while rolling** (the roll changing every frame, `tools/rollcop12.py`): full height
  33% -> **9.6%** median (2-18% by angle); half height 43% -> 38% (every line needs its WAIT and the mask's
  modulo, so the list is long whatever the roll).
- **Look:** half height gives the roof and floor edges 2-line steps: on screen vs the 3D truth 0.42-0.45% of
  pixels (full: 0.18%).
- All checks exact: asm vs twin 6900 of 6900 runs, blitter vs model 0 px, picture vs model 0 px. Test 10
  unchanged (`tools/quick10.py`: asm and path, 0 different, 50 fps).

**How:**
- Half height (`mask: half`, CTL SCALE 2 in roll mode): the mask holds 90 rows; the copper alternates
  BPL2MOD every line (each row shown twice); the roof and floor rows are halved and rounded (`>> 21`).
- The copper builder: the shear moves every Q or Q + 1 lines (32768 = Q s + R, s = 2 |tan|), so it steps from
  one change to the next (Bresenham on the gaps, one divide for the first). Full height writes only those
  lines (and the line before a word change, for the modulos).
- Not done: one shared list for the three buffers. While rolling, all three hold different rolls anyway.

**Open:** the Verify's copper stamp shows a single 99.9% on the first frame after some roll changes (1-3
cases a map); `rollcop12.py`, which times the rebuild on every frame, shows 2-18%. Cause not found yet; the
"roll held" figures leave those frames out.

**Found (2026-12-18, `tools/odd12.py`):** the 99.9% copper reading is a real stall, not a stamp error. On
those runs T_EDGES is at line L, h 87 and T_COP at the very start of line L, h 0-1, one frame later (then
T_DRAIN 2 lines after): the 68000 loses almost exactly one frame inside `rollcop`. Next to check: is the
hook entered again by the next vertical blank (does the host's level-3 handler lower the mask before the
hook?), or is `rollcop` writing a list the copper is about to run (a deferred swap)?
