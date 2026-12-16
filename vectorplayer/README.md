# vectorplayer

Tests for the mask / line-list idea (rotoscoped one-colour masks drawn by the blitter). Kept apart from the editor for now.

- Test page: `tests/08-mask-fill.html` (+ `tests/08-mask-fill.ts`, `tests/mask-fill/mask.ts`). God mode only.
- `tools/maskrun.py`: headless Chrome runs `verify` or `sweep` and prints the result. `python3 vectorplayer/tools/maskrun.py sweep out.png 300`
- `tools/maskraw.py`: prints the host's raw start/end lines for the CPU-fed mode (used to find the overrun at 256 lines).
- Needs: `npm run emu`, `public/host.adf`, `npm run dev`, playwright and google-chrome.
