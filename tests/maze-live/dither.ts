/*
 * Dither (test 10): a few greys made to look like many, by lines one pixel wide.
 *
 * Only one scan line of the walls is stored and the display repeats it down the screen, so the only
 * dither a wall can carry is VERTICAL lines: a per-column mix. That is free. The pattern repeats every
 * 16 pixels, so one word per bitplane describes it, and a span is drawn by writing those words across
 * its words (a 68000 would do `move.w d0,(a0)+` with a mask at each end).
 *
 * The floor and the ceiling are the other playfield, which shows one colour per row, so their dither is
 * HORIZONTAL lines: the copper writes COLOR09 as the beam goes down. Their shade depends only on the
 * row, so that list is static: built once, never touched again.
 *
 * Playfield 1 is the odd bitplanes, so it can carry 2 planes (3 greys) or 3 planes (7 greys, the most
 * dual playfield allows: COLOR01-07). 3 planes means BPLCON0 must enable 5, because plane 4 comes along
 * with plane 5 whether it is wanted or not, and in lores the 5th plane steals DMA slots from the CPU.
 *
 * Levels run 0 (darkest) to (greys - 1) * PERIOD (lightest): the greys plus the mixes between
 * neighbours. Mixing two greys that are not neighbours is never used - same average, more noise.
 */

export type Planes = 2 | 3;
export type Period = 4 | 8 | 16;

/** `colours[i]` is what playfield-1 index i shows; `lo` is the lowest index used as a shade.
 *  Index 0 is transparent in playfield 1, so inside a wall it shows COLOR00 - black. That makes it a
 *  usable shade, not just a background, which is how the 2-plane palette gets four levels down to black.
 *  2 planes: 000 222 444 666, two intensity steps apart, darkest fully black.
 *  3 planes: seven greys one step apart starting at #333; index 0 is left unused there. */
export interface Pal { colours: readonly number[]; lo: number }
export const PALETTES: Record<Planes, Pal> = {
    2: { colours: [0x000, 0x222, 0x444, 0x666], lo: 0 },
    3: { colours: [0x000, 0x333, 0x444, 0x555, 0x666, 0x777, 0x888, 0x999], lo: 1 },
};
export const paletteOf = (p: Planes): readonly number[] => PALETTES[p].colours;
export const greysOf = (p: Planes): number => PALETTES[p].colours.length - PALETTES[p].lo;   // 4 or 7
/** What the emulator shows for a 4-bit channel, 8 bit. MEASURED off vAmigaHook, not assumed: it is not
 *  the naive v * 17. Points read back from the picture (v -> red): 0->0, 3->43, 4->59, 5->74, 6->90,
 *  7->107, 8->124, 9->140, 11->173. This line fits all of them to within 2, against a 16 gap between
 *  neighbouring greys, which is what the picture compare needs to tell them apart. */
export const emuRed = (v: number): number => (v === 0 ? 0 : Math.round(16.25 * v - 5.75));

/** The red channel of each palette entry, for reading the emulator's picture back. */
export const classRed = (p: Planes): number[] => paletteOf(p).map((c) => emuRed((c >> 8) & 0xF));

/** How a brightness becomes a level. `clean`: snap to the levels whose pattern is flat or a plain
 *  one-on-one-off, the only ones that read as a shade rather than as lines. */
export interface Shade { period: Period; clean: boolean; planes: Planes; }
export const maxLevel = (sh: Shade): number => (greysOf(sh.planes) - 1) * sh.period;    // 24 or 48
export const levelsOf = (sh: Shade): number => maxLevel(sh) + 1;                        // 25 or 49
export const snap = (level: number, sh: Shade): number =>
    sh.clean ? Math.round(level / (sh.period / 2)) * (sh.period / 2) : Math.round(level);

/** Ordered (Bayer) threshold for position i: the bits of i reversed, so the lines spread out evenly
 *  instead of clumping. Period 8: 0 4 2 6 1 5 3 7. */
export function threshold(i: number, period: Period): number {
    const bits = period === 4 ? 2 : period === 8 ? 3 : 4;
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    return r;
}

/** The colour index (1..greys) of position i at this level. i is the screen column for a wall,
 *  the screen row for the floor and the ceiling. */
export function colourAt(level: number, i: number, sh: Shade): number {
    const pal = PALETTES[sh.planes];
    const m = maxLevel(sh);
    const l = level < 0 ? 0 : level > m ? m : level;
    const base = Math.floor(l / sh.period), frac = l - base * sh.period;
    return Math.min(pal.colours.length - 1, pal.lo + base + (threshold(i & (sh.period - 1), sh.period) < frac ? 1 : 0));
}

/** One wall level as one word per playfield-1 bitplane (plane 1 = bit 0 of the index, plane 3 = bit 1,
 *  plane 5 = bit 2), 16 columns, bit 15 = the leftmost. The pattern is locked to screen column 0, so it
 *  never has to be re-phased. */
export function patternWords(level: number, sh: Shade): number[] {
    const w = new Array<number>(sh.planes).fill(0);
    for (let i = 0; i < 16; i++) {
        const c = colourAt(level, i, sh);
        for (let p = 0; p < sh.planes; p++) if ((c >> p) & 1) w[p] |= 0x8000 >>> i;
    }
    return w;
}

/** Every level's pattern, built once. */
export const patternTable = (sh: Shade): number[][] =>
    Array.from({ length: levelsOf(sh) }, (_, l) => patternWords(l, sh));

// --- floor and ceiling -----------------------------------------------------------------------------
export const FOG = 2.2;         // cells: where the fade is half way. Smaller = the dark band reaches further out.

/** Depth fog: 1 up close, towards 0 far away. Walls and floor share it, so they meet at the horizon. */
export const fogAt = (z: number): number => FOG / (z + FOG);

/** The same, scaled so the nearest thing on screen (the floor right under you, z = k / half) is a full 1
 *  and the draw distance `far` is a full 0 - so anything at or past it is the darkest colour, which with
 *  the 2-plane palette is black. Without the first scaling the whole picture would sit in the lower half
 *  of the range; without the second nothing would ever reach the bottom of it. */
export function fogNorm(z: number, k: number, half: number, far: number): number {
    const near = fogAt(k / half), end = fogAt(far);
    return Math.max(0, Math.min(1, (fogAt(z) - end) / (near - end)));
}

/** The level of a ceiling row (0 = top of the screen, half - 1 = just above the horizon). The floor
 *  mirrors it. Distance z = k / rows-from-the-horizon, so the gradient follows the perspective, not the
 *  screen: darkest at the horizon, lightest at the top and bottom edges. */
export function floorLevel(row: number, half: number, k: number, sh: Shade, far: number): number {
    return snap(fogNorm(k / (half - row), k, half, far) * maxLevel(sh), sh);
}

/** The colour index of each ceiling row, horizontally dithered. */
export function floorColours(half: number, k: number, sh: Shade, far: number): Uint8Array {
    const out = new Uint8Array(half);
    for (let y = 0; y < half; y++) out[y] = colourAt(floorLevel(y, half, k, sh, far), y, sh);
    return out;
}
