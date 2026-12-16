/*
 * Mask fill (test 8): a filled one-colour shape from a per-frame line list.
 * Pure code, no emulator: shapes, the blitter line setup, and a software
 * model of what the blitter should draw (used to check the real result).
 *
 * A frame = clear the region, draw the shape's edges with the blitter in
 * line mode (XOR, one pixel per row), then blitter-fill the region.
 */
import type { Blit } from '../../amigo/src/amigo';
import { REG } from '../../amigo/src/amigo';

export const STRIDE = 40;                       // bytes per bitplane row (lores)
export const RX0 = 0, RW = 320;                 // fill region in pixels: x start, width (multiples of 16): a 16:9 Amiga frame
export const RY0 = 38, RH = 180;                // fill region in rows (centred in the 256-line plane)
export const RWORDS = RW / 16;

// Blitter registers that Amigo.REG does not list yet
const R = {
    CPTH: 0x048, CPTL: 0x04A, APTH: 0x050, APTL: 0x052, DPTH: 0x054, DPTL: 0x056,
    CMOD: 0x060, BMOD: 0x062, AMOD: 0x064, DMOD: 0x066, BDAT: 0x072, ADAT: 0x074,
} as const;

export type Line = [x1: number, y1: number, x2: number, y2: number];
export type Pt = [x: number, y: number];

// --- shapes ----------------------------------------------------------------
export type ShapeKind = 'blob' | 'star' | 'two';

function blobPoints(n: number, t: number, cx: number, cy: number, r: number, wobble: number): Pt[] {
    const pts: Pt[] = [];
    for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        const rr = r + wobble * (0.65 * Math.sin(3 * a + t) + 0.35 * Math.sin(5 * a - 2 * t));
        pts.push([Math.round(cx + rr * Math.cos(a)), Math.round(cy + rr * Math.sin(a))]);
    }
    return pts;
}
function polygon(pts: Pt[], step = 1): Line[] {
    const out: Line[] = [];
    for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + step) % pts.length];
        out.push([a[0], a[1], b[0], b[1]]);
    }
    return out;
}

/** The line list of one frame. blob: n edges, no overlap. star: n edges that cross each other
 *  (n odd, every third vertex joined). two: two blobs that overlap, n edges in total. */
export function shapeLines(kind: ShapeKind, n: number, t: number): Line[] {
    if (kind === 'blob') return polygon(blobPoints(n, t, 160, 128, 60, 24));
    if (kind === 'star') {
        const m = n | 1;                                        // odd
        return polygon(blobPoints(m, 0, 160, 128, 86, 0), Math.max(2, (m - 1) >> 1));
    }
    const h = Math.max(3, n >> 1);
    return [...polygon(blobPoints(h, t, 130, 128, 50, 14)), ...polygon(blobPoints(n - h, -t, 190, 128, 50, 14))];
}

// --- one line for the blitter -------------------------------------------------
export interface LinePlan {
    x1: number; y1: number;         // start (top end of the line)
    xMajor: boolean; left: boolean; // X is the long axis; the line goes left
    major: number; minor: number;
    err0: number;                   // 4 * minor - 2 * major: the blitter's start error
    pts: Pt[];                      // every pixel on the way, in travel order
    steps: number;                  // pixels the blitter is asked for: the rows y1 .. y2 - 1
}

/** Plans a line top to bottom. Horizontal lines give null (they add nothing to a fill). The last row
 *  is left out, so a vertex that two edges share is drawn once (a peak twice, which cancels). */
export function planLine(ax: number, ay: number, bx: number, by: number): LinePlan | null {
    let x1 = ax, y1 = ay, x2 = bx, y2 = by;
    if (y1 === y2) return null;
    if (y1 > y2) { [x1, y1, x2, y2] = [x2, y2, x1, y1]; }
    const dx = x2 - x1, dy = y2 - y1, adx = Math.abs(dx);
    const xMajor = adx >= dy;
    const major = xMajor ? adx : dy, minor = xMajor ? dy : adx;
    const left = dx < 0;
    const err0 = 4 * minor - 2 * major;
    const pts: Pt[] = [];
    let x = x1, y = y1, err = err0;
    for (let i = 0; i <= major; i++) {
        pts.push([x, y]);
        const stepX = left ? -1 : 1;
        if (xMajor) {
            x += stepX;
            if (err >= 0) { y++; err += 4 * (minor - major); } else err += 4 * minor;
        } else {
            y++;
            if (err >= 0) { x += stepX; err += 4 * (minor - major); } else err += 4 * minor;
        }
    }
    let steps = pts.length;
    for (let i = 0; i < pts.length; i++) if (pts[i][1] >= y2) { steps = i; break; }
    return { x1, y1, xMajor, left, major, minor, err0, pts, steps };
}

/** The register writes for one line (11): XOR into the plane, one pixel per row. */
export function lineBlit(p: LinePlan, plane: number): Blit {
    const aul = p.xMajor ? (p.left ? 1 : 0) : 0;
    const sul = p.xMajor ? 0 : (p.left ? 1 : 0);
    const sud = p.xMajor ? 1 : 0;
    const con1 = (sud << 4) | (sul << 3) | (aul << 2) | 0x03 | (p.err0 < 0 ? 0x40 : 0);   // SING + LINE
    const addr = plane + p.y1 * STRIDE + ((p.x1 >> 4) << 1);
    return [
        [REG.BLTCON0, ((p.x1 & 15) << 12) | 0x0B4A],        // A, C, D on; D = A xor C
        [REG.BLTCON1, con1],
        [R.APTH, 0], [R.APTL, p.err0 & 0xFFFF],
        [R.BMOD, 4 * p.minor], [R.AMOD, (4 * (p.minor - p.major)) & 0xFFFF],
        [R.CPTH, addr >>> 16], [R.CPTL, addr & 0xFFFF],
        [R.DPTH, addr >>> 16], [R.DPTL, addr & 0xFFFF],
        [REG.BLTSIZE, (p.steps << 6) | 2],
    ];
}

// --- one frame as blits --------------------------------------------------------
export interface Parts { lines: boolean; fill: boolean; }

export function frameBlits(lines: Line[], plane: number, parts: Parts): { blits: Blit[]; drawn: number } {
    const blits: Blit[] = [];
    const first = plane + RY0 * STRIDE + (RX0 >> 3);
    // clear the region
    blits.push([
        [REG.BLTCON0, 0x0100], [REG.BLTCON1, 0],
        [R.DPTH, first >>> 16], [R.DPTL, first & 0xFFFF],
        [R.DMOD, STRIDE - RWORDS * 2],
        [REG.BLTSIZE, (RH << 6) | RWORDS],
    ]);
    let drawn = 0;
    if (parts.lines) {
        // line-mode constants, once for all lines
        blits.push([
            [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
            [R.ADAT, 0x8000], [R.BDAT, 0xFFFF],
            [R.CMOD, STRIDE], [R.DMOD, STRIDE],
        ]);
        for (const l of lines) {
            const p = planLine(l[0], l[1], l[2], l[3]);
            if (!p) continue;
            blits.push(lineBlit(p, plane));
            drawn++;
        }
    }
    if (parts.fill) {
        // descending exclusive fill: pointers at the last word of the region
        const last = plane + (RY0 + RH - 1) * STRIDE + ((RX0 >> 3) + RWORDS * 2 - 2);
        blits.push([
            [REG.BLTCON0, 0x09F0], [REG.BLTCON1, 0x0012],
            [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
            [R.APTH, last >>> 16], [R.APTL, last & 0xFFFF],
            [R.DPTH, last >>> 16], [R.DPTL, last & 0xFFFF],
            [R.AMOD, STRIDE - RWORDS * 2], [R.DMOD, STRIDE - RWORDS * 2],
            [REG.BLTSIZE, (RH << 6) | RWORDS],
        ]);
    }
    return { blits, drawn };
}

// --- software model: what the blitter should have drawn ------------------------
export type Grid = Uint8Array;                  // RW x RH pixels, 0 or 1
export type Sing = 'first' | 'last';            // which pixel of a row the one-pixel-per-row mode keeps
export type FillVar = 'edge-right-in' | 'edge-left-in';

export function modelLines(lines: Line[], sing: Sing): Grid {
    const g: Grid = new Uint8Array(RW * RH);
    for (const l of lines) {
        const p = planLine(l[0], l[1], l[2], l[3]);
        if (!p) continue;
        const rows = new Map<number, number>();
        for (let i = 0; i < p.steps; i++) {
            const [x, y] = p.pts[i];
            if (sing === 'first') { if (!rows.has(y)) rows.set(y, x); } else rows.set(y, x);
        }
        for (const [y, x] of rows) {
            const gx = x - RX0, gy = y - RY0;
            if (gx >= 0 && gx < RW && gy >= 0 && gy < RH) g[gy * RW + gx] ^= 1;
        }
    }
    return g;
}

/** Exclusive fill, right to left in every row, carry reset at the start of the row. */
export function modelFill(g: Grid, v: FillVar): Grid {
    const out: Grid = new Uint8Array(g.length);
    for (let y = 0; y < RH; y++) {
        let carry = 0;
        for (let x = RW - 1; x >= 0; x--) {
            const a = g[y * RW + x];
            if (v === 'edge-right-in') { carry ^= a; out[y * RW + x] = carry; }
            else { out[y * RW + x] = carry; carry ^= a; }
        }
    }
    return out;
}

export function readGrid(chip: Uint8Array, plane: number): Grid {
    const g: Grid = new Uint8Array(RW * RH);
    for (let y = 0; y < RH; y++) {
        for (let x = 0; x < RW; x++) {
            const px = RX0 + x;
            g[y * RW + x] = (chip[plane + (RY0 + y) * STRIDE + (px >> 3)] >> (7 - (px & 7))) & 1;
        }
    }
    return g;
}

export interface Diff { count: number; x: number; y: number; }
export function diffGrid(a: Grid, b: Grid): Diff {
    let count = 0, fx = -1, fy = -1;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) { if (count === 0) { fx = i % RW; fy = (i / RW) | 0; } count++; }
    }
    return { count, x: fx + RX0, y: fy + RY0 };
}
