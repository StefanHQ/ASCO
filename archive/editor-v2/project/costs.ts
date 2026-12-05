/* Cost model: rough 68000 / blitter numbers for what a real A500 would spend.
 * CPU in 68000 cycles (one PAL frame ≈ 141,800), blitter in colour clocks (one frame = 70,824).
 * These are estimates from instruction timings, not measurements; they exist so the budget
 * meter tells the truth about the *shape* of the cost (what scales with what). */

export const COST = {
  /** Raster bars: copy one shade from a table per bar per line. */
  BAR_LINE: 16,
  /** Sine deformer: table lookup + scale per line (the MOVE value write is charged by the register field). */
  SINE_LINE: 12,
  /** A script tick: on the Amiga this is your own 68000 code; the base cost is the call + a few loads. */
  SCRIPT_TICK: 60,
  /** Plasma: 3 sine-table lookups + add + store, per cell (copper) or chunky pixel. */
  PLASMA_CELL: 30,
  /** Rotozoomer inner loop per chunky pixel (texture fetch, two steps, store). */
  ROTO_PIXEL: 32,
  /** Chunky → planar: per screen pixel per bitplane (≈ 8 cycles per byte per plane with merges). */
  C2P_PIXEL_PLANE: 1,
  /** Starfield: erase + move + plot one star (offset tables, bclr / bset). */
  STAR_2D: 70,
  /** Starfield with perspective (table instead of divs). */
  STAR_ZOOM: 140,
  /** CPU to set up one blit (~8 register writes + wait for the blitter). */
  BLIT_SETUP: 40,
  /** Blitter start-up per blit, colour clocks. */
  BLIT_START_CC: 4,
  /** Draw one new font column into the scroll buffer. */
  SCROLL_GLYPH: 120,
} as const;

/** Blitter colour clocks per word for the channels used (A, B, C, D) — at least 2. */
export const blitCC = (words: number, channels: number) => words * Math.max(2, channels);
