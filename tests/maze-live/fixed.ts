/*
 * Integer twin of the ray stage (test 10). The maths the 68000 does, in TS, exactly: every value here
 * is an integer of the width the asm keeps it in, every shift is the asm's shift. fxtests/asm/mazeray.s
 * must produce the same span list, word for word.
 *
 * The float version in maze.ts stays the reference ("exact"); this one is a variant of it whose cost is
 * measured against it (wrong columns, mask pixels) by fxtests/tools/check.ts.
 *
 * Number formats:
 *   position   8.8 cells, one word (the map is 16 x 16, so 1/256 of a cell)
 *   angle      0..1023 (ANG steps a turn)
 *   sin, cos   2.14 (16384 = 1.0), one table of ANG + ANG/4 words: cos(a) = SIN[a + 256]
 *   ray dir    2.14: d = f + u * r, u from a 320-word table, one muls per component
 *   1/z        4.12 (4096 = 1 / cell)
 *
 * The grid walk needs no reciprocal at all. Instead of comparing t_x = distX / |dx| against
 * t_y = distY / |dy|, it compares A = distX * |dy| against B = distY * |dx| - the same order, both sides
 * multiplied by |dx| * |dy| - and a step adds |dy| * 256 to A or |dx| * 256 to B, like Bresenham.
 * Two mulu per ray to start, then a compare and an add per grid step. The distance itself is never
 * needed during the walk: what the later stages need is 1/z at each span's two ends, which is
 * |d| / (plane - pos): one table lookup (RECIP, indexed by the 8.8 distance) and one mulu per end.
 */
import { W, HALF, K, FOCAL, MAP_TEXT, MAP_W, MAP_H, type Pose, type Span, type Stats } from './maze';

export const ANG = 1024;
export const ONE = 16384;                         // 2.14
export const IZ_ONE = 4096;                       // 4.12
export const RECIP_N = 4096;                      // distances 0 .. 16 cells in 8.8
export const RECIP_MIN = 64;                      // 0.25 cell: the camera never gets closer to a wall plane

export interface Tables { sin: Int16Array; u: Int16Array; recip: Uint16Array }

/** Built once; the page writes the same tables into chip RAM for the asm. */
export function makeTables(): Tables {
    const sin = new Int16Array(ANG + ANG / 4);
    for (let i = 0; i < sin.length; i++) sin[i] = Math.round(Math.sin(2 * Math.PI * i / ANG) * ONE);
    const u = new Int16Array(W);
    for (let x = 0; x < W; x++) u[x] = Math.round((x + 0.5 - W / 2) / FOCAL * ONE);
    const recip = new Uint16Array(RECIP_N);
    for (let n = 0; n < RECIP_N; n++) recip[n] = n === 0 ? 0x7FFF : Math.min(0x7FFF, Math.round((1 << 20) / n));
    return { sin, u, recip };
}

/** The map as the asm sees it: the 16 x 16 cells inside a one-cell frame of wall, so a ray that leaves the
 *  map stops on the frame - the same rule as solid() in maze.ts, which treats outside as wall. Rows of
 *  32 bytes (a shift to address), 18 rows: cell (x, y) is byte (y + 1) * 32 + x + 1. Non-zero = wall. */
export const MAP_STRIDE = 32;
export const MAP_ROWS = 18;
export const cellIndex = (x: number, y: number): number => ((y + 1) << 5) + x + 1;
export function mapBytes(): Uint8Array {
    if (MAP_W !== 16 || MAP_H !== 16) throw new Error('the asm ray stage needs a 16 x 16 map');
    const m = new Uint8Array(MAP_STRIDE * MAP_ROWS).fill(1);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) m[cellIndex(x, y)] = MAP_TEXT[y][x] === '#' ? 1 : 0;
    return m;
}

/** The pose the asm gets: what the joystick would give it. */
export interface QPose { px: number; py: number; a: number }
export function quantise(p: Pose): QPose {
    const a = ((Math.round(p.yaw / (2 * Math.PI) * ANG) % ANG) + ANG) % ANG;
    return { px: Math.round(p.x * 256), py: Math.round(p.y * 256), a };
}
/** The float pose a quantised one stands for, so the float reference can be run on the same input. */
export const poseOf = (q: QPose): Pose => ({ x: q.px / 256, y: q.py / 256, yaw: q.a / ANG * 2 * Math.PI });

export interface IHit { key: number; side: 0 | 1; plane: number; step: 1 | -1; cell: number }

/** One integer ray through column x. */
export function castI(q: QPose, x: number, T: Tables, map: Uint8Array, st: Stats): IHit {
    st.rays++;
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a], u = T.u[x];
    const dx = c + ((u * -s) >> 14), dy = s + ((u * c) >> 14);
    let mx = q.px >> 8, my = q.py >> 8;
    const fx = q.px & 255, fy = q.py & 255;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    let A = (dx < 0 ? fx : 256 - fx) * ady;
    let B = (dy < 0 ? fy : 256 - fy) * adx;
    const incA = ady << 8, incB = adx << 8;
    let side: 0 | 1 = 0;
    for (;;) {
        st.steps++;
        if (A < B) { A += incA; mx += sx; side = 0; } else { B += incB; my += sy; side = 1; }
        if (map[cellIndex(mx, my)]) break;
    }
    const plane = side === 0 ? (sx > 0 ? mx : mx + 1) : (sy > 0 ? my : my + 1);
    const step = side === 0 ? sx : sy;
    return { key: ((side * 64 + plane) * 2) + (step > 0 ? 1 : 0), side, plane, step, cell: side === 0 ? my : mx };
}

/** Same rule as faceUnbroken in maze.ts, on the byte map. */
export function faceUnbrokenI(h: IHit, cell: number, map: Uint8Array, st: Stats): boolean {
    const lo = Math.min(h.cell, cell) + 1, hi = Math.max(h.cell, cell);
    const w = h.step > 0 ? h.plane : h.plane - 1, v = w - h.step;
    for (let c = lo; c < hi; c++) {
        st.cells++;
        if (h.side === 0 ? (!map[cellIndex(w, c)] || map[cellIndex(v, c)]) : (!map[cellIndex(c, w)] || map[cellIndex(c, v)])) return false;
    }
    return true;
}

/** 1/z of a plane at column x, 4.12. */
export function invzI(q: QPose, x: number, side: 0 | 1, plane: number, T: Tables): number {
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a], u = T.u[x];
    const d = side === 0 ? c + ((u * -s) >> 14) : s + ((u * c) >> 14);
    let n = Math.abs((plane << 8) - (side === 0 ? q.px : q.py));
    if (n < RECIP_MIN) n = RECIP_MIN; else if (n > RECIP_N - 1) n = RECIP_N - 1;
    return (Math.abs(d) * T.recip[n]) >>> 14;
}

/** A span as the asm writes it: 6 words. */
export interface SpanRec { x0: number; x1: number; side: 0 | 1; step: 1 | -1; plane: number; iz0: number; iz1: number }
export const SPAN_WORDS = 6;

/** Sparse rays, bisection, span records - the same walk as buildSpans in maze.ts. */
export function buildSpansI(q: QPose, spacing: number, T: Tables, map: Uint8Array, st: Stats): SpanRec[] {
    const hit: (IHit | undefined)[] = new Array(W);
    const castAt = (x: number): IHit => (hit[x] = castI(q, x, T, map, st));
    const xs: number[] = [];
    for (let x = 0; x < W; x += spacing) xs.push(x);
    if (xs[xs.length - 1] !== W - 1) xs.push(W - 1);
    for (const x of xs) castAt(x);
    const starts: number[] = [0];
    const refine = (xa: number, xb: number): void => {
        const ha = hit[xa]!, hb = hit[xb]!;
        if (ha.key === hb.key && faceUnbrokenI(ha, hb.cell, map, st)) return;
        if (xb - xa === 1) { starts.push(xb); return; }
        const xm = (xa + xb) >> 1;
        castAt(xm);
        refine(xa, xm);
        refine(xm, xb);
    };
    for (let i = 0; i + 1 < xs.length; i++) refine(xs[i], xs[i + 1]);
    return starts.map((x0, i) => {
        const x1 = (i + 1 < starts.length ? starts[i + 1] : W) - 1;
        const h = hit[x0]!;
        return {
            x0, x1, side: h.side, step: h.step, plane: h.plane,
            iz0: invzI(q, x0, h.side, h.plane, T), iz1: invzI(q, x1, h.side, h.plane, T),
        };
    });
}

/** The span list as words, in the asm's memory layout (count first). */
export function packSpans(recs: SpanRec[]): number[] {
    const w = [recs.length];
    for (const r of recs) w.push(r.x0, r.x1, (r.side << 8) | (r.step > 0 ? 1 : 0), r.plane, r.iz0, r.iz1);
    return w;
}

/** Reads a span list back from words (count first). */
export function unpackSpans(words: ArrayLike<number>): SpanRec[] {
    const n = words[0], out: SpanRec[] = [];
    for (let i = 0; i < n; i++) {
        const o = 1 + i * SPAN_WORDS;
        out.push({
            x0: words[o], x1: words[o + 1], side: ((words[o + 2] >> 8) & 1) as 0 | 1,
            step: (words[o + 2] & 1) ? 1 : -1, plane: words[o + 3], iz0: words[o + 4], iz1: words[o + 5],
        });
    }
    return out;
}

/** The float view everything after the ray stage works from. */
export function toSpans(recs: SpanRec[]): Span[] {
    return recs.map((r) => {
        const iz0 = r.iz0 / IZ_ONE, iz1 = r.iz1 / IZ_ONE;
        return {
            x0: r.x0, x1: r.x1, key: ((r.side * 64 + r.plane) * 2) + (r.step > 0 ? 1 : 0), side: r.side, plane: r.plane,
            ya: HALF - K * iz0, yb: HALF - K * iz1, iz0, iz1,
        };
    });
}
