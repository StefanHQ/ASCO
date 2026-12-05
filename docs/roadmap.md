# Amiga Creator Studio — Roadmap & decisions

_Last updated: 2026-12-05_

## The goal in one line
An "Amiga Game Maker": a **scene graph + timeline editor** that drives the **real (emulated) Amiga chipset** through the Amigo core, with god-mode extras drawn on top, and a path down to **real Amiga code** running in vAmiga and on real hardware.
_(Until 2026-11-06 the plan was a virtual OCS simulator as the engine; see "Emulator first" below.)_

## Status (2026-12-05)
- **Three parts, three repos** (see "Architecture" below).
- **vAmigaHook** (fork of vAmigaWeb, was vAmigaWebEd): JS access to the running Amiga: chip / slow / fast RAM, custom registers, a callback every frame in vertical blank, and a chip-state debug readout. Built by GitHub Actions, published on GitHub Pages.
- **Amigo test 1 runs live** (ladder step 3): dual playfield with 6 bitplanes, copper bar, a 7-colour gouraud torus drawn by JS into playfield 1 (god blit), the same torus copied by the real blitter into playfield 2 (CPU-driven **11.8%** of the frame, copper-driven **8.9%**), and a 64×64 clock from 4 attached sprite pairs. The 68000 only runs a small host program.
- Emulator fixes on the way, all in the fork: the register-change queue overflowed with many editor writes at once (8 → 256 entries); changes due at the same moment were applied newest-first (now in order); the service worker reloaded the page after each deploy.
- **ASCO editor UI:** work in progress, not connected to Amigo yet.

## Status (2026-11-06)
- **V1 simulator:** done (repo StefanHQ/ASCO, PR #1 merged). Palette node, desktop UX, key menu, ticks on stacked branches (PRs #2, #3 open).
- **V2 framework (branch `framework-v2`):** objects layer stack, copper compositor + shared playfield, effect nodes (copper gradient, raster bars, plasma, rotozoomer, sine scroller, starfield), moving objects (Sprite, Bobs), Cavalry-style behaviours (oscillator / noise), undo / redo, autosave, JSON, per-node A500 budget, 3-part showcase. Research: `claude/research-demos-motion-tools.md`.
- **Open question:** name of the object group (Objects vs Layers, or split Objects / Effects).

---

## Architecture (2026-12-05)

| Part | Repo | What it is |
|---|---|---|
| **ASCO** | StefanHQ/ASCO | The editor: timeline, scene graph, inspector, UI. Talks only to Amigo. |
| **Amigo** | StefanHQ/ASCO, `amigo/` | Lean core, like a PICO-8 virtual console that outputs to vAmiga: base functions (blits, copper, palette, sprites, frame loop), the blit list and the host program. Usable without ASCO (headless, scripts, AI). |
| **Amiga** | StefanHQ/vAmigaHook (public fork) | The emulator plus generic memory / register access. Knows nothing above it. |

**Emulator first:**
- **Emulator** = the truth: picture, real cost (% of frame), real limits and quirks.
- **Scene model** (in the editor / Amigo) = what the editor knows: positions, bounding boxes, picking, dragging, timeline. Clicking tests the scene model, not pixels. Dragging changes the next frame's copper list or sprite words.
- **Overlays** = editor widgets and god-mode extras (e.g. more sprites than the hardware has), drawn on top of the emulator picture.
- **No separate chipset simulator** to build or maintain.

---

## Roadmap

| Version | Goal | Done when… |
|---|---|---|
| **V1 Simulator** | The prototype, cleaned up: chip core as its own module, separate from the demo UI | Core runs without the demo page |
| **V2 Control** | USER can make it do things | Same change works via **API** and via a **small UI** |
| **V3 Export** | See the result in the vAmiga emulator | Same frame in sim and emulator |

_2026-12-05: V3's goal (see it in vAmiga) is reached a different way: the editor feeds the emulated Amiga live through Amigo (ladder step 3) instead of exporting asm first._

Approach: **prototype → learn → rebuild clean.** Rewriting is cheap with AI; locking in the wrong architecture early is expensive. Don't over-engineer.

## Proof-of-concept use case: change the background colour
Runs through every version:
- **V1:** `COLOR00 = $0F00` → sim shows red
- **V2:** colour picker *or* `palette.set(0, '#F00')`; keyframe it → colour fades over time
- **V3:** export as copper list in asm (`dc.w $0180,$0F00`) + tiny startup code → assemble → run in vAmiga → same red

When this round trip works, the pipeline is proven.

---

## Decisions 2026-12-05
- **Emulator first** (see Architecture). ASCO's own simulator shrinks to a scene model; no second chipset to keep in sync with vAmiga.
- **Amigo is its own repo:** a lean core usable headless (pure code or AI, no editor), which ASCO then uses (e.g. for scrubbing). Name: Amigo.
- **Injection is for own projects only**, not for patching other people's running demos or games.
- **Writes from JS:** custom registers (with real side effects), chip RAM (copper lists, bitplanes, sprites), slow / fast RAM (precalc tables, code). Writes happen once per frame in vertical blank; changes during the frame are the copper's job.
- **Two kinds of blits, same blit list:** **god blits** (JS writes the pixels, free) and **real blits** (the real blitter, driven by the CPU host or by the copper, measured as % of the frame).
- **Host program:** a floppy boot block that takes over from AROS, runs CPU blits at the top of each frame and writes beam lines to a status block. JS does all display setup. No exit; reset is the exit.
- **Machine:** set by Amigo at every boot: ECS chipset, 2 MB chip, no slow RAM, 2 MB fast, 68000, AROS ROM (free). More chip RAM than an A500 makes prototyping easier; the editor should later warn about data above 512K.
- **Asm is assembled outside the browser for now** (vasm in the GitHub build); an in-browser assembler later.
- **Builds:** every repo builds on GitHub Actions and publishes to GitHub Pages; minutes per build is fine. Merging to `main` publishes. Fast local builds only when needed later.
- **Debug readout:** `vAmigaHook.debug()` and the Debug button show the chip state the emulator really holds.
- **Scrubbing:** later, via emulator saved states (e.g. one per second, then run forward). Instant jumps in a simulator would often be fake anyway, since real scenes keep state (double buffers, restored backgrounds).
- **Backlog:** PR preview links (Netlify or Cloudflare Pages), Amigo issue #5. Possible because the emulator is bundled into Amigo's site (`emu/`).

## Decisions so far (2026-11-06)
- **Simulator = virtual OCS.** _(Replaced 2026-12-05 by "Emulator first".)_ Real registers, chip RAM, copper, sprites, blitter, bitplanes (1–6, EHB, HAM6, dual playfield). God mode allowed; budget meter + warnings show what a real A500 can't do.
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
- **V2: simulate the pixels, charge the real cost.** _(2026-12-05: the emulator now measures the real cost; the cost table is only needed for god-mode work.)_ Effects compute pixels in JS; each charges what its real 68000 / blitter / copper technique would cost (one cost table, to calibrate against vAmiga in V3).
- **V2: layer stack like After Effects** (top = front), one merged copper list, one shared playfield → bitplanes.

## Open questions (decide by using it)
- Line-based effects (e.g. sine line-scroll): node behaviour or scene/screen-level register effect?
- Fixed node types vs components: settle after the first prototype.
- Objects vs effects: one layer stack, or separate groups?
- Licence: vAmiga is GPL (its CPU core, Moira, is MIT). Shipping a modified vAmiga likely makes the editor GPL too. Decide before V3. _(2026-12-05: the modified emulator lives in its own public fork; Amigo talks to it in the browser. Still to decide for ASCO and Amigo.)_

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
- Test 1 (live): https://stefanhq.github.io/ASCO/tests/
- Test 2 (live): https://stefanhq.github.io/ASCO/tests/test2.html
- vAmigaHook (live): https://stefanhq.github.io/vAmigaHook/
- Repos: https://github.com/StefanHQ/ASCO · https://github.com/StefanHQ/vAmigaHook
- V1 prototype (simulator): https://claude.ai/artifact/WU1p4KG4hMkoW73mbP74Ki
- V2 editor preview: https://claude.ai/artifact/5vostdXAXgzN8183xKSi7A
