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
| `src/api` | Scene API ("HAL") + `Runner`. Charges CPU cost per call. |
| `src/scenes` | Example effects written against the API. |
| `src/editor` | React + dockview editor shell. |
| `tests` | Vitest, runs in Node. |

## Smallest possible effect
```ts
const scene = {
  init(api) {},
  frame(api) { api.w('COLOR00', 0x0f00); }, // move.w #$0F00,$DFF180
};
```

Roadmap: V1 simulator · V2 control (API + UI, timeline) · V3 export to vAmiga.
