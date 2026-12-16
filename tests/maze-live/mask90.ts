/*
 * Mask for the maze (test 10): the open space above the walls, 320 x 90 rows, one bitplane.
 * Pure code: the edge lines for the blitter, the register writes, and a software model of
 * what the blitter draws (used to check the real result).
 *
 * Rule (checked against the real blitter in test 8): lines are drawn XOR, one pixel per row
 * (the first pixel of the row in travel order); the exclusive fill runs right to left and the
 * edge pixel is in on the right, out on the left.
 *   -> for every pair of neighbouring columns k, k+1 and every row y where the ceiling
 *      (y < c(k)) changes, one edge pixel at column k. The fill then gives exactly the ceiling.
 * Column -1 (the left screen edge) is a real column here: the row has one padding word on the left.
 */
import type { Blit } from '../../amigo/src/amigo';
import { REG } from '../../amigo/src/amigo';
import { W, HALF as H, type Span } from './maze';

export const PAD = 16;                          // pixels of padding on the left
export const STRIDE = 42;                       // bytes per row: 1 padding word + 20 words
export const WORDS = STRIDE / 2;
export const BYTES = H * STRIDE;
export const BW = W + PAD;                      // buffer width in pixels

const R = {
    CPTH: 0x048, CPTL: 0x04A, APTH: 0x050, APTL: 0x052, DPTH: 0x054, DPTL: 0x056,
    CMOD: 0x060, BMOD: 0x062, AMOD: 0x064, DMOD: 0x066, BDAT: 0x072, ADAT: 0x074,
} as const;

export type Pt = [x: number, y: number];

export interface RowPlan {
    x1: number; y1: number;         // first pixel drawn (a column of -1 .. 319, a row of 0 .. 89)
    xMajor: boolean; left: boolean;
    major: number; minor: number;
    err0: number;                   // the blitter's error term at that first pixel
    pts: Pt[];                      // the pixels the blitter steps through (the first of each row is kept)
    steps: number;
}

/** A line, drawn top to bottom, but only the pixels whose row is in [rowLo, rowHi). Horizontal lines give null. */
export function planRows(ax: number, ay: number, bx: number, by: number, rowLo: number, rowHi: number): RowPlan | null {
    let x1 = ax, y1 = ay, x2 = bx, y2 = by;
    if (y1 === y2) return null;
    if (y1 > y2) { [x1, y1, x2, y2] = [x2, y2, x1, y1]; }
    const dx = x2 - x1, dy = y2 - y1, adx = Math.abs(dx);
    const xMajor = adx >= dy;
    const major = xMajor ? adx : dy, minor = xMajor ? dy : adx;
    const left = dx < 0;
    const stepX = left ? -1 : 1;
    let x = x1, y = y1, err = 4 * minor - 2 * major;
    let start = -1, startErr = 0, n = 0;
    const pts: Pt[] = [];
    for (let i = 0; i <= major; i++) {
        if (y >= rowHi) break;
        if (y >= rowLo) {
            if (start < 0) { start = i; startErr = err; }
            pts.push([x, y]);
            n++;
        }
        if (xMajor) {
            x += stepX;
            if (err >= 0) { y++; err += 4 * (minor - major); } else err += 4 * minor;
        } else {
            y++;
            if (err >= 0) { x += stepX; err += 4 * (minor - major); } else err += 4 * minor;
        }
    }
    if (n === 0) return null;
    return { x1: pts[0][0], y1: pts[0][1], xMajor, left, major, minor, err0: startErr, pts, steps: n };
}

/** The register writes for one line (11): XOR into the plane, one pixel per row. */
export function lineBlit(p: RowPlan, plane: number): Blit {
    const bx = p.x1 + PAD;
    const aul = p.xMajor ? (p.left ? 1 : 0) : 0;
    const sul = p.xMajor ? 0 : (p.left ? 1 : 0);
    const sud = p.xMajor ? 1 : 0;
    const con1 = (sud << 4) | (sul << 3) | (aul << 2) | 0x03 | (p.err0 < 0 ? 0x40 : 0);   // SING + LINE
    const addr = plane + p.y1 * STRIDE + ((bx >> 4) << 1);
    return [
        [REG.BLTCON0, ((bx & 15) << 12) | 0x0B4A],          // A, C, D on; D = A xor C
        [REG.BLTCON1, con1],
        [R.APTH, 0], [R.APTL, p.err0 & 0xFFFF],
        [R.BMOD, 4 * p.minor], [R.AMOD, (4 * (p.minor - p.major)) & 0xFFFF],
        [R.CPTH, addr >>> 16], [R.CPTL, addr & 0xFFFF],
        [R.DPTH, addr >>> 16], [R.DPTL, addr & 0xFFFF],
        [REG.BLTSIZE, (p.steps << 6) | 2],
    ];
}

// --- the edges of a span list --------------------------------------------------------------
export interface Shift { sx: number; sy: number; }
/** The sloped lines are drawn moved by this much (found by comparing with the per-column truth). */
export const SHIFT: { rise: Shift; fall: Shift } = { rise: { sx: -1, sy: -1 }, fall: { sx: 0, sy: -1 } };

const clampRow = (y: number): number => Math.min(H, Math.max(0, y));

/** The edge lines of one frame: a sloped line for every span whose top edge is not level, and a vertical
 *  line at every step between neighbouring columns (span borders and both screen edges). */
export function edgePlans(spans: Span[], shift = SHIFT): RowPlan[] {
    const out: RowPlan[] = [];
    const add = (p: RowPlan | null): void => { if (p) out.push(p); };
    let prev = 0;                                       // the ceiling rows of the column to the left (virtual column -1: none)
    for (const s of spans) {
        const c0 = Math.round(s.ya), c1 = Math.round(s.yb);
        const a = clampRow(c0);
        if (a !== prev) add(planRows(s.x0 - 1, prev, s.x0 - 1, a, Math.min(a, prev), Math.max(a, prev)));   // the step between column x0-1 and x0
        if (c1 !== c0) {
            const sh = c1 > c0 ? shift.rise : shift.fall;
            add(planRows(s.x0 + sh.sx, c0 + sh.sy, s.x1 + sh.sx, c1 + sh.sy, Math.max(0, Math.min(c0, c1)), Math.min(H, Math.max(c0, c1))));
        }
        prev = clampRow(c1);
    }
    if (prev !== 0) add(planRows(W - 1, prev, W - 1, 0, 0, prev));                 // the step to the virtual column 320
    return out;
}

// --- one frame as blits -----------------------------------------------------------------------
export type Parts = 'full' | 'clear' | 'lines';       // what to run: everything, only the clear, clear + lines (for the cost split)

/** clear, constants, the lines, then a descending exclusive fill of the whole buffer. */
export function maskBlits(plans: RowPlan[], plane: number, parts: Parts = 'full'): Blit[] {
    const blits: Blit[] = [];
    blits.push([
        [REG.BLTCON0, 0x0100], [REG.BLTCON1, 0],
        [R.DPTH, plane >>> 16], [R.DPTL, plane & 0xFFFF],
        [R.DMOD, 0],
        [REG.BLTSIZE, (H << 6) | WORDS],
    ]);
    if (parts === 'clear') return blits;
    blits.push([
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.ADAT, 0x8000], [R.BDAT, 0xFFFF],
        [R.CMOD, STRIDE], [R.DMOD, STRIDE],
    ]);
    for (const p of plans) blits.push(lineBlit(p, plane));
    if (parts === 'lines') return blits;
    const last = plane + (H - 1) * STRIDE + (WORDS - 1) * 2;
    blits.push([
        [REG.BLTCON0, 0x09F0], [REG.BLTCON1, 0x0012],
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.APTH, last >>> 16], [R.APTL, last & 0xFFFF],
        [R.DPTH, last >>> 16], [R.DPTL, last & 0xFFFF],
        [R.AMOD, 0], [R.DMOD, 0],
        [REG.BLTSIZE, (H << 6) | WORDS],
    ]);
    return blits;
}

// --- software model: what the blitter should have drawn ----------------------------------------
export type Grid = Uint8Array;                  // BW x H pixels (0 or 1); column x of the screen is index x + PAD

/** The edge pixels (XOR) and how many pixels were toggled twice (they cancel). */
export function modelLines(plans: RowPlan[]): { grid: Grid; clashes: number } {
    const grid: Grid = new Uint8Array(BW * H);
    let clashes = 0;
    for (const p of plans) {
        const rows = new Set<number>();
        for (const [x, y] of p.pts) {
            if (rows.has(y)) continue;                                  // one pixel per row: the first
            rows.add(y);
            const i = y * BW + x + PAD;
            if (grid[i]) clashes++;
            grid[i] ^= 1;
        }
    }
    return { grid, clashes };
}

/** Exclusive fill, right to left in every row, carry reset at the start of the row, edge in on the right. */
export function modelFill(g: Grid): Grid {
    const out: Grid = new Uint8Array(g.length);
    for (let y = 0; y < H; y++) {
        let carry = 0;
        for (let x = BW - 1; x >= 0; x--) { carry ^= g[y * BW + x]; out[y * BW + x] = carry; }
    }
    return out;
}

export const modelMask = (plans: RowPlan[]): { mask: Grid; clashes: number } => {
    const { grid, clashes } = modelLines(plans);
    return { mask: modelFill(grid), clashes };
};

export const maskAt = (g: Grid) => (x: number, y: number): boolean => g[y * BW + x + PAD] === 1;

/** The mask the per-column truth asks for: row y is open where y < the ceiling rows of the column. */
export function truthMask(ceil: Uint8Array): Grid {
    const g: Grid = new Uint8Array(BW * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (y < ceil[x]) g[y * BW + x + PAD] = 1;
    return g;
}

/** Reads a mask buffer from chip RAM (rows of STRIDE bytes). */
export function readMask(chip: Uint8Array, plane: number): Grid {
    const g: Grid = new Uint8Array(BW * H);
    for (let y = 0; y < H; y++)
        for (let x = 0; x < BW; x++) g[y * BW + x] = (chip[plane + y * STRIDE + (x >> 3)] >> (7 - (x & 7))) & 1;
    return g;
}

export function diffCount(a: Grid, b: Grid): number {
    let n = 0;
    for (let y = 0; y < H; y++) for (let x = PAD; x < BW; x++) if (a[y * BW + x] !== b[y * BW + x]) n++;
    return n;
}
