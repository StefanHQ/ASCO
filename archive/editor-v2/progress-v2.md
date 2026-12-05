# Framework v2: progress log

Autonomous "go wild" run on branch `framework-v2` (2026-11-06). Each step is tested, committed and pushed before the next.

## Plan (in order)
1. ✅ Research → `docs/research.md`
2. ✅ Engine: scene objects (layer stack), Display node, copper compositor, shared playfield, number/bool/enum/text property types, per-node cost breakdown
3. ✅ Effect nodes: copper gradient, raster bars, plasma (copper chunky / chunky + C2P), rotozoomer, sine scroller, starfield
4. ✅ Behaviours engine (Cavalry style): Oscillator (sine/triangle/square/saw), Noise; add/multiply/replace, with UI cards
5. ✅ Editor: menu bar, add / delete / reorder objects, generic property editors, value curves, undo / redo, autosave, JSON import / export, per-node budget
6. ✅ Showcase project built only from nodes (default on first run)
7. ✅ Moving objects: **Sprite** (hardware sprite) and **Bobs** (blitter objects, snake via count + delay)
8. ✅ Fixes from the browser check: copper colours no longer leak between frames; JSON dialog fills on open
9. ✅ Docs, preview

## Decisions (judgment calls made without asking)
- **Simulate the pixels, charge the real cost.** Effects compute pixels in JS and inject them into chip RAM (your "simulator assists the Amiga" idea); each effect charges what its real technique would cost (`src/project/costs.ts`). Numbers are estimates from 68000 timings, documented in one place so they can be tuned against vAmiga later.
- **Layer stack like After Effects:** objects[0] is the front. Copper effects and chunky effects both respect the order.
- **Copper compositor** merges every node's copper work into one list (line values + exact rows), emits only changes, restores base colours, and handles the line-255 wait.
- **Display is a global node** (bitplanes 0–5). Chunky effects draw into one shared playfield; it becomes bitplanes at the end of the frame (conversion is free in the sim; effects already pay for their C2P).
- **Static effects cost 0 per frame** (precalculated once); an object pays only on its own ticks and only if something moves (keys, behaviours, or speed ≠ 0).
- **Scroller text starts on screen** at t = 0 and wraps in from the right.
- **Showcase is the first-run project.** The Testproject (one colour) is still under File › Open example.
- **Sprites and bobs are objects in the same layer stack.** Sprites are always in front of the playfield (that's the hardware); bobs draw into the playfield in layer order.
- **Sprite animation follows the Frame track's ticks.** Put Frame on Quarter: it animates at 12.5 fps while X / Y move at 50 (the coin in the showcase does this).
- **Bob cost** = cookie-cut (A mask, B image, C background → D, 4 cc/word) + erase (D only) per bob, interleaved planes. 16×16 at 4 planes ≈ 1.1 % of a frame each.
- **Copper base = what the CPU wrote.** The API keeps a CPU-side copy of the registers; colours reset to it every frame, so every frame renders the same in any scrub order.

## Pass 3 (branch `unity-nodes`): Unity / Cavalry structure
- **Globals** = registers (Palette, Display). **Controllers** = global objects that drive registers per line (Gradient, Raster bars, Sine deformer), a stack with blend modes (replace / add / subtract); the sum of all controllers on a register is compiled into the copper list. **Objects** = Sprite and Bobs only. **Components** attach to a node (Unity style): Script (JS, every tick), and the playfield drawers (plasma, roto, scroller, stars) attached to Display.
- **Script API:** `t, f, get(prop), set(prop, v)` (overrides keys and behaviours), `reg(name, line, value, blend?, to?)` (→ copper), `cpu(cycles)`, `H`. Errors show as warnings.
- **Sprite:** channel = colour group (pairs), priority in front of / behind the playfield (OCS has one PF2P number: warned when pairs don't line up). **Bob:** blit minterm (copy 2 / OR, XOR 3 / cookie-cut 4 channels) and which bitplanes it goes into (all / 1–2 / 3–4), both priced.
- Showcase: sun glow gradient ADDed on the sky, a BPLCON1 sine wobble in part C, a bounce script on the coin.

## Next / ideas parked
- **Sprite multiplexing:** reuse a channel lower on the screen (copper repositions it): more than 8 sprites, still real hardware.
- **Duplicator + stagger** (Cavalry): one node, N copies, values staggered per copy. Bobs' count + delay is the first taste.
- **Loop modes** on tracks (loop / ping-pong / hold) and per-object time offset.
- **Copper vertical zoom / stretch** via BPLxMOD per line (seen in many 2015+ OCS demos).
- **Music sync:** module position / E8 effect commands as a timeline track (Naphta-style).
- **Calibrate costs.ts against vAmiga** (V3): run the same frame on both and compare.
- **Bob images from files** (IFF / PNG, palette-reduced), sprite images too.
