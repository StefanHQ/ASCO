# Amiga Creator Studio — Roadmap & decisions

_Last updated: 2026-12-10_

## The goal in one line
An "Amiga Game Maker": a **scene graph + timeline editor** that drives the **real (emulated) Amiga chipset** through the Amigo core, with god-mode extras drawn on top, and a path down to **real Amiga code** running in vAmiga and on real hardware.
_(Until 2026-11-06 the plan was a virtual OCS simulator as the engine; see "Emulator first" below.)_

## Status (2026-12-10)
- **Two repos.** StefanHQ/ASCO is the monorepo (editor, Amigo core, tests, docs, archive). StefanHQ/vAmigaHook is the emulator fork. The old Amigo repo is merged into ASCO and deleted (a zip backup is kept).
- **Stack:** TypeScript (strict) + Vite for everything; React for the editor panels; plain TS for everything that runs per frame. Licence: GPL v3 (same as the emulator).
- **Test pages** (`https://stefanhq.github.io/ASCO/tests/`, `index.html` is always the newest):
  - **01-blits:** dual playfield, JS-drawn torus copied by the real blitter: CPU-driven **11.8%** of the frame, copper-driven **8.9%**; sprite clock; copper bar.
  - **02-god-scrub:** tiny editor: select, drag, inspector, edit log, transport; **god scrubbing** (JS re-simulates from saved scene states, ~1 KB/s) and **real scrubbing** (emulator snapshots, ~11 MB each). God and real frames match.
  - **03-sprite-keys:** editor layout rebuilt in React: toolbar, outliner, viewport, inspector, timeline. Up to 8 hardware sprites (16 × 16, 3 colours) on 4 colour pairs; keyframe position, pair colours and image; easing; autokey; timeline tracks with colour strips. The viewport reads the emulator's picture straight from its memory (pixel-sharp zoom). Sprite cost on a real A500: close to 0% of the frame. **God / asm toggle:** a 68000 player plays the same keys (integer tween, same maths in JS and asm), pixel-identical to god mode; player cost ~4–5% of the frame for one sprite. Asm mode is read only (watch, scrub, profile).
  - **04-ai-keys:** an AI prompt box per sprite (object level, one shot): one call to the Claude API (Sonnet, structured outputs) writes all the sprite's keys; the editor locks while it works; Revert AI; results by kind in the info bar. API key kept in the browser. A run costs ~2–3 cents.
  - **05-mod-music** (newest): a Song node with a MOD parser and offline renderer in Amigo (god mode only): pattern view in the inspector, note lanes on the timeline, WebAudio playback that follows the timeline.
- **Next:** a test for the code levels (see below): one function with its declaration, a TS twin, an asm twin and the compare. Figma (path 2) is pushed back; the UI stays small and brute for now.

---

## Layers (2026-12-05), each talks only to the one below

| Layer | Where | What it is | Comparable to |
|---|---|---|---|
| **ASCO editor** | ASCO `tests/` for now | UI: viewport overlays, inspector, outliner, timeline, transport. Scriptable (commands; MCP later). | the editor |
| **AMega** | later | Scene graph, components, scripting on top of Amigo; distils a scene into god mode or real asm. | OpenGL / RenderWare |
| **Amigo** | ASCO `amigo/` | Lean core: drives the emulated Amiga (registers, chip RAM, copper, blits, sprites, frame loop, picture readback) + the 68000 host program; a growing asm macro / module library. Usable headless (code, AI). | Vulkan |
| **vAmigaHook** | StefanHQ/vAmigaHook | vAmigaWeb plus hooks: read and write the running Amiga's RAM and registers from JS, a callback every frame. Bundled into the ASCO site by the build. Knows nothing above it. | the hardware |
| **vAmigaWeb / vAmiga** | upstream | The emulator (mithrendal / Dirk W. Hoffmann). | |

**Naming:** `asm.*` = has a 68000 asm twin and runs on a real Amiga; `js.*` (god) = JS feeds it, no asm twin. Precalculated tables, copper lists and bitplanes are **data** (assets), not functions.

**Emulator first:**
- **Emulator** = the truth: picture, real cost (% of frame), real limits and quirks.
- **Scene model** = what the editor knows: positions, bounding boxes, picking, dragging, keys. Clicking tests the scene model, not pixels.
- **Overlays** = editor widgets and god-mode extras, drawn on top of the emulator picture.
- **No separate chipset simulator** to build or maintain.

---

## Roadmap

| Step | Goal | State |
|---|---|---|
| **1 Monorepo** | Move Amigo and the tests into ASCO; archive the simulator and v2 editor | done |
| **2 TS + Vite** | Port Amigo and the tests; ASCO README; GPL v3 | done |
| **3 Clean up repos** | Amigo repo: issues moved to ASCO, repo deleted | done |
| **4 UI rebuild from specs** | Editor rebuilt bit by bit (test 3 first) | in progress |

Two tracks in parallel, switch when one is stuck:
- **Path 1, build:** widget by widget from specs, on provisional design tokens (`tests/ui/tokens.css`).
- **Path 2, learn:** a design system in Figma (tokens first, then base components); its values replace the token file. Not started yet.

Approach: **prototype → learn → rebuild clean.** Rewriting is cheap with AI; locking in the wrong architecture early is expensive.

---

## Decisions 2026-12-05 / 06
- **Monorepo** for ASCO + Amigo + tests; vAmigaHook stays its own repo (a clean, reusable fork: vAmigaWeb + hooks). Renamed from vAmigaWebEd; its JS API is `vAmigaHook`, its C exports `wasm_hook_*`.
- **TS + Vite for everything; React for panels.** Per-frame work (writes into the Amiga, picture readback, canvas) stays in plain TS outside React, so React only redraws panels on changes.
- **GPL v3** for ASCO, like the emulator it ships with.
- **God mode first.** Asm is paused; scenes are fed by JS for now.
- **Test pages:** `index.html` is always the newest test; older tests keep a numbered name (`01-blits`, `02-god-scrub`, `03-sprite-keys`). The toolbar shows test name · commit · date.
- **Sprites and colours (test 3):** sprites 0+1, 2+3, 4+5, 6+7 share colours (COLOR17–19, 21–23, 25–27, 29–31). A sprite belongs to a pair (not keyable yet); colour keys belong to the pair, so sprites on one pair share them. Colour keys are per frame for now; per-line and mid-line colour keys later.
- **Keys:** autokey (record button, red frame round the viewport). Without it, a change on a keyed property is "hot" (red outline) until keyed (diamond or K) and dropped when time moves. Keyed = yellow outline. New keys take the easing of the key before. Easing curves and key menu from the v2 editor.
- **Viewport:** the emulator page runs underneath, covered; the picture is read from emulator memory and drawn pixel-sharp. Wheel zoom in whole steps (never below fit), right-drag pans, F fits. Click picks the top sprite, clicking again cycles below; drag moves, Shift snaps to the 8 px grid.
- **Scrubbing:** god scrubbing (keys evaluated at time t, or JS re-simulation from saved scene states) is the default; real scrubbing (emulator snapshots) works and stays available.
- **Way of working:** skills `stefan-wow` (all work), `general-coder`, `amiga-coder`; loaded via `CLAUDE.md` and the Project instructions. Brute-force passes with placeholders and Claude's own initiatives are welcome; design review and tight specs follow.
- **Injection is for own projects only**, not for patching other people's demos or games.
- **Machine:** set by Amigo at every boot: ECS chipset, 2 MB chip, no slow RAM, 2 MB fast, 68000, AROS ROM. The editor should later warn about data above 512K chip.
- **Builds:** GitHub Actions on every PR; merging to `main` deploys to GitHub Pages. PR builds are not deployed, so live checks happen after the merge.

## Code levels and restructure passes (vision, 2026-12-09 / 10)
How code is made and kept in sync in ASCO. Not built yet; tried out test by test.

1. **Levels.** TS (god mode and editor only, never on the Amiga), C (logic, runs on the Amiga), asm (hot loops). You can enter at any level. Two paths per function:
   - **fast path:** TS → asm (AI), for the frame budget's hot spots
   - **logic path:** TS → C → asm (gcc), optional, for big logic that changes often (game states, rules, menus)

   A function can move from the logic path to the fast path when profiling shows it costs too much.
2. **A declaration file per function** is the interface for all levels: name, inputs and outputs (registers, types), the registers it changes, the memory and custom registers it may read and write. The interface only changes through the declaration; creating one makes an empty stub at every level.
3. **One owner level per function at a time.** The other levels are derived from it and flagged stale when it changes. Each level has a state: empty, AI-made, hand-made, verified.
4. **No free editing.** The inline editor shows one function's scope, even when a file holds several. Interface breaks are warnings; writes outside the declared memory or registers are flagged at run time in the emulator.
5. **Hand edits are pinned.** An update from above (TS → C → asm) never overwrites them; the pinned level is marked stale with a diff, and the user decides.
6. **AI diff review** after a change: it suggests where an optimisation can move between levels, but never applies it by itself.
7. **Conversion.** TS → C by our own converter for a restricted TS (integers, fixed arrays, no objects), no AI. C → asm by gcc. AI only for hand-tuned asm.
8. **Compare per function.** Same inputs, outputs compared byte for byte: that is what marks a level verified.
9. **Integration.** Test a component in isolation first, then together. Components declare what they use (copper lines, registers, sprites, DMA, blitter, chip RAM, CPU % of the frame). The editor shows conflicts before running; Amigo builds the copper list from the declarations; the AI gets the conflict list as context. Breaking at first is expected: the fix comes from a restructure pass. No separate simulator: the emulator is the truth, and "not possible" means not possible on the real hardware.
10. **Top layer.** Work is mostly prompts, state machines and animation controllers; code is rarely touched by hand.
11. **Restructure edits and passes.** The big step: a scene-level "director" on top of reusable parts.
    - **A special class of edit:** anything that changes how parts fit into a frame (call order, frame timing, copper list structure, blit queue order, small patches). Human or AI, it is logged the same way: who (person or agent, with the prompt or pass), what (the diff), why, and what it affects.
    - **Restructure pass per scene:** an agent finds the conflicts, makes the restructure edits and writes a summary of what it found, changed and could not do. God mode checks the display side (lines, registers, colours; the copper list mostly carries over); asm mode checks the timing (the CPU and blitter against the beam), where the 68k scheduling is rewritten from finished asm functions.
    - **Shared debug data:** conflicts from the declarations, a beam timeline per frame (what ran when, cost in % of the frame), hot colouring in the viewport and inspector. The same data for the user and the AI.
    - **Incremental reruns:** each decision records what it depended on; when keys or a routine change, only the decisions that depended on them are checked again.
    - **Rejected options are kept with their constraint and numbers** ("per-line copper bars need ~X% more bus time; the C2P blit holds it"). When a dependency improves (a faster C2P), the rerun re-checks them and reports what became possible.
    - **Patch objects:** generated code is its own object, not reusable, and marked as generated. It can hold copied or merged code (e.g. a C2P loop interleaved with copper writes) instead of calling the original. It records its sources and their versions, inherits their declarations, is flagged when a source changes, and is checked by the frame compare (god vs asm picture and memory).
    - **Locks:** components, functions, key tracks and restructure edits can be locked. No pass changes a locked item; if a fix needs it, the agent stops and reports.

## Decisions so far (2026-11-06), still valid unless noted
- **Out of scope for now:** hires, interlace, audio.
- **The ladder (how close to real hardware):** 1 sim only · 2 emulator + sim drawn on top · 3 emulator does the hardware, editor feeds it data (**where we are**) · 4 Amiga does it all (in emulator) · 5 real hardware.
- **Levels = target settings, not conversions** (like Unity platform import settings).
- **Scene hierarchy:** Game/Demo → Scenes → Nodes → Components/Behaviours → Properties → Data (assets). Start simple, Godot-style.
- **Everything is a command in the API.** UI, scripts and the AGENT all use the same commands → undo/redo and AI automation come for free.
- **Asynchronous update rates (ticks):** Full 50 / Half 25 / Quarter 12.5. Work is charged only on tick frames.
- **Layer stack like After Effects** (top = front).
- _(Replaced: "Simulator = virtual OCS" → emulator first; "simulate the pixels, charge the real cost" → the emulator measures the real cost.)_

## Open questions (decide by using it)
- Line-based effects (e.g. sine line-scroll): node behaviour or screen-level register effect?
- Fixed node types vs components: settle after more prototypes.
- Objects vs effects: one layer stack, or separate groups?

---

## Backlog
- PR preview links, so a PR can be tested live before merging (ASCO #8).
- Automatic god / real compare of frames (ASCO #9).
- Timeline: cut / copy / paste keys (ASCO #18).
- Keys: Flicker interpolation, an ordered in-between shade over frames (ASCO #19).
- Keyable sprite pair, for heavy copper scenes (later).
- Per-line and mid-line colour keys (later).
- Upstream PR to vAmiga for the SortedRingBuffer equal-key fix.
- Scrubbing: settle to real snapshots when the scrubber rests.
- The emulator's "newer version available" note.
- **CI and vasm (Dec 9):** vasm's source is no longer public (the GitHub mirror was purged Dec 8), so CI can't build host.adf / player.bin. Today CI uses the prebuilt files in `amigo/prebuilt/`; asm changes need a local rebuild + commit. Later: a Linux vasm binary in the repo (owner says OK), or port the asm to GNU as.
- **Music (test 05):** check the MOD audio against the real emulator clock (only tested with a simulated 50 Hz clock; audio restarts if it drifts more than 60 ms).
- **Music, next slices:** asm mode with LSP (converter lspx or LSPConvert, player asm, Paula DMA cost shown in the profiler); song control track and triggers (keys start music, music triggers keys); parked ideas: mute button and sound while scrubbing are now done (PR #33).
- **Music, nice to have (ideas, not agreed):**
  1. Sample trigger mode: stepping frame by frame, or hitting a keyframe, plays a sample.
  2. Channel volume shown as a curve in the timeline.
     1. Master volume, and an editable volume curve that converts to tracker volume (Cxx) data.
  3. Collapsed MOD track shows in colour how many channels play at a time, plus average and max volume as an overview.
  4. Edit the song data in the inspector only. Never edit data in the timeline (the timeline only shows it).

## Where to work
| Where | For |
|---|---|
| **claude.ai, this Project** | Thinking, decisions, specs, and building (cloud sessions with the repos) |
| **Git / GitHub** | Version history, PRs, builds, Pages |

## Links
- Newest test (live): https://stefanhq.github.io/ASCO/tests/
- Older tests: https://stefanhq.github.io/ASCO/tests/01-blits.html · https://stefanhq.github.io/ASCO/tests/02-god-scrub.html
- vAmigaHook (live): https://stefanhq.github.io/vAmigaHook/
- Repos: https://github.com/StefanHQ/ASCO · https://github.com/StefanHQ/vAmigaHook
- V1 prototype (simulator): https://claude.ai/artifact/WU1p4KG4hMkoW73mbP74Ki
- V2 editor preview: https://claude.ai/artifact/5vostdXAXgzN8183xKSi7A
