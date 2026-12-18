/*
 * Test 12: the maze rolled around the view axis. Pure code: geometry, the mask's blits, the copper's
 * per-line shift, a software model and the truths it is checked against.
 *
 * A roll by angle a is split in two (R = shear . M):
 *   - M, done by the drawing: buffer x = x / cos a, buffer y = sin a * x + cos a * y. Walls stay vertical
 *     columns (so the line planes stay one row, repeated), the rays get an x zoom (u = cos a * X / FOCAL),
 *     and only the roof and floor edge points move: top = cos a (sin a X - K/z), bottom = cos a (sin a X + K/z).
 *   - the shear, done by the copper: screen x = buffer x - tan a * y, one whole pixel per line (BPLCON1 for
 *     the pixels, the modulo for whole words). Shear keeps y.
 * The buffer is 400 px wide: the shear needs up to +-40 px at the top and bottom lines, so +-24 degrees.
 * The floor is no longer the roof mirrored (the horizon is tilted in the buffer), so the mask is full
 * height and holds both outlines; one fill does both.
 */
import type { Blit } from '../../amigo/src/amigo';
import { REG } from '../../amigo/src/amigo';
import { FOCAL, K, castU, faceUnbroken, type Cam, type Stats, type Hit, type Span } from '../maze-live/maze';
import { planRows, type RowPlan, type Shift } from '../maze-live/mask90';

export const BW = 400;                          // buffer columns
export const BH = 180;                          // rows (= screen lines: the shear keeps y)
export const SHOW = 320;                        // screen columns
export const MARGIN = (BW - SHOW) / 2;          // 40: the most the shear moves a line
export const PAD = 16;                          // a padding word on the left: column -1 for the fill, and the hidden word
export const STRIDE = (BW + PAD) / 8;           // 52 bytes a row
export const WORDS = STRIDE / 2;                // 26
export const FETCH = (SHOW + 16) / 8;           // 42 bytes a line: 21 words, one more than shown (the shift)
export const CX = BW / 2, CY = BH / 2;
export const MAX_DEG = 24;                      // tan 24 * 89.5 = 39.8 px: the most the margin allows

export interface Roll { deg: number; c: number; s: number; t: number }
export const rollOf = (deg: number): Roll => {
    const a = Math.max(-MAX_DEG, Math.min(MAX_DEG, deg)) * Math.PI / 180;
    return { deg, c: Math.cos(a), s: Math.sin(a), t: Math.tan(a) };
};

/** Buffer column -> position across the view plane: the x zoom of M. */
export const uOfB = (xb: number, r: Roll): number => r.c * (xb + 0.5 - CX) / FOCAL;
/** The roof and floor edges (buffer rows, real) of a column with this 1/z. */
export const topOf = (xb: number, iz: number, r: Roll): number => CY + r.c * (r.s * (xb + 0.5 - CX) - K * iz);
export const botOf = (xb: number, iz: number, r: Roll): number => CY + r.c * (r.s * (xb + 0.5 - CX) + K * iz);

/** A span in buffer columns: test 10's span (ya, yb = the roof) plus the floor ends. */
export interface RSpan extends Span { fa: number; fb: number }

const izOf = (cam: Cam, h: Hit, u: number): number =>
    h.side === 0 ? (cam.fx + u * cam.rx) / (h.plane - cam.px) : (cam.fy + u * cam.ry) / (h.plane - cam.py);

/** Test 10's sparse rays + bisection, over the 400 buffer columns of the rolled view. */
export function buildSpansRoll(cam: Cam, spacing: number, st: Stats, r: Roll): RSpan[] {
    const xs: number[] = [];
    for (let x = 0; x < BW; x += spacing) xs.push(x);
    if (xs[xs.length - 1] !== BW - 1) xs.push(BW - 1);
    const ray = (x: number): Hit => castU(cam, uOfB(x, r), st);
    const hits = xs.map(ray);
    const starts: { x: number; hit: Hit }[] = [{ x: 0, hit: hits[0] }];
    const refine = (xa: number, ha: Hit, xb: number, hb: Hit): void => {
        if (ha.key === hb.key && faceUnbroken(ha, hb.cell, st)) return;
        if (xb - xa === 1) { starts.push({ x: xb, hit: hb }); return; }
        const xm = (xa + xb) >> 1, hm = ray(xm);
        refine(xa, ha, xm, hm);
        refine(xm, hm, xb, hb);
    };
    for (let i = 0; i + 1 < xs.length; i++) refine(xs[i], hits[i], xs[i + 1], hits[i + 1]);
    return starts.map((s, i) => {
        const x0 = s.x, x1 = (i + 1 < starts.length ? starts[i + 1].x : BW) - 1;
        const iz0 = izOf(cam, s.hit, uOfB(x0, r)), iz1 = izOf(cam, s.hit, uOfB(x1, r));
        return {
            x0, x1, key: s.hit.key, side: s.hit.side, plane: s.hit.plane, iz0, iz1,
            ya: topOf(x0, iz0, r), yb: topOf(x1, iz1, r), fa: botOf(x0, iz0, r), fb: botOf(x1, iz1, r),
        };
    });
}

// --- the copper's shear -----------------------------------------------------------------------------
/** The buffer column screen column 0 shows on line y. */
export const offOf = (y: number, r: Roll): number =>
    Math.max(0, Math.min(2 * MARGIN, MARGIN + Math.round(r.t * (y + 0.5 - CY))));
/** How a line shows buffer column `off` at screen column 0: fetch from row word `wp` (the pad is word 0),
 *  one word earlier than shown (DDFSTRT 0x30), delayed by `d` pixels (BPLCON1). */
export const fetchOf = (off: number): { wp: number; d: number } => {
    const wp = Math.ceil(off / 16);
    return { wp, d: 16 * wp - off };
};

// --- the mask's edges: roof and floor outlines in one plane ---------------------------------------
/** How the sloped lines are moved (as test 10: found by comparing with the per-column truth). */
export interface Shifts { roof: { rise: Shift; fall: Shift }; floor: { rise: Shift; fall: Shift } }
export const SHIFTS: Shifts = {
    roof: { rise: { sx: -1, sy: -1 }, fall: { sx: 0, sy: -1 } },
    floor: { rise: { sx: -1, sy: -1 }, fall: { sx: 0, sy: -1 } },   // the same as the roof's (checkroll.ts tune)
};

export interface REdges { plans: RowPlan[]; roof: number; floor: number }

/** The outline of one open region per column: the roof (rows above `edge`) or the floor (rows from
 *  `edge` down). Vertical lines at the steps between spans and at both sides, a sloped line per span. */
function outline(ends: [number, number][], spans: RSpan[], floor: boolean, sh: { rise: Shift; fall: Shift }, out: RowPlan[]): void {
    const none = floor ? BH : 0;                    // the edge of a column with no open rows
    const clamp = (y: number): number => Math.min(BH, Math.max(0, y));
    const add = (p: RowPlan | null): void => { if (p) out.push(p); };
    let prev = none;
    spans.forEach((s, i) => {
        const [c0, c1] = ends[i];
        const a = clamp(c0);
        if (a !== prev) add(planRows(s.x0 - 1, prev, s.x0 - 1, a, Math.min(a, prev), Math.max(a, prev)));
        if (c1 !== c0) {
            const k = c1 > c0 ? sh.rise : sh.fall;
            add(planRows(s.x0 + k.sx, c0 + k.sy, s.x1 + k.sx, c1 + k.sy, Math.max(0, Math.min(c0, c1)), Math.min(BH, Math.max(c0, c1))));
        }
        prev = clamp(c1);
    });
    if (prev !== none) add(planRows(BW - 1, prev, BW - 1, none, Math.min(prev, none), Math.max(prev, none)));
}

export function edgesRoll(spans: RSpan[], shifts = SHIFTS): REdges {
    const plans: RowPlan[] = [];
    outline(spans.map((s) => [Math.round(s.ya), Math.round(s.yb)]), spans, false, shifts.roof, plans);
    const roof = plans.length;
    outline(spans.map((s) => [Math.round(s.fa), Math.round(s.fb)]), spans, true, shifts.floor, plans);
    return { plans, roof, floor: plans.length - roof };
}

// --- as blits ----------------------------------------------------------------------------------------
const R = {
    CPTH: 0x048, CPTL: 0x04A, APTH: 0x050, APTL: 0x052, DPTH: 0x054, DPTL: 0x056,
    CMOD: 0x060, BMOD: 0x062, AMOD: 0x064, DMOD: 0x066, BDAT: 0x072, ADAT: 0x074,
} as const;

/** One line: XOR into the plane, one pixel per row (as test 10, at this stride). */
function lineBlit(p: RowPlan, plane: number): Blit {
    const bx = p.x1 + PAD;
    const aul = p.xMajor ? (p.left ? 1 : 0) : 0;
    const sul = p.xMajor ? 0 : (p.left ? 1 : 0);
    const sud = p.xMajor ? 1 : 0;
    const con1 = (sud << 4) | (sul << 3) | (aul << 2) | 0x03 | (p.err0 < 0 ? 0x40 : 0);
    const addr = plane + p.y1 * STRIDE + ((bx >> 4) << 1);
    return [
        [REG.BLTCON0, ((bx & 15) << 12) | 0x0B4A],
        [REG.BLTCON1, con1],
        [R.APTH, 0], [R.APTL, p.err0 & 0xFFFF],
        [R.BMOD, 4 * p.minor], [R.AMOD, (4 * (p.minor - p.major)) & 0xFFFF],
        [R.CPTH, addr >>> 16], [R.CPTL, addr & 0xFFFF],
        [R.DPTH, addr >>> 16], [R.DPTL, addr & 0xFFFF],
        [REG.BLTSIZE, (p.steps << 6) | 2],
    ];
}

/** Clear the whole buffer, the lines, then one descending exclusive fill over all rows. */
export function maskBlitsRoll(e: REdges, plane: number): Blit[] {
    const blits: Blit[] = [[
        [REG.BLTCON0, 0x0100], [REG.BLTCON1, 0],
        [R.DPTH, plane >>> 16], [R.DPTL, plane & 0xFFFF], [R.DMOD, 0],
        [REG.BLTSIZE, (BH << 6) | WORDS],
    ]];
    blits.push([                                            // (with no lines too, as the asm and test 10 do)
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.ADAT, 0x8000], [R.BDAT, 0xFFFF],
        [R.CMOD, STRIDE], [R.DMOD, STRIDE],
    ]);
    for (const p of e.plans) blits.push(lineBlit(p, plane));
    const last = plane + (BH - 1) * STRIDE + (WORDS - 1) * 2;
    blits.push([
        [REG.BLTCON0, 0x09F0], [REG.BLTCON1, 0x0012],
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.APTH, last >>> 16], [R.APTL, last & 0xFFFF],
        [R.DPTH, last >>> 16], [R.DPTL, last & 0xFFFF],
        [R.AMOD, 0], [R.DMOD, 0],
        [REG.BLTSIZE, (BH << 6) | WORDS],
    ]);
    return blits;
}

/** The mask without a clear: the lines go into a separate edge plane, which is kept clean by drawing last
 *  frame's lines again first (XOR: the same blit toggles the same pixels back); then one fill reads the
 *  edges (A) and writes every word of the mask (D). Blit lists run in order, so one edge plane serves all
 *  buffers. Setup, old lines, new lines, fill. */
export function maskBlitsRollErase(e: REdges, old: RowPlan[], edge: number, plane: number): Blit[] {
    const blits: Blit[] = [[
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.ADAT, 0x8000], [R.BDAT, 0xFFFF],
        [R.CMOD, STRIDE], [R.DMOD, STRIDE],
    ]];
    for (const p of old) blits.push(lineBlit(p, edge));
    for (const p of e.plans) blits.push(lineBlit(p, edge));
    const off = (BH - 1) * STRIDE + (WORDS - 1) * 2, a = edge + off, d = plane + off;
    blits.push([
        [REG.BLTCON0, 0x09F0], [REG.BLTCON1, 0x0012],
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [R.APTH, a >>> 16], [R.APTL, a & 0xFFFF],
        [R.DPTH, d >>> 16], [R.DPTL, d & 0xFFFF],
        [R.AMOD, 0], [R.DMOD, 0],
        [REG.BLTSIZE, (BH << 6) | WORDS],
    ]);
    return blits;
}

// --- software model and truths -------------------------------------------------------------------------
export const GW = BW + PAD;                     // grid width: column x is index x + PAD
export type Grid = Uint8Array;                  // GW x BH, 0 or 1

export function modelMaskRoll(e: REdges): { mask: Grid; clashes: number } {
    const g: Grid = new Uint8Array(GW * BH);
    let clashes = 0;
    for (const p of e.plans) {
        const seen = new Set<number>();
        for (const [x, y] of p.pts) {
            if (seen.has(y)) continue;
            seen.add(y);
            const i = y * GW + x + PAD;
            if (g[i]) clashes++;
            g[i] ^= 1;
        }
    }
    const out: Grid = new Uint8Array(g.length);
    for (let y = 0; y < BH; y++) {
        let carry = 0;
        for (let x = GW - 1; x >= 0; x--) { carry ^= g[y * GW + x]; out[y * GW + x] = carry; }
    }
    return { mask: out, clashes };
}

/** One ray per buffer column: the roof and floor rows each column should have. */
export function truthRoll(cam: Cam, r: Roll): { top: Int16Array; bot: Int16Array } {
    const st: Stats = { rays: 0, steps: 0, cells: 0 };
    const top = new Int16Array(BW), bot = new Int16Array(BW);
    for (let x = 0; x < BW; x++) {
        const u = uOfB(x, r), h = castU(cam, u, st), iz = izOf(cam, h, u);
        top[x] = Math.min(BH, Math.max(0, Math.round(topOf(x, iz, r))));
        bot[x] = Math.min(BH, Math.max(0, Math.round(botOf(x, iz, r))));
    }
    return { top, bot };
}

export function truthMaskRoll(t: { top: Int16Array; bot: Int16Array }): Grid {
    const g: Grid = new Uint8Array(GW * BH);
    for (let x = 0; x < BW; x++) {
        for (let y = 0; y < t.top[x]; y++) g[y * GW + x + PAD] = 1;
        for (let y = t.bot[x]; y < BH; y++) g[y * GW + x + PAD] = 1;
    }
    return g;
}

/** Pixels that differ, over the buffer columns (the pad column is the fill's, not the picture's).
 *  With `part`: only above the horizon (the roof) or from it down (the floor). */
export function diffRoll(a: Grid, b: Grid, part?: { r: Roll; floor: boolean }): number {
    let n = 0;
    for (let x = PAD; x < GW; x++) {
        const hz = part ? CY + part.r.c * part.r.s * (x - PAD + 0.5 - CX) : 0;
        for (let y = 0; y < BH; y++) {
            if (part && (y + 0.5 < hz) === part.floor) continue;
            if (a[y * GW + x] !== b[y * GW + x]) n++;
        }
    }
    return n;
}

export function readMaskRoll(chip: Uint8Array, plane: number): Grid {
    const g: Grid = new Uint8Array(GW * BH);
    for (let y = 0; y < BH; y++)
        for (let x = 0; x < GW; x++) g[y * GW + x] = (chip[plane + y * STRIDE + (x >> 3)] >> (7 - (x & 7))) & 1;
    return g;
}

/** The 3D truth on screen: every screen pixel turned back into the unrolled view and tested against one
 *  ray per quarter column there. True = open (roof or floor). */
export function screenTruth(cam: Cam, r: Roll): Uint8Array {
    const st: Stats = { rays: 0, steps: 0, cells: 0 };
    const SUB = 4, XU = Math.ceil(Math.hypot(SHOW / 2, CY)) + 2;          // unrolled columns needed: up to the corners
    const n = 2 * XU * SUB, hz = new Float64Array(n);                       // half height of the wall (px) per sample
    for (let i = 0; i < n; i++) {
        const xu = (i + 0.5) / SUB - XU, u = xu / FOCAL, h = castU(cam, u, st);
        hz[i] = K * izOf(cam, h, u);
    }
    const out = new Uint8Array(SHOW * BH);
    for (let y = 0; y < BH; y++) {
        const ys = y + 0.5 - CY;
        for (let x = 0; x < SHOW; x++) {
            const xs = x + 0.5 - SHOW / 2;
            const xu = r.c * xs + r.s * ys, yu = -r.s * xs + r.c * ys;
            const i = Math.max(0, Math.min(n - 1, Math.floor((xu + XU) * SUB)));
            out[y * SHOW + x] = Math.abs(yu) > hz[i] ? 1 : 0;
        }
    }
    return out;
}

/** The shear of every line (float roll: god mode). */
export const offsOf = (r: Roll): Int16Array => Int16Array.from({ length: BH }, (_, y) => offOf(y, r));

/** A buffer mask as the screen shows it through the copper's shear (offs: per line, offsOf or the asm's). */
export function onScreen(g: Grid, offs: ArrayLike<number>): Uint8Array {
    const out = new Uint8Array(SHOW * BH);
    for (let y = 0; y < BH; y++) {
        const o = offs[y];
        for (let x = 0; x < SHOW; x++) out[y * SHOW + x] = g[y * GW + x + o + PAD];
    }
    return out;
}
