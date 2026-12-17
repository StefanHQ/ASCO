/*
 * Mask for the maze (test 10): the open space above the walls, one bitplane.
 * Pure code: the edge lines for the blitter, the register writes, and a software model of what the
 * blitter draws (used to check the real result).
 *
 * Rule (checked against the real blitter in test 8): lines are drawn XOR, one pixel per row (the first
 * pixel of the row in travel order); the exclusive fill runs right to left and the edge pixel is in on
 * the right, out on the left. Column -1 (the left screen edge) is a real column here: the row has one
 * padding word on the left.
 *
 * Two optional savings, both only on the blitter, neither changing what the picture should be beyond
 * what is stated:
 *   scale 2  - the buffer holds half the rows and the copper shows each one twice (BPL2MOD alternating
 *              per line). Clear and fill halve. The ceiling edge gains 2-pixel vertical steps.
 *   band     - the mask is a height field, so above the highest ceiling every column is open and below
 *              the lowest every column is wall. Only the band between them needs clearing, edges and
 *              the fill; outside it a plain one-channel blit writes all-ones or all-zeros. Exact.
 */
import type { Blit } from '../../amigo/src/amigo';
import { REG } from '../../amigo/src/amigo';
import { W, HALF, type Span } from './maze';

export const PAD = 16;                          // pixels of padding on the left
export const STRIDE = 42;                       // bytes per row: 1 padding word + 20 words
export const WORDS = STRIDE / 2;
export const BW = W + PAD;                      // buffer width in pixels
export const BYTES = HALF * STRIDE;             // the buffer at scale 1; scale 2 uses half of it
export const ROWS_FULL = HALF;

export type Scale = 1 | 2;
export interface MaskCfg { scale: Scale; band: boolean }
export const maskRows = (c: MaskCfg): number => HALF / c.scale;         // 90 or 45

/** Which buffer row a screen line reads. The floor mirrors the ceiling about the horizon. */
export const maskRowOf = (y: number, c: MaskCfg): number =>
    Math.floor((y < HALF ? y : 2 * HALF - 1 - y) / c.scale);

const R = {
    CPTH: 0x048, CPTL: 0x04A, APTH: 0x050, APTL: 0x052, DPTH: 0x054, DPTL: 0x056,
    CMOD: 0x060, BMOD: 0x062, AMOD: 0x064, DMOD: 0x066, BDAT: 0x072, ADAT: 0x074,
} as const;

export type Pt = [x: number, y: number];

export interface RowPlan {
    x1: number; y1: number;         // first pixel drawn (a column of -1 .. 319, a buffer row)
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
    let startErr = 0, n = 0;
    const pts: Pt[] = [];
    for (let i = 0; i <= major; i++) {
        if (y >= rowHi) break;
        if (y >= rowLo) {
            if (n === 0) startErr = err;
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
export interface Shift { sx: number; sy: number }
/** The sloped lines are drawn moved by this much (found by comparing with the per-column truth). */
export const SHIFT: { rise: Shift; fall: Shift } = { rise: { sx: -1, sy: -1 }, fall: { sx: 0, sy: -1 } };

/** The edge lines of one frame plus the band of buffer rows they live in. Outside the band every column
 *  is the same, so those rows never need the line and fill work. */
export interface Edges { plans: RowPlan[]; lo: number; hi: number }

export function edgePlans(spans: Span[], cfg: MaskCfg, shift = SHIFT): Edges {
    const rows = maskRows(cfg);
    const clamp = (y: number): number => Math.min(rows, Math.max(0, y));
    const ceilOf = (y: number): number => Math.round(y / cfg.scale);

    let lo = 0, hi = rows;
    if (cfg.band) {
        lo = rows; hi = 0;
        for (const s of spans) {
            const a = clamp(ceilOf(s.ya)), b = clamp(ceilOf(s.yb));
            lo = Math.min(lo, a, b); hi = Math.max(hi, a, b);
        }
        if (hi <= lo) { lo = Math.min(lo, rows); hi = lo; }     // every column the same: no edges at all
    }

    const out: RowPlan[] = [];
    const add = (p: RowPlan | null): void => { if (p) out.push(p); };
    let prev = 0;                                       // the ceiling of the column to the left (virtual column -1: none)
    for (const s of spans) {
        const c0 = ceilOf(s.ya), c1 = ceilOf(s.yb);
        const a = clamp(c0);
        if (a !== prev) add(planRows(s.x0 - 1, prev, s.x0 - 1, a, Math.max(lo, Math.min(a, prev)), Math.min(hi, Math.max(a, prev))));
        if (c1 !== c0) {
            const sh = c1 > c0 ? shift.rise : shift.fall;
            add(planRows(s.x0 + sh.sx, c0 + sh.sy, s.x1 + sh.sx, c1 + sh.sy,
                Math.max(lo, Math.min(c0, c1)), Math.min(hi, Math.max(c0, c1))));
        }
        prev = clamp(c1);
    }
    if (prev !== 0) add(planRows(W - 1, prev, W - 1, 0, lo, Math.min(hi, prev)));
    return { plans: out, lo, hi };
}

// --- one frame as blits -----------------------------------------------------------------------
export type Parts = 'full' | 'clear' | 'lines';       // what to run: everything, only the clear, clear + lines

const areaBlit = (plane: number, row: number, count: number, minterm: number): Blit => [
    [REG.BLTCON0, 0x0100 | minterm], [REG.BLTCON1, 0],
    [R.DPTH, (plane + row * STRIDE) >>> 16], [R.DPTL, (plane + row * STRIDE) & 0xFFFF],
    [R.DMOD, 0],
    [REG.BLTSIZE, (count << 6) | WORDS],
];

/** Outside the band a one-channel blit, inside it clear, the lines, then a descending exclusive fill. */
export function maskBlits(e: Edges, plane: number, cfg: MaskCfg, parts: Parts = 'full'): Blit[] {
    const rows = maskRows(cfg);
    const blits: Blit[] = [];
    if (e.lo > 0) blits.push(areaBlit(plane, 0, e.lo, 0xFF));               // all open above the highest ceiling
    if (e.hi < rows) blits.push(areaBlit(plane, e.hi, rows - e.hi, 0x00));  // all wall below the lowest
    if (e.hi > e.lo) blits.push(areaBlit(plane, e.lo, e.hi - e.lo, 0x00));
    if (parts === 'clear' || e.hi <= e.lo) return blits;
    blits.push([
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.ADAT, 0x8000], [R.BDAT, 0xFFFF],
        [R.CMOD, STRIDE], [R.DMOD, STRIDE],
    ]);
    for (const p of e.plans) blits.push(lineBlit(p, plane));
    if (parts === 'lines') return blits;
    const last = plane + (e.hi - 1) * STRIDE + (WORDS - 1) * 2;
    blits.push([
        [REG.BLTCON0, 0x09F0], [REG.BLTCON1, 0x0012],
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.APTH, last >>> 16], [R.APTL, last & 0xFFFF],
        [R.DPTH, last >>> 16], [R.DPTL, last & 0xFFFF],
        [R.AMOD, 0], [R.DMOD, 0],
        [REG.BLTSIZE, ((e.hi - e.lo) << 6) | WORDS],
    ]);
    return blits;
}

// --- software model: what the blitter should have drawn ----------------------------------------
export type Grid = Uint8Array;                  // BW x rows pixels (0 or 1); screen column x is index x + PAD

/** The edge pixels (XOR) and how many pixels were toggled twice (they cancel). */
export function modelLines(e: Edges, cfg: MaskCfg): { grid: Grid; clashes: number } {
    const rows = maskRows(cfg);
    const grid: Grid = new Uint8Array(BW * rows);
    let clashes = 0;
    for (const p of e.plans) {
        const seen = new Set<number>();
        for (const [x, y] of p.pts) {
            if (seen.has(y)) continue;                                  // one pixel per row: the first
            seen.add(y);
            const i = y * BW + x + PAD;
            if (grid[i]) clashes++;
            grid[i] ^= 1;
        }
    }
    return { grid, clashes };
}

/** Exclusive fill inside the band, right to left, carry reset at the start of the row, edge in on the
 *  right. Above the band every column is open, below it every column is wall. */
export function modelFill(g: Grid, e: Edges, cfg: MaskCfg): Grid {
    const rows = maskRows(cfg);
    const out: Grid = new Uint8Array(g.length);
    for (let y = 0; y < rows; y++) {
        if (y < e.lo) { out.fill(1, y * BW, (y + 1) * BW); continue; }
        if (y >= e.hi) continue;
        let carry = 0;
        for (let x = BW - 1; x >= 0; x--) { carry ^= g[y * BW + x]; out[y * BW + x] = carry; }
    }
    return out;
}

export const modelMask = (e: Edges, cfg: MaskCfg): { mask: Grid; clashes: number } => {
    const { grid, clashes } = modelLines(e, cfg);
    return { mask: modelFill(grid, e, cfg), clashes };
};

/** Reads a mask pixel by SCREEN line, following the mirror and the row doubling. */
export const maskAt = (g: Grid, cfg: MaskCfg) => (x: number, screenY: number): boolean =>
    g[maskRowOf(screenY, cfg) * BW + x + PAD] === 1;

/** The mask the per-column truth asks for, in buffer rows. */
export function truthMask(ceil: Uint8Array, cfg: MaskCfg): Grid {
    const rows = maskRows(cfg);
    const g: Grid = new Uint8Array(BW * rows);
    for (let y = 0; y < rows; y++)
        for (let x = 0; x < W; x++) if (y < Math.round(ceil[x] / cfg.scale)) g[y * BW + x + PAD] = 1;
    return g;
}

/** Reads a mask buffer from chip RAM (rows of STRIDE bytes). */
export function readMask(chip: Uint8Array, plane: number, cfg: MaskCfg): Grid {
    const rows = maskRows(cfg);
    const g: Grid = new Uint8Array(BW * rows);
    for (let y = 0; y < rows; y++)
        for (let x = 0; x < BW; x++) g[y * BW + x] = (chip[plane + y * STRIDE + (x >> 3)] >> (7 - (x & 7))) & 1;
    return g;
}

export function diffCount(a: Grid, b: Grid): number {
    let n = 0;
    for (let y = 0; y * BW < a.length; y++) for (let x = PAD; x < BW; x++) if (a[y * BW + x] !== b[y * BW + x]) n++;
    return n;
}
