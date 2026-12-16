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
