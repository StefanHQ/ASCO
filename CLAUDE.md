# ASCO — Amiga Creator Studio

An editor / engine to prototype and build demos and games for **Amiga OCS (A500, PAL)**.
Core idea: **emulator first.** The vAmigaHook emulator (vAmigaWeb with hooks) is the truth:
picture, real cost, real limits. JS drives it through Amigo; the editor keeps a scene model
for picking, dragging and the timeline, and draws its widgets as overlays.
Roadmap and decisions: `docs/roadmap.md`.

## Working rules (from the product owner)
- **Load the skills `stefan-wow`, `general-coder` and `amiga-coder` at the start of every task.**
- **No code without an explicit "go".** Without it, only explore and propose.
- If a spec doesn't map cleanly onto the code, **stop and ask**. Don't work around it.
- If the work grows beyond what was agreed, **pause and validate** before continuing.
- Don't do unasked extras (docs, refactors, features). Note side ideas, raise them when a topic closes.
- Backlog = GitHub issues, indexed in `docs/backlog.md`. New idea → create the issue (label `area:*`, maybe `type:*`) and add its line. At the end of a feature phase the review resyncs the file with the open issues.
- **UI text:** no explaining text inside panels; one short label per control at most; help and detail go into tooltips and the status bar (mocks too).
- Short, scannable answers. When introducing a new term or file: one line each of what / why / how.
- Performance is reported as **% of the A500 frame budget**, not ms.
- Hardware-first, demoscene mindset: every feature should map to something a real 68000 + OCS can do.
- Never push to `main`. Work on a feature branch and open a PR (ready, not draft). After a **major change** merge it yourself once the build is green, so he can test it in the browser; if something breaks, fix it later or roll back. Smaller or risky changes (asm, CI, rules): ask **"Merge?"** first.

## Layers (each talks only downwards)
```
ASCO editor   UI: viewport overlays, inspector, timeline, transport. Scriptable (commands, MCP later).
AMega         (later) scene graph / components / scripting on top of Amigo.
Amigo         amigo/  Lean core: drives the emulated Amiga (registers, chip RAM, copper, blits,
              sprites, frame loop) + the 68000 host program. Usable headless (code, AI).
vAmigaHook    Separate repo (StefanHQ/vAmigaHook). Emulator + generic memory/register access
              (vAmigaHook API). Bundled into the site by the build; knows nothing above it.
```
- `amigo/` never imports from the editor.
- Function naming: `asm.*` = has a 68000 asm twin and runs on a real Amiga; `js.*` (god) = JS feeds it,
  no asm twin. Precalculated tables / copper lists / bitplanes are **data** (assets), not functions.

## Repo layout
```
amigo/        src/amigo.ts (core), src/mod.ts (MOD parser + renderer, pure), src/playfield.ts (a picture as the playfield, god mode only), src/scroller.ts (a picture scrolled, Y-scaled and skewed by the copper per line, god mode only; tools/checks/scroller-model.ts checks it on a model of the fetch), src/vamigahook.ts (emulator API types), host/host.s (boot block
              host, vasm), tools/mkadf.mjs (ADF wrapper), tools/fetch-emu.sh (emulator → public/emu),
              prebuilt/ (host.adf, player.bin, bench.bin: built locally with vasm and committed: CI does not assemble;
              tween_num_c.bin + .lst: the C level compiled by gcc, included by bench.s)
              decl/ (one declaration per function: its interface for the TS, C and asm levels; types in src/decl.ts),
              asm/ (player.s, tween.s, tween_var.s = variants of tween_col, bench.s = asm test runner, tween_num_c.s = shim from the declared registers to gcc's stack arguments, scroller.s = asm.scroll_frame (the scroller's copper list), scrollbench.s = its test runner, checked by tests/check-scroller.html, dev server only),
              c/ (C level; tools/build-c.sh compiles it with gcc for the 68000), src/bench.ts (runs bench batches;
              check runs: do the registers and memory a function changes match its declaration?),
              tools/mkstubs.mjs (makes missing level files from the declarations, never overwrites, skips pinned levels),
              src/layout.ts (declared data layouts: pack / unpack), src/adapters.ts (TS level bindings: read inputs from memory;
              benchData: the converters that make a variant's data), src/tween_var.ts (TS twins of the variants; a declaration's
              "variants" become units "name.variant", see units() in src/decl.ts),
              src/scope.ts (one function's code out of a file + its hash), tools/stamp.mjs (records a passing compare in the
              declaration: hashes of the level's and the owner's code; the page shows owner / stale / changed / pinned from them)
tests/        test pages: index.html = the paint editor (07-paint, in paint/; the default page),
              older tests keep a numbered name: 01-blits.html, 02-god-scrub.html, 03-sprite-keys.html, 04-ai-keys.html, 05-mod-music.html, 06-code-levels.html (React, in code-levels/). The paint editor has PAINT mode and project folders (proto/ demo/ disk/, see paint/project.ts). ui/tokens.css = design tokens
docs/         roadmap.md
archive/      old virtual-OCS simulator and v2 React editor; read-only, not built (see archive/README.md)
.github/      build.yml: amigo/prebuilt → public/ (host.adf, player.bin, bench.bin), emulator → public/emu, tsc + vite build → site/tests/,
              Pages deploy on main
public/       not in git: host.adf and emu/, copied into the build as they are
```

## How it runs
- `Amigo.boot()` loads the emulator in a same-origin iframe (`emu/index.html` next to the page), sets the machine
  (ECS, 2 MB chip, 2 MB fast, 68000, AROS ROM), inserts `host.adf` and waits for the host.
- The host takes over the machine, runs CPU blits at the top of each frame and reports beam lines
  in a status block. JS does all display setup, in the frame hook (vertical blank).
- Memory map and register names: `amigo/src/amigo.ts` (`MAP`, `REG`, `ST`).
- Test 2 splits a frame into **sim** (scene logic) and **output** (writes to the Amiga).
  **God scrubbing** re-simulates in JS from a saved scene state (~1 KB/s) and lets the emulator
  draw one frame. **Real scrubbing** restores emulator snapshots (~11 MB each) and runs forward.
- Every edit is logged with its frame, so replays repeat it.

## Build and test
- TypeScript (strict) + Vite. `npm run build` = type check (`tsc`) + Vite build; a type error stops CI.
- Every change: branch → PR (GitHub Actions builds it) → merge → GitHub Pages. PR builds are not
  deployed, so live checks happen after the merge.
- Local: `npm install`, `npm run emu` (emulator → public/emu), `npm run dev`. Copy `amigo/prebuilt/host.adf`, `player.bin` and `bench.bin` into `public/`.
- **asm changes:** the toolchain comes from the kit (`kit/`, a pinned submodule): `git submodule update --init && source kit/setup.sh` gives `vasmm68k_mot` (vasm 2.0f, built from the kit's pinned mirror; the first build downloads outside code: the user OKs it once in chat). Then rebuild what changed (flags as in the kit's docs/PIPELINE.md) and commit the results to `amigo/prebuilt/`:
  `vasmm68k_mot -quiet -Fbin -m68010 -o build/host.bin amigo/host/host.s && node amigo/tools/mkadf.mjs build/host.bin amigo/prebuilt/host.adf`
  `vasmm68k_mot -quiet -Fbin -m68000 -o amigo/prebuilt/player.bin amigo/asm/player.s` (same for `bench.s`, and `scrollbench.s` after changing `scroller.s`)
  CI does not assemble yet (#44 moves that into CI with the kit's vasm).
- **Kit rules:** what Claude does alone or asks, the toolchain, the `amiga-coder` skill's main copy: `kit/docs/PERMISSIONS.md`, `kit/CLAUDE.md`. They apply here too; this file keeps only ASCO's own.
- **C changes:** after changing a file in `amigo/c/`, run `sh amigo/tools/build-c.sh` (needs `gcc-m68k-linux-gnu`), then rebuild `bench.bin` (it includes the C binary) and commit `amigo/prebuilt/`.
- Live pages: `https://stefanhq.github.io/ASCO/tests/` (newest test), `.../tests/01-blits.html`, `.../tests/02-god-scrub.html`, `.../tests/03-sprite-keys.html`, `.../tests/04-ai-keys.html`, `.../tests/05-mod-music.html`, `.../tests/06-code-levels.html` (the Amigo API tests).
- When a new test starts, the current index page gets its numbered name (e.g. `03-sprite-keys.html`) and the new test becomes `index.html`.
- After a deploy, browsers may keep old files for up to 10 minutes (Cmd+Shift+R).
