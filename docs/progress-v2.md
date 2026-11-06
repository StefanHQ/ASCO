# Framework v2: progress log

Autonomous "go wild" run on branch `framework-v2` (2026-11-06). Each step is tested, committed and pushed before the next.

## Plan (in order)
1. ✅ Research → `docs/research.md`
2. ✅ Engine: scene objects (layer stack), Display node, copper compositor, shared playfield, number/bool/enum/text property types, per-node cost breakdown
3. ✅ Effect nodes: copper gradient, raster bars, plasma (copper chunky / chunky + C2P), rotozoomer, sine scroller, starfield
4. ✅ Behaviours engine (Cavalry style): Oscillator (sine/triangle/square/saw), Noise; add/multiply/replace. ⏳ UI
5. Editor: menu bar, add / delete / reorder objects, generic property editors, numeric curves, undo / redo, autosave, JSON import / export
6. Showcase project built only from nodes; docs; preview

## Decisions (judgment calls made without asking)
- **Simulate the pixels, charge the real cost.** Effects compute pixels in JS and inject them into chip RAM (your "simulator assists the Amiga" idea); each effect charges what its real technique would cost (`src/project/costs.ts`). Numbers are estimates from 68000 timings, documented in one place so they can be tuned against vAmiga later.
- **Layer stack like After Effects:** objects[0] is the front. Copper effects and chunky effects both respect the order.
- **Copper compositor** merges every node's copper work into one list (line values + exact rows), emits only changes, restores base colours, and handles the line-255 wait.
- **Display is a global node** (bitplanes 0–5). Chunky effects draw into one shared playfield; it becomes bitplanes at the end of the frame (conversion is free in the sim; effects already pay for their C2P).
- **Static effects cost 0 per frame** (precalculated once); an object pays only on its own ticks and only if something moves (keys, behaviours, or speed ≠ 0).
- **Scroller text starts on screen** at t = 0 and wraps in from the right.

## Next / ideas parked
- (filled in as the run goes)
