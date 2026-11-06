# ASCO — Amiga Creator Studio

Prototype → build demos and games for **Amiga OCS (A500, PAL)**.

V1 is a **virtual OCS**: chip RAM, custom registers, copper, blitter, sprites and bitplanes
(1–6 planes, EHB, HAM6, dual playfield) with no hard limits. Every frame is measured against
a real A500, and you get warnings when something would not fit.

## Run it
```bash
npm install
npm run dev      # editor at http://localhost:5173
npm test         # headless chip-core tests
```

## Layout
| Folder | What |
|---|---|
| `src/core` | Chip core. Headless, no DOM. |
| `src/api` | Hardware API ("HAL"), `Program`, `Runner`. Charges CPU cost per call. |
| `src/project` | Project data, keyframes, behaviours, node types (`fx/`), copper compositor + playfield (`frame.ts`), cost model (`costs.ts`), examples. |
| `src/editor` | React + dockview editor shell. |
| `tests` | Vitest, runs in Node. |

## What's in v2 (branch `framework-v2`)
- **Showcase** opens on first run: a 12 s three-part demo built only from nodes. Space plays.
- **Objects** (layer stack, top = front): Sprite, Bobs, Copper gradient, Raster bars, Plasma, Rotozoomer, Sine scroller, Starfield. Add them with **Add** or **+**.
- Every property can have **keys** (ease + flicker), **behaviours** (oscillator / noise) and its own **ticks** (50 / 25 / 12.5 fps). Right-click anything.
- **Budget** panel: % of an A500 frame, split by chip part and by node.
- Undo / redo, autosave, File › Project JSON to save or load.

## First test: animate a colour
1. File › Open example › Testproject. Outliner: Testproject › Color anim › Globals › **Palette** (a node). Its properties col00–col31 are listed under it in their own colour; **col00** is selected at start.
2. Inspector: click ◆ next to col00 to add a key at frame 0, set R/G/B or type a hex value.
3. Move the playhead (→, Shift+→ = 10 frames), change the colour: a new key is written.
4. Space plays. The fade steps in 16 levels per channel, like a real OCS.

## Smallest possible program
```ts
const program = {
  init(api) {},
  frame(api, t) { api.w('COLOR00', 0x0f00); }, // move.w #$0F00,$DFF180
};
```

Roadmap: V1 simulator · V2 control (API + UI, timeline) · V3 export to vAmiga.
