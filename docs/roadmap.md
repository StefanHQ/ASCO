# Amiga Creator Studio — Roadmap & decisions

_Last updated: 2026-11-06_

## The goal in one line
An "Amiga Game Maker": a **virtual OCS simulator** (no hard limits, but it measures and warns against real A500 limits), driven by a **scene graph + timeline editor**, with a path down to **real Amiga code** running in vAmiga and on real hardware.

## Status (2026-11-06)
- **V1 simulator:** done (repo StefanHQ/ASCO, PR #1 merged). Palette node, desktop UX, key menu, ticks on stacked branches (PRs #2, #3 open).
- **V2 framework (branch `framework-v2`):** objects layer stack, copper compositor + shared playfield, effect nodes (copper gradient, raster bars, plasma, rotozoomer, sine scroller, starfield), moving objects (Sprite, Bobs), Cavalry-style behaviours (oscillator / noise), undo / redo, autosave, JSON, per-node A500 budget, 3-part showcase. Research: `claude/research-demos-motion-tools.md`.
- **Open question:** name of the object group (Objects vs Layers, or split Objects / Effects).

---

## Roadmap

| Version | Goal | Done when… |
|---|---|---|
| **V1 Simulator** | The prototype, cleaned up: chip core as its own module, separate from the demo UI | Core runs without the demo page |
| **V2 Control** | USER can make it do things | Same change works via **API** and via a **small UI** |
| **V3 Export** | See the result in the vAmiga emulator | Same frame in sim and emulator |

Approach: **prototype → learn → rebuild clean.** Rewriting is cheap with AI; locking in the wrong architecture early is expensive. Don't over-engineer.

## Proof-of-concept use case: change the background colour
Runs through every version:
- **V1:** `COLOR00 = $0F00` → sim shows red
- **V2:** colour picker *or* `palette.set(0, '#F00')`; keyframe it → colour fades over time
- **V3:** export as copper list in asm (`dc.w $0180,$0F00`) + tiny startup code → assemble → run in vAmiga → same red

When this round trip works, the pipeline is proven.

---

## Decisions so far
- **Simulator = virtual OCS.** Real registers, chip RAM, copper, sprites, blitter, bitplanes (1–6, EHB, HAM6, dual playfield). God mode allowed; budget meter + warnings show what a real A500 can't do.
- **Out of scope for now:** hires, interlace, audio, real 68000 emulation.
- **Renderer split:** chip core → framebuffer (+ debug buffers) → separate presenter (Canvas now, WebGPU later if wanted).
- **The ladder (how close to real hardware):**
  1. Sim only
  2. Emulator + sim stuff drawn "dumbly" on top (extra pass; COLOR00-as-transparent gives "behind" too)
  3. Emulator does the hardware, editor feeds it data (assist, "Mega-CD style")
  4. Amiga does it all (in emulator)
  5. Real hardware
- **No Denise injection** into vAmiga. Overlay pass is enough for prototyping.
- **Levels = target settings, not conversions.** Like Unity platform import settings: each node has shared authoring params + per-target overrides + build settings. Non-destructive. Set by USER or AGENT.
  - "Preview as target": bake locked target settings (e.g. 64×64 export size) back into the preview.
- **Scene hierarchy:** Game/Demo → Scenes → Nodes → Components/Behaviours → Properties → Data (assets). Start simple, Godot-style, typed nodes for Amiga resources. Not full ECS yet.
- **Everything is a command in the API.** UI, scripts and the AGENT all use the same commands → undo/redo and AI automation come for free.
- **Measuring in the emulator:** "good enough values" at start; hand-tune nodes from them.
- **Asynchronous update rates (ticks):** scene → node → track, Full 50 / Half 25 / Quarter 12.5. Work is charged only on tick frames.
- **V2: simulate the pixels, charge the real cost.** Effects compute pixels in JS; each charges what its real 68000 / blitter / copper technique would cost (one cost table, to calibrate against vAmiga in V3).
- **V2: layer stack like After Effects** (top = front), one merged copper list, one shared playfield → bitplanes.

## Open questions (decide by using it)
- Line-based effects (e.g. sine line-scroll): node behaviour or scene/screen-level register effect?
- Fixed node types vs components: settle after the first prototype.
- Objects vs effects: one layer stack, or separate groups?
- Licence: vAmiga is GPL (its CPU core, Moira, is MIT). Shipping a modified vAmiga likely makes the editor GPL too. Decide before V3.

---

## Where to work
| Where | For |
|---|---|
| **claude.ai, this Project** | Thinking, decisions, specs, quick throwaway prototypes |
| **Claude Code in VS Code** | Building the real thing (multi-file, runs code, shows diffs) |
| **Git** | Version history; every step can be undone |

Skip Cursor (extra tool and subscription, no real gain).

## Next steps
1. Define **way of working**: acceptance criteria, communication, dev process. Shared across all software projects.
2. Review V2 (preview link below), decide the open questions, merge the PR chain.
3. V3: export to vAmiga, calibrate the cost table.

## Links
- V1 prototype (simulator): https://claude.ai/artifact/WU1p4KG4hMkoW73mbP74Ki
- V2 editor preview: https://claude.ai/artifact/5vostdXAXgzN8183xKSi7A
