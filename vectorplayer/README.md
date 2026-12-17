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
- Frame-to-frame deltas: not yet. Each frame is simplified on its own, so only about 4% of vertices repeat from the previous frame (about 20% within 1 px); it needs a tracer that keeps vertices alive across frames first.
## asm player (track 1)
- `asm/vplay.s` -> `prebuilt/vplay.bin`: the 68000 player. Test page **11-vector-asm** loads it and a VPL1 stream (made from the JSON by `tests/mask-fill/vpl.ts`) into chip RAM and hands the machine over; JS then only reads counters.
- Per frame: blitter clear, prepass (edges into blitter / CPU lists), CPU dots (1-row edges) and CPU edges (y-major, up to N rows), blitter lines (one pixel per row, XOR), blitter fill. Pixel-exact with the god-mode model (Verify, and `vp_headless.py check` while playing).
- Pipeline: the CPU prepares frame k+1 while the blitter fills frame k (the blitter interrupt starts the fill when the clear ends). Ring of 2..16 slots renders ahead; the vertical blank shows the next ready slot every HOLD frames and counts drops.
- Page: data, rate (source / 50 / 25 fps), ring slots, edges (blitter / dots / cpu N), Verify, Sweep.
- Build: `vasmm68k_mot -quiet -Fbin -m68000 -o vectorplayer/prebuilt/vplay.bin vectorplayer/asm/vplay.s` (vasm 2.0f; CI does not assemble, commit the .bin).
- `tools/vp_headless.py`: verify / sweep / check / look from the command line (local dev server).
