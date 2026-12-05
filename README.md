# ASCO — Amiga Creator Studio

An editor and engine to prototype and build demos and games for the **Amiga OCS (A500, PAL)**.

**Emulator first:** a real Amiga, emulated by [vAmigaHook](https://github.com/StefanHQ/vAmigaHook),
is the truth: the picture, the real cost (as % of a frame) and the real limits. JavaScript drives it;
the editor keeps a scene model for picking, dragging and the timeline, and draws its widgets on top.

Early days: what runs today are two test pages.

## Try it
- **Test 3, sprite keys (newest):** https://stefanhq.github.io/ASCO/tests/ — keyframe 16 × 16 hardware sprites (in progress).
- **Test 1:** https://stefanhq.github.io/ASCO/tests/01-blits.html — dual playfield, a JS-drawn torus copied by the
  blitter (driven by the CPU or the copper, cost shown as % of the frame), a sprite clock, a copper bar.
- **Test 2:** https://stefanhq.github.io/ASCO/tests/02-god-scrub.html — a tiny editor on the same scene:
  select and drag, inspector, timeline with transport, and two kinds of scrubbing:
  **god** (JS recreates any frame from a saved scene state) and **real** (emulator snapshots).

## Layers
Each layer talks only to the one below it.

| Layer | Where | What |
|---|---|---|
| ASCO editor | `tests/` for now | UI: viewport overlays, inspector, timeline, transport |
| AMega | later | Scene graph, components, scripting on top of Amigo |
| Amigo | `amigo/` | Lean core: drives the emulated Amiga (registers, chip RAM, copper, blits, sprites, frame loop) plus a small 68000 host program. Usable headless. |
| vAmigaHook | [own repo](https://github.com/StefanHQ/vAmigaHook) | vAmigaWeb plus hooks: read and write the running Amiga's RAM and registers from JS, and a callback every frame |

Naming: `asm.*` functions have a 68000 twin that runs on a real Amiga; `js.*` ("god") ones are fed by
JS only. Precalculated tables, copper lists and bitplanes are data (assets), not functions.

## Repo layout
| Folder | What |
|---|---|
| `amigo/src/` | The Amigo core (`amigo.ts`) and types for the emulator API (`vamigahook.ts`) |
| `amigo/host/` | The host boot block (`host.s`, 68000 asm, vasm) |
| `amigo/tools/` | `mkadf.mjs` (boot block → `.adf`), `fetch-emu.sh` (fetches the emulator) |
| `tests/` | The test pages: `index.html` is always the newest test, older ones keep a numbered name; `ui/tokens.css` holds the design tokens |
| `docs/` | `roadmap.md` |
| `archive/` | The earlier virtual-OCS simulator and v2 React editor; read-only, not built |

## Build
TypeScript + Vite. GitHub Actions builds every push and PR and deploys `main` to GitHub Pages:
1. vasm assembles `amigo/host/host.s`, `mkadf.mjs` wraps it into `public/host.adf`
2. `fetch-emu.sh` puts the emulator into `public/emu`
3. `npm run build`: type check (`tsc`), then Vite builds the pages into `site/tests`

Locally (Node 22):
```bash
npm install
npm run emu      # fetch the emulator into public/emu (once)
npm run dev      # dev server; open the URL it prints
```
The host disk (`public/host.adf`) needs vasm; without it, copy `host.adf` from the live site into `public/`.

## Credits and licence
The emulator is [vAmigaWeb](https://github.com/vAmigaWeb/vAmigaWeb) by mithrendal, built on
[vAmiga](https://github.com/dirkwhoffmann/vAmiga) by Dirk W. Hoffmann, with hooks added in
[vAmigaHook](https://github.com/StefanHQ/vAmigaHook). The 68000 host is assembled with
[vasm](http://sun.hasenbraten.de/vasm/) by Volker Barthelmann and Frank Wille.

ASCO is licensed under the GNU General Public License v3 (`LICENSE`), the same licence as the emulator it ships with.
