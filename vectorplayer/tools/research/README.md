# Research scripts

One-off analysis scripts behind the research doc (Project doc `research-mask-drawing-packing.md`). Kept so the numbers can be redone; not part of any build. Paths inside are the ones from the session that ran them (`/home/claude/...`): edit them before a rerun.

## methods/ (method comparison, 2026-12-17)
- `raster_methods.py`: tile, byte-delta, row-span and chain-code sizes on the dancer masks.
- `vertex_stability.py`: how many vertices repeat between frames (before the coherent tracer).
- `adf_scan.py`: per-track packing scan of the Eon and Batman Rises disks.

## batman/ (Batman Rises disassembly, research doc section 4b)
- **What:** drive vAmigaWeb headless, snapshot the vector scenes, dump memory, disassemble, decode the streams.
- **Needs:** the dev server (`npm run dev`, emulator in `public/emu`), Playwright + Chrome, Python `capstone`, the two Batman Rises ADFs. Machine: A500, 512 KB chip + 1 MB slow (AROS; 512 KB slow shows "1MB NEEDED").
- `emu_repl.py` + `emu.sh`: a long-lived emulator session fed through a pipe (`js`, `sh` = RetroShell, `shot`, `save` memory, `snap`/`load` snapshots, `survey` = screenshots + snapshots over time).
- `run.py`, `probe.py`: first boot runs and the memory-config probe.
- `m68dis.py` (disassemble a range of a chip + slow dump), `findblit.py` (blitter line / fill set-ups), `pcref.py` (pc-relative references to an address), `callers.py` (branches and jsr to an address), `partinfo.py` (a part's VBlank hook and polygon-library calls).
- `br_model.py` (the frame decoder), `br_stats.py` (stats + raster), `br_decode.py` (first city-band decoder).
