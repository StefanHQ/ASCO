/*
 * Dither (test 10): three greys made to look like many, by lines one pixel wide.
 *
 * Only one scan line of the walls is stored and the display repeats it down the screen, so the only
 * dither a wall can carry is VERTICAL lines: a per-column mix. That is free. The pattern repeats every
 * 16 pixels, so one word per bitplane describes it, and a span is drawn by writing that word across its
 * words (a 68000 would do `move.w d0,(a0)+` with a mask at each end).
 *
 * The floor and the ceiling are the other bitplane, which holds one bit, so a row of them can only ever
 * be ONE colour. Their dither is therefore HORIZONTAL lines: the copper writes COLOR09 as the beam goes
 * down. Their shade depends only on the row (distance = K / rows from the horizon), so that list is
 * static: built once, never touched again.
 *
 * Levels run 0 (darkest) to 2 * PERIOD (lightest): the three greys plus the mixes between neighbours.
 * Mixing the darkest with the lightest is never used - same average, twice the noise.
 */

export const COLOURS = [0x000, 0x333, 0x777, 0xBBB] as const;   // index 0 = background, 1..3 = the three greys
export const CLASS_R = [0x00, 0x33, 0x77, 0xBB] as const;       // their red channel, 8 bit (to read the picture back)

export type Period = 4 | 8 | 16;
export const levelsOf = (p: Period): number => 2 * p + 1;       // 9, 17 or 33 shades

/** How a brightness becomes a level. `clean`: snap to the five levels whose pattern is flat or a plain
 *  one-on-one-off (0, 1/4, 1/2, 3/4, full). Those are the only ones that read as a shade rather than as
 *  lines, so five honest shades can beat seventeen noisy ones. */
export interface Shade { period: Period; clean: boolean; }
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

/** The colour index (1..3) of position i at this level. i is the screen column for a wall,
 *  the screen row for the floor and the ceiling. */
export function colourAt(level: number, i: number, period: Period): number {
    const max = 2 * period;
    const l = level < 0 ? 0 : level > max ? max : level;
    const base = Math.floor(l / period), frac = l - base * period;
    return Math.min(3, 1 + base + (threshold(i & (period - 1), period) < frac ? 1 : 0));
}

/** One wall level as two bitplane words (plane 1 = bit 0 of the index, plane 3 = bit 1), 16 columns,
 *  bit 15 = the leftmost. The pattern is locked to screen column 0, so it never has to be re-phased. */
export function patternWords(level: number, period: Period): [number, number] {
    let w1 = 0, w3 = 0;
    for (let i = 0; i < 16; i++) {
        const c = colourAt(level, i, period);
        if (c & 1) w1 |= 0x8000 >>> i;
        if (c & 2) w3 |= 0x8000 >>> i;
    }
    return [w1, w3];
}

/** Every level's pattern, built once. */
export const patternTable = (period: Period): [number, number][] =>
    Array.from({ length: levelsOf(period) }, (_, l) => patternWords(l, period));

// --- floor and ceiling -----------------------------------------------------------------------------
export const FOG = 2.2;         // cells: where the fade is half way. Smaller = the dark band reaches further out.

/** Depth fog: 1 up close, towards 0 far away. Walls and floor share it, so they meet at the horizon. */
export const fogAt = (z: number): number => FOG / (z + FOG);

/** The same, scaled so the nearest thing on screen (the floor right under you, z = k / half) is a full 1.
 *  Without this the whole picture would sit in the lower half of the range. */
export function fogNorm(z: number, k: number, half: number): number {
    return Math.min(1, fogAt(z) / fogAt(k / half));
}

/** The level of a ceiling row (0 = top of the screen, half - 1 = just above the horizon). The floor
 *  mirrors it. Distance z = k / rows-from-the-horizon, so the gradient follows the perspective, not the
 *  screen: darkest at the horizon, lightest at the top and bottom edges. */
export function floorLevel(row: number, half: number, k: number, sh: Shade): number {
    return snap(fogNorm(k / (half - row), k, half) * 2 * sh.period, sh);
}

/** The colour index (1..3) of each ceiling row, horizontally dithered. */
export function floorColours(half: number, k: number, sh: Shade): Uint8Array {
    const out = new Uint8Array(half);
    for (let y = 0; y < half; y++) out[y] = colourAt(floorLevel(y, half, k, sh), y, sh.period);
    return out;
}
