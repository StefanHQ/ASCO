# ASCO — Amiga Creator Studio

An editor / engine to prototype and build demos and games for **Amiga OCS (A500, PAL)**.
Core idea: a **virtual OCS** that behaves like the real chipset (registers, chip RAM,
copper, blitter, sprites, bitplanes) but has no hard limits. It measures every frame
against a real A500 and warns when something would not fit.

Roadmap: V1 simulator core · V2 control (API + UI, timeline) · V3 export to vAmiga.
Current first test: animate one palette colour with keyframes and see it in the simulator.

## Working rules (from the product owner)
- **No code without an explicit "go".** Without it, only explore and propose.
- If a spec doesn't map cleanly onto the code, **stop and ask**. Don't work around it.
- If the work grows beyond what was agreed, **pause and validate** before continuing.
- Don't do unasked extras (docs, refactors, features). Note side ideas, raise them when a topic closes.
- Short, scannable answers. When introducing a new term or file: one line each of what / why / how.
- Performance is reported as **% of the A500 frame budget**, not ms.
- Hardware-first, demoscene mindset: every feature should map to something a real 68000 + OCS can do.
- Never push to `main`. **Default: commit on a feature branch** (and push the branch so work isn't lost). Open a PR only when the product owner asks; then write the PR text, open it as ready (not draft). He approves and merges without code review.

## Architecture (layers only talk downwards)
```
src/editor   React UI (dockview panels). Canvas for the screen, ruler and timeline tracks.
src/project  Project data (JSON) + keyframes + evaluator → a Program for the machine.
src/api      HardwareAPI ("HAL"): register writes, blits, copper builder, alloc. Charges CPU cost.
             Program (init + frame(t)), Runner (renders any frame t).
src/core     Chip core: chip RAM, custom regs, copper, blitter, sprites, Denise. NO DOM, NO React.
```
- `src/core`, `src/api` and `src/project` must stay **headless**: tests run in Node, so any DOM use breaks them.
- Programs compute everything from the frame number t, so any frame can be rendered in any order (scrubbing).
- Programs never touch `OCS` internals directly except via the API object (`api.m` is an escape hatch for asset loading only).
- Hierarchy: Project › Scene › **Globals** (registers: Palette, Display) · **Controllers** (stack, drive registers per line, blend replace/add/subtract → `regfield.ts` → copper list) · **Objects** (Sprite, Bobs; index 0 = front) · **Components** (attached by `parent`: Script, playfield drawers on Display). A **node** is typed (e.g. Palette) and has **properties** (col00–col31), like a Transform has pos/rot/scale. Properties are not child nodes, and the UI shows them in their own colour.
- Property paths match the API: `palette.col00`. Each property has a **type** (`src/project/props.ts`) that decides storage, UI and interpolation. `Color` (`src/project/color.ts`) is stored as `"$F00"`.
- Node types live in `src/project/fx/*` (registered in `fx/index.ts` → `registry.ts`); helpers in `nodes.ts`. They drive their own hardware: static work in init, animated work per frame, charged only on their ticks and only when something moves.
- Controllers blend into one **RegisterField** per frame, compiled into the **CopperComposer**; copper plasma adds rows to the composer directly; chunky effects draw into one shared **Playfield** (`frame.ts`), which becomes bitplanes at the end of the frame. Effects charge the real technique's cost from `costs.ts` (simulate the pixels, charge the real cost).
- Copper base values come from `HardwareAPI.cpuR` (what the CPU wrote); colour registers reset to it every frame, so frames render the same in any order.
- **Behaviours** (`behaviours.ts`, Cavalry style): oscillator / noise on number properties, add / multiply / replace.
- Examples in `examples.ts` (Showcase = first-run project). Editor menus in `src/editor/menus.tsx`; undo / redo and autosave in the store.
- Every editor action is a command in `src/editor/store.ts`, so scripts and the AGENT can call the same thing.
- Desktop-app feel: no browser right-click menu (only text fields keep theirs); use `openMenu()` from `src/editor/ContextMenu.tsx`. UI text is not selectable; only edit widgets are.
- Keys carry ease (linear / in / out / in-out / hold, cubic curves) and interpolation (normal / flicker = temporal dithering). Right-click a key: Edit (cut/copy/paste/delete), Interpolation, Easing. Update rates are **asynchronous**, like a real Amiga: ticks (VBLs per update) inherit scene `updateEvery` → node `ticks` → track `trackTicks[prop]` (Full 50 / Half 25 / Quarter 12.5). Each track is charged only on its own tick frames. Flicker needs Full ticks on its track: project setting `flickerBelow50fps` = warn (default) or off.
- The framebuffer is 12-bit Amiga colour (`Uint16Array`); converting to RGBA is the presenter's job.

## Simulator fidelity
- Beam-accurate per line, not cycle-exact. Colour clock (cc) = 2 lowres pixels; PAL line = 227 cc, frame = 312 lines.
- Copper at 1× speed: one MOVE per 4 cc (8 lowres px). WAIT/SKIP compare beam position like hardware.
- Blitter runs instantly; its cost is counted (cc per word × channels).
- CPU is an estimate charged by the API (rough 68000 cycle counts per call), not emulated.
- God mode: virtual sprites 8–31, up to 8 MB chip RAM, faster copper. All flagged in warnings.
- Not in V1: hires, interlace, audio, blitter line mode, real 68000.

## Commands
- `npm run dev` — editor at localhost
- `npm test` — headless core tests (Vitest)
- `npm run typecheck`, `npm run build`
