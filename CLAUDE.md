# ASCO — Amiga Creator Studio

An editor / engine to prototype and build demos and games for **Amiga OCS (A500, PAL)**.
Core idea: a **virtual OCS** that behaves like the real chipset (registers, chip RAM,
copper, blitter, sprites, bitplanes) but has no hard limits. It measures every frame
against a real A500 and warns when something would not fit.

Roadmap: V1 simulator core · V2 control (API + UI, timeline) · V3 export to vAmiga.

## Working rules (from the product owner)
- **No code without an explicit "go".** Without it, only explore and propose.
- If a spec doesn't map cleanly onto the code, **stop and ask**. Don't work around it.
- If the work grows beyond what was agreed, **pause and validate** before continuing.
- Don't do unasked extras (docs, refactors, features). Note side ideas, raise them when a topic closes.
- Short, scannable answers. When introducing a new term or file: one line each of what / why / how.
- Performance is reported as **% of the A500 frame budget**, not ms.
- Hardware-first, demoscene mindset: every feature should map to something a real 68000 + OCS can do.

## Architecture (layers only talk downwards)
```
src/editor   React UI (dockview panels). Canvas for the screen + timeline tracks.
src/scenes   Example effects, written against src/api only.
src/api      Scene API ("HAL"): register writes, blits, copper builder, alloc. Charges CPU cost.
src/core     Chip core: chip RAM, custom regs, copper, blitter, sprites, Denise. NO DOM, NO React.
```
- `src/core` and `src/api` must stay **headless**: tests run in Node, so any DOM use breaks them.
- Scenes never touch `OCS` internals directly except via the API object (`api.m` is an escape hatch for asset loading only).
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
