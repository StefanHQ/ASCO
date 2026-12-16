# fxtests

Tests for demo-effect ideas on the real chipset, kept apart from the editor (like `vectorplayer/`).

## Maze line (test 9)

**What:** a flat-shaded maze drawn by the display hardware: one 320 x 1 scan line of wall shades, shown on all 180 lines, plus a one-plane mask for floor and ceiling. Static data for now, no raycasting.

**Why:** almost no CPU or blitter work to show a maze. The per-frame work is only finding the visible walls, drawing the mask edges and filling them.

**How it displays:**
- Dual playfield, 3 planes. Playfield 1 = planes 1 + 3 = the line (3 greys + black), `BPL1MOD = -40` re-reads the same row every line. Playfield 2 = plane 2 = the mask, in front.
- The mask stores only the rows above the horizon (90). At line 90 the copper points plane 2 at the last stored row and sets `BPL2MOD = -80`: the bottom half reads the same rows backwards (a mirror, so the eye is at mid-height).
- Each playfield has its own modulo, which is why it is dual playfield: planes 1, 3 share `BPL1MOD`, planes 2, 4 share `BPL2MOD`.

**Files:**
- Page: `tests/09-maze-line.html`, `tests/09-maze-line.ts`, data in `tests/maze-line/data.ts` (generated).
- `data/`: `line.png` (the scan line), `mask.png` (the mask, top half used), `reference.png` (the picture the idea should give: hand-made mock-up).
- `tools/extract.py`: makes `tests/maze-line/data.ts` from the images (`python3 -I fxtests/tools/extract.py`).
- `tools/run.py`: headless run, prints the diff of the picture against the model and the reference, saves the picture 1:1 (`python3 -I fxtests/tools/run.py out.png [diff.png]`).

**Needs for run.py:** `npm run emu`, `cp amigo/prebuilt/host.adf public/`, `npm run dev`, playwright and google-chrome.

**Result:** the picture equals the model (the mirror rule applied to the data), 0 of 57,600 px differ. It differs from `reference.png` in 1,600 px (rows 105-169): the mock-up's bottom half is not an exact mirror of its top half (the eye is slightly off mid-height there).
