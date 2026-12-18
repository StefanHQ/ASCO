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
import { W, HALF, K, FOCAL, AMBIENT, MAP_TEXT, MAP_W, MAP_H, drawDist, type Pose, type Span, type Run, type Stats } from './maze';
import { fogNorm, maxLevel, snap, type Shade } from './dither';
import { SHIFT, maskRows, maskBlits, type RowPlan, type Edges, type MaskCfg, type Parts } from './mask90';
import { cpuBlitList } from '../../amigo/src/amigo';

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
/*
 * Experiment (optimisation step 4, not used by the asm; castI's `far` flag, off): the draw distance. Past it
 * everything is black (walls, floor and ceiling fade out at the same z), so a ray could stop there and report
 * the one far plane. Neighbouring far rays agree, so there is no bisection, no span
 * and no edge line among walls nobody can see. Exact per axis: an x crossing is past the draw distance when
 * its distance along x reaches XT = ceil(FAR8 |dx| / 16384) (z = distX * 64 / |dx| cells), so a ray knows
 * up front how many x and y crossings it may take; the grid walk just counts them down.
 */
export const FAR_KEY = 0xFF;                            // side 1, plane 63, step +: no map is that wide
export const FAR8 = Math.round(drawDist() * 256);       // the draw distance, 8.8 cells
export const IZ_FAR = Math.round(IZ_ONE * 256 / FAR8);  // its 1/z, 4.12
const crossings = (dist0: number, ad: number): number => {
    const t = (FAR8 * ad + 16383) >> 14;               // the first distance (8.8) past the draw distance
    return t <= dist0 ? 0 : (t - dist0 + 255) >> 8;     // crossings nearer than that
};

export function castI(q: QPose, x: number, T: Tables, map: Uint8Array, st: Stats, far = false): IHit {
    st.rays++;
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a], u = T.u[x];
    const dx = c + ((u * -s) >> 14), dy = s + ((u * c) >> 14);
    let mx = q.px >> 8, my = q.py >> 8;
    const fx = q.px & 255, fy = q.py & 255;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    const distX = dx < 0 ? fx : 256 - fx, distY = dy < 0 ? fy : 256 - fy;
    let A = distX * ady;
    let B = distY * adx;
    const incA = ady << 8, incB = adx << 8;
    let kx = far ? crossings(distX, adx) : 1e9, ky = far ? crossings(distY, ady) : 1e9;
    let side: 0 | 1 = 0;
    for (;;) {
        if (A < B) {
            if (kx-- === 0) return { key: FAR_KEY, side: 1, plane: 63, step: 1, cell: 0 };
            A += incA; mx += sx; side = 0;
        } else {
            if (ky-- === 0) return { key: FAR_KEY, side: 1, plane: 63, step: 1, cell: 0 };
            B += incB; my += sy; side = 1;
        }
        st.steps++;
        if (map[cellIndex(mx, my)]) break;
    }
    const plane = side === 0 ? (sx > 0 ? mx : mx + 1) : (sy > 0 ? my : my + 1);
    const step = side === 0 ? sx : sy;
    return { key: ((side * 64 + plane) * 2) + (step > 0 ? 1 : 0), side, plane, step, cell: side === 0 ? my : mx };
}

/** Same rule as faceUnbroken in maze.ts, on the byte map. */
export function faceUnbrokenI(h: IHit, cell: number, map: Uint8Array, st: Stats): boolean {
    if (h.key === FAR_KEY) return true;                 // the far plane is everywhere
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
    if (side === 1 && plane === 63) return IZ_FAR;
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a], u = T.u[x];
    const d = side === 0 ? c + ((u * -s) >> 14) : s + ((u * c) >> 14);
    let n = Math.abs((plane << 8) - (side === 0 ? q.px : q.py));
    if (n < RECIP_MIN) n = RECIP_MIN; else if (n > RECIP_N - 1) n = RECIP_N - 1;
    return (Math.abs(d) * T.recip[n]) >>> 14;
}

/** A span as the asm writes it: 6 words. */
export interface SpanRec { x0: number; x1: number; side: 0 | 1; step: 1 | -1; plane: number; iz0: number; iz1: number }
export const SPAN_WORDS = 6;

/*
 * Experiment (optimisation step 3, not used by the asm): where two neighbouring rays hit different planes,
 * the boundary between them is a wall corner: the end of
 * the left plane's face, or the start of the right plane's face, whichever is in front. Each face is walked
 * along the map (faceUnbrokenI's rule: a wall cell with open space on the viewer's side) to its end, the two
 * end corners are projected (one divide each), and:
 *   same column      -> the corner both faces share
 *   left one further -> they overlap: one face hides the other; the nearer plane's corner wins
 *   a gap between    -> something else shows in between: bisect, as before
 * No rays are cast for it. The column a corner gives is the first whose centre is at or right of it.
 */
const NOCOL = null;

/** The first column whose centre is at or right of map point (vx, vy) (8.8), or null: behind the camera, or
 *  so far to the side that the 68000's divs would overflow. */
export function vertexColumn(q: QPose, vx: number, vy: number, T: Tables): number | null {
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a];
    const rx = vx - q.px, ry = vy - q.py;                   // 1/256 cells
    const z = (rx * c + ry * s) >> 14;                      // ahead
    const xr = (ry * c - rx * s) >> 14;                     // to the right, R = (-sin, cos)
    if (z <= 0) return NOCOL;
    const n = 2 * FOCAL * xr + (2 * W / 2 - 1) * z, d = 2 * z;
    if (Math.abs(Math.trunc(n / d)) > 32767) return NOCOL;
    return Math.ceil(n / d);                                // ceil(160 + FOCAL xr / z - 0.5)
}

/** The last cell of h's face from `cell`, going `dir` (+1, -1) while it stays whole (at most 16 cells). */
export function faceEndI(h: IHit, cell: number, dir: number, map: Uint8Array, st: Stats): number {
    const w = h.step > 0 ? h.plane : h.plane - 1, v = w - h.step;
    let c = cell;
    for (let k = 0; k < 16; k++) {
        const n = c + dir;
        st.cells++;
        const whole = h.side === 0 ? map[cellIndex(w, n)] && !map[cellIndex(v, n)] : map[cellIndex(n, w)] && !map[cellIndex(n, v)];
        if (!whole) break;
        c = n;
    }
    return c;
}

/** Along a face, the way its hit moves as the screen goes right: x planes +step in y, y planes -step in x. */
const rightDir = (h: IHit): number => (h.side === 0 ? h.step : -h.step);

/** The corner where the face ends, going `dir` from cell `end`, as a map point (8.8). */
const faceVertex = (h: IHit, end: number, dir: number): [number, number] => {
    const along = (dir > 0 ? end + 1 : end) << 8, at = h.plane << 8;
    return h.side === 0 ? [at, along] : [along, at];
};

/** The column where ha's plane (at xa) gives way to hb's (at xb), or null. */
export function cornerColumn(q: QPose, xa: number, ha: IHit, xb: number, hb: IHit, T: Tables, map: Uint8Array, st: Stats, sharedOnly = false): number | null {
    const da = rightDir(ha), db = -rightDir(hb);
    const [ax, ay] = faceVertex(ha, faceEndI(ha, ha.cell, da, map, st), da);
    const [bx, by] = faceVertex(hb, faceEndI(hb, hb.cell, db, map, st), db);
    if (sharedOnly && (ax !== bx || ay !== by)) return NOCOL;
    const ca = vertexColumn(q, ax, ay, T), cb = vertexColumn(q, bx, by, T);
    if (ca === null || cb === null) return NOCOL;
    let c = ca;
    if (ca > cb) {                                           // overlap: compare the planes where both are
        const m = Math.max(cb, xa + 1);
        if (m >= ca || m > xb) return NOCOL;
        c = invzI(q, m, ha.side, ha.plane, T) > invzI(q, m, hb.side, hb.plane, T) ? ca : cb;
    } else if (ca < cb) return NOCOL;                       // a gap
    return c > xa && c <= xb ? c : NOCOL;
}

/** Sparse rays, bisection between neighbours, span records: the same walk as buildSpans in maze.ts, and
 *  what the asm does. The corner rule is an experiment (optimisation step 3, fxtests/README.md), off by default:
 *  true = corners without rays, 'verified' = each corner checked by a ray either side, 'shared' = only corners
 *  both faces end at. fxtests/tools/checkcorners.ts compares them. */
export function buildSpansI(q: QPose, spacing: number, T: Tables, map: Uint8Array, st: Stats, corners: boolean | 'verified' | 'shared' = false, cst?: { corners: number }, far = false): SpanRec[] {
    const hit: (IHit | undefined)[] = new Array(W);
    const castAt = (x: number): IHit => (hit[x] = castI(q, x, T, map, st, far));
    const xs: number[] = [];
    for (let x = 0; x < W; x += spacing) xs.push(x);
    if (xs[xs.length - 1] !== W - 1) xs.push(W - 1);
    for (const x of xs) castAt(x);
    const starts: number[] = [0];
    const refine = (xa: number, xb: number): void => {
        const ha = hit[xa]!, hb = hit[xb]!;
        if (ha.key === hb.key && faceUnbrokenI(ha, hb.cell, map, st)) return;
        if (xb - xa === 1) { starts.push(xb); return; }
        if (corners && ha.key !== hb.key) {
            const c = cornerColumn(q, xa, ha, xb, hb, T, map, st, corners === 'shared');
            if (cst) cst.corners++;
            if (c !== null && corners === 'verified') {
                // check it with a ray each side, then refine as usual: right, that is nothing more to do
                if (c - 1 > xa) castAt(c - 1);
                if (c < xb) castAt(c);
                if (c - 1 > xa) refine(xa, c - 1);
                refine(c - 1, c);
                if (c < xb) refine(c, xb);
                return;
            }
            if (c !== null) {
                hit[c] = hb;                                // from c on: hb's plane, no ray needed
                starts.push(c);
                return;
            }
        }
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

// --- stage 2: shading and the line planes ----------------------------------------------------------
/*
 * A column's shade level is its wall's angle times the depth fog, snapped. The fog only depends on 1/z, so
 * for one wall angle the level is a step function of 1/z: level >= L exactly when 1/z >= TH[L]. JS builds
 * those thresholds once per shade setting (data, like the sine table), for 65 wall angles: the row is
 * |cos| (x planes) or |sin| (y planes) of the view angle in 64ths.
 *
 * 1/z is linear in x along a flat plane, and the level only goes one way along it, so a span needs no work
 * per column at all: the levels at its two ends, then for each level in between the column where 1/z
 * crosses that threshold - one mulu and one divu each. The rule is exact (rational), so the asm and this
 * twin agree to the column:
 *   level rising (1/z grows to the right): the first column with level >= L is x0 + ceil((TH - iz0) n / d)
 *   level falling:                         the last column with level >= L is x0 + floor((iz0 - TH) n / d)
 * with n = x1 - x0 and d = |iz1 - iz0|.
 */
export const TH_ROWS = 65;          // wall angles: |cos| or |sin| in 64ths
export const TH_ROW = 128;          // thresholds per row: levels 0 .. 127, unused ones 0xFFFF
export const PAT_STRIDE = 4;        // words per level in the pattern table (one per plane, padded)

/** The float level of 1/z (4.12) at one wall angle: the same formula as levelAt in maze.ts. */
function levelF(iz: number, a: number, sh: Shade): number {
    const z = iz > 0 ? IZ_ONE / iz : 1e9;
    return snap(maxLevel(sh) * a * fogNorm(z, K, HALF, drawDist()), sh);
}

/** TH[row * 128 + L] = the smallest 1/z (4.12) with level >= L; 0xFFFF where the level is never reached. */
export function makeThresholds(sh: Shade): Uint16Array {
    const th = new Uint16Array(TH_ROWS * TH_ROW).fill(0xFFFF);
    const m = maxLevel(sh);
    for (let r = 0; r < TH_ROWS; r++) {
        const a = AMBIENT + (1 - AMBIENT) * r / (TH_ROWS - 1);
        th[r * TH_ROW] = 0;
        for (let L = 1; L <= m; L++) {
            if (levelF(0xFFFF, a, sh) < L) break;           // never reached at this angle (nor any level above)
            let lo = 0, hi = 0xFFFF;                        // levelF(lo) < L <= levelF(hi)
            while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (levelF(mid, a, sh) >= L) hi = mid; else lo = mid; }
            th[r * TH_ROW + L] = hi;
        }
    }
    return th;
}

/** The threshold row of a wall plane: |cos| for an x plane (side 0), |sin| for a y plane, in 64ths. */
export function angleRow(q: QPose, side: 0 | 1, T: Tables): number {
    const v = side === 0 ? T.sin[q.a + ANG / 4] : T.sin[q.a];
    return (Math.abs(v) + 128) >> 8;
}

/** The level of 1/z on one row: the largest L with TH[L] <= iz (a 7-step binary search in the asm). */
export function levelOfIz(th: Uint16Array, row: number, iz: number): number {
    let L = 0;
    for (let step = 64; step >= 1; step >>= 1) if (th[row * TH_ROW + L + step] <= iz) L += step;
    return L;
}

export interface RunRec { x0: number; x1: number; level: number }

/** Spans to runs of one level, by the threshold crossings. */
export function shadeRunsI(q: QPose, spans: SpanRec[], T: Tables, th: Uint16Array): RunRec[] {
    const out: RunRec[] = [];
    for (const s of spans) {
        const row = angleRow(q, s.side, T), base = row * TH_ROW, n = s.x1 - s.x0;
        const L0 = levelOfIz(th, row, s.iz0);
        const L1 = n === 0 ? L0 : levelOfIz(th, row, s.iz1);
        if (L0 === L1) { out.push({ x0: s.x0, x1: s.x1, level: L0 }); continue; }
        let start = s.x0, cur = L0;
        if (L1 > L0) {
            const d = s.iz1 - s.iz0;
            for (let L = L0 + 1; L <= L1; L++) {
                const b = s.x0 + Math.floor(((th[base + L] - s.iz0) * n + d - 1) / d);
                if (b > start) { out.push({ x0: start, x1: b - 1, level: cur }); start = b; }
                cur = L;
            }
        } else {
            const d = s.iz0 - s.iz1;
            for (let L = L0; L > L1; L--) {
                const e = s.x0 + Math.floor(((s.iz0 - th[base + L]) * n) / d);
                if (e >= start) { out.push({ x0: start, x1: e, level: cur }); start = e + 1; }
                cur = L - 1;
            }
        }
        out.push({ x0: start, x1: s.x1, level: cur });
    }
    return out;
}

/** The pattern table as the asm reads it: PAT_STRIDE words a level, plane 1 first. */
export function patternData(patterns: number[][]): number[] {
    const w = new Array<number>(TH_ROW * PAT_STRIDE).fill(0);
    patterns.forEach((p, l) => p.forEach((v, i) => { w[l * PAT_STRIDE + i] = v & 0xFFFF; }));
    return w;
}

/** The line planes of a run list: `planes` rows of 40 bytes, plane 1 first. */
export function linePlanesI(runs: RunRec[], patterns: number[][], planes: number): Uint8Array {
    const out = new Uint8Array(planes * 40);
    for (const r of runs) {
        const w = patterns[r.level];
        for (let x = r.x0; x <= r.x1; x++) {
            const bit = 0x80 >> (x & 7), sh = 15 - (x & 15);
            for (let p = 0; p < planes; p++) if ((w[p] >>> sh) & 1) out[p * 40 + (x >> 3)] |= bit;
        }
    }
    return out;
}

export const packRuns = (runs: RunRec[]): number[] => [runs.length, ...runs.flatMap((r) => [r.x0, r.x1, r.level])];
export function unpackRuns(words: ArrayLike<number>): Run[] {
    const out: Run[] = [];
    for (let i = 0; i < words[0]; i++) out.push({ x0: words[1 + 3 * i], x1: words[2 + 3 * i], level: words[3 + 3 * i] });
    return out;
}

// --- stage 3: the mask's edge lines and the blit list -------------------------------------------------
/*
 * The same edges as edgePlans in mask90.ts, from the integer span list. The ceiling row of a span end is
 * round((HALF - K * iz / 4096) / scale): exactly the float value, since iz / 4096 is exact in binary.
 * The line itself is the blitter's Bresenham walk, top to bottom, keeping only the rows in [lo, hi). The
 * float version steps through the clipped part; here the walk's state at any step is closed form, so a
 * clipped line costs a divide or two instead of a loop:
 *   e0 = 4 minor - 2 major, and before step i the walk has taken k(i) = floor((e0 + 4 minor (i - 1)) / (4 major)) + 1
 *   minor steps, with error e0 + 4 minor i - 4 major k(i).
 */
export const ceilI = (iz: number, scale: 1 | 2): number =>
    Math.floor((HALF * IZ_ONE - K * iz + (IZ_ONE / 2) * scale) / (IZ_ONE * scale));

const fdiv = (a: number, b: number): number => Math.floor(a / b);
const cdiv = (a: number, b: number): number => Math.ceil(a / b);

/** planRows in closed form: the same plan (no pixel list), or null. */
export function planRowsI(ax: number, ay: number, bx: number, by: number, lo: number, hi: number): RowPlan | null {
    if (ay === by || lo >= hi) return null;
    let x1 = ax, y1 = ay, x2 = bx, y2 = by;
    if (y1 > y2) { [x1, y1, x2, y2] = [x2, y2, x1, y1]; }
    const dx = x2 - x1, dy = y2 - y1, adx = Math.abs(dx);
    const xMajor = adx >= dy, left = dx < 0, sx = left ? -1 : 1;
    const M = xMajor ? adx : dy, m = xMajor ? dy : adx;
    const e0 = 4 * m - 2 * M;
    const k = (i: number): number => fdiv(e0 + 4 * m * (i - 1), 4 * M) + 1;
    let i0 = 0, iL = M, k0 = 0;
    if (y1 < lo || y2 >= hi) {
        if (!xMajor) {
            i0 = Math.max(0, lo - y1);
            if (i0 > M || y1 + i0 >= hi) return null;
            iL = Math.min(M, hi - 1 - y1);
            k0 = k(i0);
        } else {
            const D = lo - y1;
            if (D > 0) i0 = Math.max(0, 1 + cdiv(4 * M * (D - 1) - e0, 4 * m));
            if (i0 > M) return null;
            k0 = k(i0);
            if (y1 + k0 >= hi) return null;
            const h1 = hi - 1 - y1;
            if (h1 < m) iL = Math.min(M, cdiv(4 * M * h1 - e0, 4 * m));
        }
    }
    const xs = xMajor ? x1 + sx * i0 : x1 + sx * k0;
    const ys = xMajor ? y1 + k0 : y1 + i0;
    return { x1: xs, y1: ys, xMajor, left, major: M, minor: m, err0: e0 + 4 * m * i0 - 4 * M * k0, pts: [], steps: iL - i0 + 1 };
}

/** edgePlans from the integer span list. */
export function edgePlansI(spans: SpanRec[], cfg: MaskCfg): Edges {
    const rows = maskRows(cfg);
    const clamp = (y: number): number => Math.min(rows, Math.max(0, y));
    const cs = spans.map((s) => [ceilI(s.iz0, cfg.scale), ceilI(s.iz1, cfg.scale)]);
    let lo = 0, hi = rows;
    if (cfg.band) {
        lo = rows; hi = 0;
        for (const [c0, c1] of cs) { const a = clamp(c0), b = clamp(c1); lo = Math.min(lo, a, b); hi = Math.max(hi, a, b); }
        if (hi <= lo) { lo = Math.min(lo, rows); hi = lo; }
    }
    const out: RowPlan[] = [];
    const add = (p: RowPlan | null): void => { if (p) out.push(p); };
    let prev = 0;
    spans.forEach((s, i) => {
        const [c0, c1] = cs[i];
        const a = clamp(c0);
        if (a !== prev) add(planRowsI(s.x0 - 1, prev, s.x0 - 1, a, Math.max(lo, Math.min(a, prev)), Math.min(hi, Math.max(a, prev))));
        if (c1 !== c0) {
            const sh = c1 > c0 ? SHIFT.rise : SHIFT.fall;
            add(planRowsI(s.x0 + sh.sx, c0 + sh.sy, s.x1 + sh.sx, c1 + sh.sy, Math.max(lo, Math.min(c0, c1)), Math.min(hi, Math.max(c0, c1))));
        }
        prev = clamp(c1);
    });
    if (prev !== 0) add(planRowsI(W - 1, prev, W - 1, 0, lo, Math.min(hi, prev)));
    return { plans: out, lo, hi };
}

/** The blit list words of one frame's mask, as the host reads them. */
export const maskListI = (spans: SpanRec[], plane: number, cfg: MaskCfg, parts: Parts): number[] =>
    cpuBlitList(maskBlits(edgePlansI(spans, cfg), plane, cfg, parts));
