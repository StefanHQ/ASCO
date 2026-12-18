# vectorplayer

Tests for the mask / line-list idea (rotoscoped one-colour masks drawn by the blitter). Kept apart from the editor for now.

- Test page: `tests/08-mask-fill.html` (+ `tests/08-mask-fill.ts`, `tests/mask-fill/mask.ts`). God mode only.
- `tools/maskrun.py`: headless Chrome runs `verify` or `sweep` and prints the result. `python3 vectorplayer/tools/maskrun.py sweep out.png 300`
- `tools/maskraw.py`: prints the host's raw start/end lines for the CPU-fed mode (used to find the overrun at 256 lines).
- Needs: `npm run emu`, `public/host.adf`, `npm run dev`, playwright and google-chrome.

## Data (v0)
- Format: `vectorplayer/data/test.json`, `{format:'mask-lines', version:1, plane:[320,256], frames:[{lines:[[x1,y1,x2,y2]...], ref:[{closed, pts}...]}]}`. `lines` are what the blitter draws (ints, plane pixels); `ref` is the original outline (floats), for the overlay only.
- `tools/make-test-svgs.mjs <folder>`: makes the 48 test SVG frames (blob with an orbiting hole).
- `tools/svg2lines.mjs out.json frame_*.svg`: SVG frames to that JSON. Reads polygon, polyline, path with M L H V Z. Anything else stops with a message.
- Player: test page shape "data (test.json)", playback 25 Hz. Checkbox `ref` overlays the original outlines on the picture.

## glTF source (v0)
- Region is now 320x180 (a 16:9 Amiga frame, rows 38..217 of the plane); the SVG test data is refitted to it.
- `tools/glb2lines.mjs in.glb out.json`: animated meshes + one camera (export from Blender with Animation and Cameras on) to the same line-list JSON. Front faces are projected, merged into one outline per frame, clipped to the camera frame. `ref` = each object's convex-hull silhouette (an independent check). First run: `cd vectorplayer/tools && npm install` (polygon-clipping).
- `data/cubes.glb` + `data/cubes.json`: two cubes, 100 frames, fixed camera. Test page shape "data (cubes.json)".
- Limits: top-level nodes only (no parents), linear animation of translation and rotation, one perspective camera.

## Image / video source (v0)
- `tools/mask2lines.mjs <video|gif|folder> out.json [--tol 1] [--minarea 11] [--step 1] [--thresh 128] [--frames N]`: black-and-white mask footage to the same JSON. ffmpeg decodes; threshold, outline tracing along pixel edges (holes too), Douglas-Peucker simplify. No AI. Needs ffmpeg.
  - `--tol` output pixels: the detail / edge-count dial. `--minarea` output px²: drops specks and small text. `--step 2`: every 2nd frame, half rate.
  - `ref` = the outline at 0.3 px tolerance (near full detail), so the overlay shows what `--tol` costs.
- Test page: **Load JSON** loads any of these files from your computer (nothing to commit); the side panel shows its budget (frames, edges per frame, size at 4 B/edge + 2 B/ring + 2 B/frame, KB/s).
- Footage and its JSON stay out of the repo (third-party clips).

## Packing (VPK1, track 2)
- `tools/pack.mjs <video|gif|folder|frames.json> out.vpk [--budget BYTES | --kbs KB_PER_S] [--ladder 1,1.5,2,3,4,6]`: packs every outline as small steps from vertex to vertex (1 byte when both steps are in -8..7, else 3). With a budget it traces the footage at the ladder of tolerances and keeps, per frame, the finest one that fits: an even stream where heavy frames give up detail. Writes `out.vpk.txt`: per frame the tolerance, bytes and wrong pixels against the full outline. Checks its own round trip.
- Steady stream: `--kbs K --buffer BYTES` loads K KB/s into a read-ahead buffer (full at the start); heavy frames borrow from light ones, and when the buffer would run dry the frame that loses the fewest pixels per byte saved steps down. Dancers at 5.3 KB/s: a 4 KB buffer cuts the worst frame from 2785 to 1778 wrong pixels against the per-frame cap; 16 KB to 982.
- Format: the comment at the top of `pack.mjs`. Page decoder: `tests/mask-fill/vpk.ts` (test page 8, **Load file** takes .vpk).
- Frame-to-frame deltas: measured, not built (see Coherent tracing below).
## VPK2: grid and middle steps
- `pack.mjs ... --grid G`: vertices on a G-pixel grid (stored divided by G; the decoder multiplies back, one add or a shift on the 68000). `--mid 1`: a 2-byte step for dx, dy in -32..31 (lossless). Either one writes VPK2 (format in pack.mjs); page 8 plays both.
- Dancers (420 frames), wrong pixels against the full outline:

| | grid 1 | grid 2 | grid 3 |
|---|---|---|---|
| tol 1 | 123.7 KB, 1.52% | 91.1 KB, 4.00% | 80.7 KB, 4.11% |
| tol 1 + middle steps | 102.6 KB, 1.52% | 84.5 KB, 4.00% | 77.9 KB, 4.11% |
| tol 2 | 95.5 KB, 2.59% | 71.1 KB, 4.65% | 59.8 KB, 4.71% |
| tol 2 + middle steps | **75.8 KB, 2.59%** | 60.7 KB, 4.65% | **54.5 KB, 4.71%** |

- Middle steps: -17 to -21% for free. The grid costs more detail than a higher tolerance at the same size, except at the low end: tol 2 + grid 3 + middle steps is 20% smaller than tol 4 (68.5 KB, 4.74%) at the same error.

## Disc estimates (squeeze.mjs)
- `tools/squeeze.mjs tol1.json tol2.json tol4.json [--only rows|curves|patches|frames]`: size (VPK2 step coding, no LZ) and wrong pixels as shown, for: x/y grids shown as 1x2 / 1x4 rows, quadratic curves, a coarse outline + codebook tile patches, every other frame stored (hold or interlace blend). Sizes and pictures only, no CPU numbers.
- Dancers, against tol 2 + grid 3 + middle steps (54.5 KB, 4.65%): none of these beat it at the same error yet. y grid on full-height tracing: 52.4 KB, 5.1% (1x2). Curves: 68.9 KB, 4.6%. Patches: 61.1 KB, 5.1%. Half the frames: 27.2 KB but 10.5% (fast motion: hold and interlace alike).
- Traced at row height (`mask2lines --rows N`, shown 1 x N): 1x2 tol 2 grid 1 = 54.1 KB, 4.42%; 1x2 tol 2 grid 3 = 47.4 KB, 5.25%; 1x4 tol 2 grid 3 = 35.6 KB, 6.74%. On disc that is only 0-5% better than full height at the same error; the gain is at run time (fewer edges: 70 a frame at 1x2 tol 2 vs 93, and half the rows to fill).

## Coherent tracing (vertices kept between frames)
- `tools/mask2lines.mjs ... --keep R`: a vertex of the last frame that lies within R output pixels of the new outline stays exactly where it was; the outline between kept vertices is simplified as usual, and kept vertices the outline no longer needs are dropped. Less edge jitter where the shape holds still.
- `--track R`: the same, but a kept vertex moves onto the new outline (it follows the shape); every frame gets `ids` (a stable id per vertex) for delta tests.
- `tools/deltaest.mjs tracked.json`: the size a frame-delta stream would have (sketch format in its header: keep / move / drop / insert runs against the last frame's outline), next to VPK1. Sizes only, no decoder.
- Dancers, tol 2 (fast motion):

| | edges/frame | same vertex as the last frame | VPK1 | wrong pixels | delta estimate |
|---|---|---|---|---|---|
| plain | 93 | 3.8% | 95.5 KB | 2.59% | |
| keep 1 | 95 | 18.8% | 95.9 KB | 2.74% | |
| keep 2 | 100 | 26.5% | 97.9 KB | 2.89% | |
| track 2 | 95 | 31.5% carried over, moved 1.0 px avg | 94.8 KB | 2.84% | 104% of VPK1 |
| track 8 | 95 | 57.3% carried over, moved 2.5 px avg | 94.4 KB | 3.17% | 101% of VPK1 |

- Chevron GIF, tol 1 (more static): delta estimate 79% of VPK1 (track 2 and 4).
- So far: deltas do not pay on fast motion (about half the vertices are new every frame); `--keep 1` buys 5x more steady vertices for +0.4% size.

## Tiles (TVQ1, the C64 "Bad Apple 64" route)
- `tools/tilevq.mjs <video|gif|folder|frames.json> out.tvq [--tile 16|8] [--book 256] [--chunk 128]`: cuts the full outline of every frame (the `ref` of a mask2lines file) into 16x16 or 8x8 tiles, builds a codebook of K tiles per chunk of frames (binary k-means), and per frame stores a changed-tile bitmap and the codebook index of each changed tile. Writes `out.tvq.txt` (per frame: changed tiles, bytes, wrong pixels). Checks its own round trip. Format: the comment at the top of the tool.
- Test page 8 plays it (**Load file** takes .tvq), god mode: all codebooks in chip RAM, and per frame one blit per tile that differs between the back plane and the frame (16x16: A to D copy, 3 register writes a tile; 8x8: cookie cut with a constant byte mask in BLTADAT and B shifted 8 for odd columns, 4 writes). No clear, no lines, no fill. `tools/maskrun.py tiles file.tvq` checks the picture against the player's model (MATCH for 16x16 and 8x8, both feeders) and prints cost samples.
- Dancers (420 frames), against the full outline, cost on page 8 (copper feeds the blitter, % of a 50 Hz frame):

| | size | KB/s | wrong pixels | drawing |
|---|---|---|---|---|
| vectors VPK1 tol 1 | 123.7 KB | 7.4 | 1.52% | 39-53% (lines + clear + fill) |
| vectors VPK1 tol 2 | 95.5 KB | 5.7 | 2.59% | 37-46% |
| tiles 16x16, 256, one codebook | 52.5 KB | 3.1 | 4.54% | 3.5-8% (54-98 tiles) |
| tiles 16x16, 1024, one codebook | 113.0 KB | 6.7 | 3.37% | |
| tiles 8x8, 256, one codebook | 136.8 KB | 8.1 | 1.67% | 16-26% (199-301 tiles) |
| tiles 8x8, 1024, one codebook | 233.1 KB | 13.9 | 1.06% | |

- A codebook per 128 frames instead of one for the whole clip: 16x16/256 76.6 KB, 4.39%; 8x8/256 143 KB, 1.65%. The 8x8 change bitmap alone is 120 bytes a frame (50 KB); K = 1024 indices take 2 bytes (10 would do).
- The CPU-fed numbers on page 8 go through the host's generic register list and are 2-3x the copper ones; an asm tile player would be the real comparison with vplay.

## asm player (track 1)
- `asm/vplay.s` -> `prebuilt/vplay.bin`: the 68000 player. Test page **11-vector-asm** loads it and a VPL1 stream (made from the JSON by `tests/mask-fill/vpl.ts`) into chip RAM and hands the machine over; JS then only reads counters.
- Per frame: blitter clear, prepass (edges into blitter / CPU lists), CPU dots (1-row edges) and CPU edges (y-major, up to N rows), blitter lines (one pixel per row, XOR), blitter fill. Pixel-exact with the god-mode model (Verify, and `vp_headless.py check` while playing).
- Pipeline: the CPU prepares frame k+1 while the blitter fills frame k (the blitter interrupt starts the fill when the clear ends). Ring of 2..16 slots renders ahead; the vertical blank shows the next ready slot every HOLD frames and counts drops.
- Box-sized buffers (the Batman Rises idea): each frame is drawn into a buffer exactly its box wide and high, taken from a ring of memory (the arena, "slots" x 7200 bytes, at least 3) by a small allocator while playing; the copper shows it in place (DDFSTRT/DDFSTOP from the box's words, plane DMA on from its first row to its last). Up to 31 frames ahead.
  - Cubes (small boxes): 30 frames ahead in 3 frames of memory (was 2).
  - Dancers (boxes 86% of the frame): 10.5 frames per 64 KB instead of 9.1. At 50 fps, tol 1, dots: 3 frames of memory = 45 drops a pass (fixed 3-slot ring: 0), 4 = 0 drops. Variable sizes leave gaps in a small arena: use 4 or more for wide clips.
- Page: data, rate (source / 50 / 25 fps), arena size (in full frames), edges (blitter / dots / cpu N), Verify, Sweep.
- Build: `vasmm68k_mot -quiet -Fbin -m68000 -o vectorplayer/prebuilt/vplay.bin vectorplayer/asm/vplay.s` (vasm 2.0f; CI does not assemble, commit the .bin).
- `tools/vp_headless.py`: verify / sweep / check / look from the command line (local dev server).

## Rows mode (1x2 / 1x4) in the asm player

- **What:** each row of the data is shown 2 or 4 screen lines high. Page 11: the `1x1 / 1x2 / 1x4` select (`VC_ROWS`).
- **Why:** the player draws 2 or 4 times fewer rows: less blitter and CPU, smaller buffers.
- **How:** the page divides y by N before packing (VPL2 in rows). `buildrows` makes one copper entry per screen line
  (WAIT, BPL1MOD, slot). BPL1MOD = -S repeats a row, 0 goes on; per frame `showrows` sets the plane on / off slots
  and rewrites the -S values only when the box width changes.

## Packed streams (VPK1 / VPK2) in the asm player

- **What:** page 11 loads a `.vpk` (pack.mjs) and keeps it packed in memory; vplay unpacks each frame in asm just before it renders it. The `VPK / VPL2` select plays the same file unpacked, for comparison.
- **Why:** memory: dancers tol 2 is 95.5 KB (VPK1) or 75.8 KB (VPK2 middle steps) instead of 161.5 KB VPL2.
- **How:** `unpack` turns one packed frame into a VPL2 frame in `DECBUF` (box, rings, vertices); the rest of the player is unchanged. A vertex is one long (x << 16 + y), so a one-byte step is one table add. Grid 1 at rows 1x1 writes it as it is; other grids and the rows mode go through two small tables. Its cost shows as "unpack avg" (% of a 50 Hz frame) and counts in the busy time.

### Boxes and reading in place

- **`pack.mjs --box 1`** (VPK2 flags bit 1): each frame starts with its box (first / last 16-pixel column, first / last row in grid units), 4 bytes a frame (dancers: +1.7 KB). Rows now stay inside 0..179 at every grid (grid 3 could reach row 180 before).
- **Read in place:** box + grid 1 + rows 1x1: the prepass decodes the packed frame itself (`prepassk`, the same classify as `prepass`, built from one macro), no unpack pass. Page 11 shows "read in place".
- **Other boxed files** (grid 2-3, rows 1x2 / 1x4): unpacked into DECBUF as before, without the min / max per vertex.
- **Dancers tol 2, busy avg / worst (% of a 50 Hz frame):** VPL2 40.0 / 62.3; VPK2 mid unpacked 55.3 / 87.2; VPK2 mid + box read in place 48.5 / 76.7; grid 3 mid unpack 16.1 % -> 11.7 % with boxes.
