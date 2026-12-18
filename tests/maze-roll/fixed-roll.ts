/*
 * Integer twin of test 12's roll mode: what fxtests/asm/mazeray.s does with CTL RMODE = 1, exactly.
 * Built on test 10's twin (maze-live/fixed.ts): same pose, tables, grid walk and shading. What the roll adds:
 *   roll       0..1023 steps a turn like the yaw, -68..68 (23.9 degrees); cr, sr from the sine table (2.14)
 *   rays       400 columns, u from a 400-word table (U4); the x zoom is the camera's right vector scaled by
 *              cr once a frame: rx = (-sin cr) >> 14, ry = (cos cr) >> 14 (cr = 16384 gives test 10's rays)
 *   edges      roof = (90 << 20 + 2^19 + hs - hz) >> 20, floor = (... + hs + hz) >> 20 with
 *              hs = (cs X2) << 5 (cs = cr sr >> 14, X2 = 2x + 1 - 400) and hz = KC8 iz (KC8 = K cr >> 6)
 *   copper     the shear: per line off = 40 + (tq Y2 + 2^14) >> 15 (tq = (sr << 14) / cr, Y2 = 2y - 179),
 *              fetched from word ceil(off / 16) one word early and delayed 16 wp - off pixels
 */
import { faceUnbrokenI, cellIndex, planRowsI, ANG, ONE, RECIP_MIN, RECIP_N, type QPose, type Tables, type IHit, type SpanRec, type RunRec } from '../maze-live/fixed';
import { FOCAL, type Stats } from '../maze-live/maze';
import { cpuBlitList, Copper, REG } from '../../amigo/src/amigo';
import { BW, BH, STRIDE, FETCH, MARGIN, SHIFTS, maskBlitsRoll, maskBlitsRollErase, type REdges } from './roll';
import type { RowPlan } from '../maze-live/mask90';

export const ROLL_MAX = 68;                     // 23.9 degrees: tan * 89.5 stays inside the 40 px margin
export const KZ = 114;
export const LINE_STRIDE = 64;                  // line planes 64 bytes apart (test 10's layout), 52 used

/** The 400-column u table (2.14), written to chip RAM for the asm. */
export function makeU4(): Int16Array {
    const u = new Int16Array(BW);
    for (let x = 0; x < BW; x++) u[x] = Math.round((x + 0.5 - BW / 2) / FOCAL * ONE);
    return u;
}

export const clampRoll = (r: number): number => Math.max(-ROLL_MAX, Math.min(ROLL_MAX, Math.round(r)));
export const rollSteps = (deg: number): number => clampRoll(deg / 360 * ANG);

/** Everything the frame needs from the roll and the yaw, as the asm latches it. */
export interface RollK { cr: number; sr: number; rx: number; ry: number; kc8: number; cs: number; tq: number }
export function rollK(q: QPose, roll: number, T: Tables): RollK {
    const ra = clampRoll(roll) & (ANG - 1);
    const cr = T.sin[ra + ANG / 4], sr = T.sin[ra];
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a];
    return {
        cr, sr, rx: (-s * cr) >> 14, ry: (c * cr) >> 14, kc8: (KZ * cr) >>> 6, cs: (cr * sr) >> 14,
        tq: Math.trunc((sr * 16384) / cr),
    };
}

/** One integer ray through buffer column x (test 10's walk, the direction from U4 and the scaled right vector). */
function castR(q: QPose, x: number, T: Tables, U4: Int16Array, K: RollK, map: Uint8Array, st: Stats): IHit {
    st.rays++;
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a], u = U4[x];
    const dx = c + ((u * K.rx) >> 14), dy = s + ((u * K.ry) >> 14);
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

function invzR(q: QPose, x: number, side: 0 | 1, plane: number, T: Tables, U4: Int16Array, K: RollK): number {
    const c = T.sin[q.a + ANG / 4], s = T.sin[q.a], u = U4[x];
    const d = side === 0 ? c + ((u * K.rx) >> 14) : s + ((u * K.ry) >> 14);
    let n = Math.abs((plane << 8) - (side === 0 ? q.px : q.py));
    if (n < RECIP_MIN) n = RECIP_MIN; else if (n > RECIP_N - 1) n = RECIP_N - 1;
    return (Math.abs(d) * T.recip[n]) >>> 14;
}

/** Test 10's sparse rays and bisection over the 400 buffer columns. */
export function buildSpansRollI(q: QPose, K: RollK, spacing: number, T: Tables, U4: Int16Array, map: Uint8Array, st: Stats): SpanRec[] {
    const hit: (IHit | undefined)[] = new Array(BW);
    const castAt = (x: number): IHit => (hit[x] = castR(q, x, T, U4, K, map, st));
    const xs: number[] = [];
    for (let x = 0; x < BW; x += spacing) xs.push(x);
    if (xs[xs.length - 1] !== BW - 1) xs.push(BW - 1);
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
        const x1 = (i + 1 < starts.length ? starts[i + 1] : BW) - 1;
        const h = hit[x0]!;
        return {
            x0, x1, side: h.side, step: h.step, plane: h.plane,
            iz0: invzR(q, x0, h.side, h.plane, T, U4, K), iz1: invzR(q, x1, h.side, h.plane, T, U4, K),
        };
    });
}

/** The roof and floor rows (unclamped) of a column with this 1/z. */
export function edgeRowsI(x: number, iz: number, K: RollK): [number, number] {
    const hs = (K.cs * (2 * x + 1 - BW)) * 32;
    const hz = K.kc8 * iz;
    const base = (BH / 2) * 1048576 + 524288 + hs;
    return [Math.floor((base - hz) / 1048576), Math.floor((base + hz) / 1048576)];
}

/** roll.ts's outline, from integer rows and with the closed-form line plans. */
function outlineI(ends: [number, number][], spans: SpanRec[], floor: boolean, out: RowPlan[]): void {
    const none = floor ? BH : 0, sh = floor ? SHIFTS.floor : SHIFTS.roof;
    const clamp = (y: number): number => Math.min(BH, Math.max(0, y));
    const add = (p: RowPlan | null): void => { if (p) out.push(p); };
    let prev = none;
    spans.forEach((s, i) => {
        const [c0, c1] = ends[i];
        const a = clamp(c0);
        if (a !== prev) add(planRowsI(s.x0 - 1, prev, s.x0 - 1, a, Math.min(a, prev), Math.max(a, prev)));
        if (c1 !== c0) {
            const k = c1 > c0 ? sh.rise : sh.fall;
            add(planRowsI(s.x0 + k.sx, c0 + k.sy, s.x1 + k.sx, c1 + k.sy, Math.max(0, Math.min(c0, c1)), Math.min(BH, Math.max(c0, c1))));
        }
        prev = clamp(c1);
    });
    if (prev !== none) add(planRowsI(BW - 1, prev, BW - 1, none, Math.min(prev, none), Math.max(prev, none)));
}

export function edgesRollI(spans: SpanRec[], K: RollK): REdges {
    const rows = spans.map((s) => [edgeRowsI(s.x0, s.iz0, K), edgeRowsI(s.x1, s.iz1, K)]);
    const plans: RowPlan[] = [];
    outlineI(rows.map(([a, b]) => [a[0], b[0]]), spans, false, plans);
    const roof = plans.length;
    outlineI(rows.map(([a, b]) => [a[1], b[1]]), spans, true, plans);
    return { plans, roof, floor: plans.length - roof };
}

/** The pixels a closed-form plan walks (planRowsI leaves them out), for the software model. */
export function withPts(e: REdges): REdges {
    for (const p of e.plans) {
        const sx = p.left ? -1 : 1, M = p.major, m = p.minor;
        let x = p.x1, y = p.y1, err = p.err0;
        p.pts = [];
        for (let i = 0; i < p.steps; i++) {
            p.pts.push([x, y]);
            if (p.xMajor) { x += sx; if (err >= 0) { y++; err += 4 * (m - M); } else err += 4 * m; }
            else { y++; if (err >= 0) { x += sx; err += 4 * (m - M); } else err += 4 * m; }
        }
    }
    return e;
}

export const maskListRollI = (spans: SpanRec[], K: RollK, plane: number): number[] =>
    cpuBlitList(maskBlitsRoll(edgesRollI(spans, K), plane));

/** The asm's list (erase by redraw): setup, `old` lines again, this frame's lines, the fill. */
export const maskListRollEraseI = (spans: SpanRec[], K: RollK, plane: number, edge: number, old: RowPlan[]): number[] =>
    cpuBlitList(maskBlitsRollErase(edgesRollI(spans, K), old, edge, plane));
/** One line group as list words: count, then 11 register / value pairs. */
export const LINE_GROUP_WORDS = 23;

/** The two line planes: rows of 52 bytes (a zero pad word, then 25 words), LINE_STRIDE apart. */
export function linePlanesRollI(runs: RunRec[], patterns: number[][]): Uint8Array {
    const out = new Uint8Array(LINE_STRIDE + STRIDE);
    for (const r of runs) {
        const w = patterns[r.level];
        for (let x = r.x0; x <= r.x1; x++) {
            const px = x + 16, bit = 0x80 >> (px & 7), sh = 15 - (x & 15);
            for (let p = 0; p < 2; p++) if ((w[p] >>> sh) & 1) out[p * LINE_STRIDE + (px >> 3)] |= bit;
        }
    }
    return out;
}

/** The shear, per screen line: the buffer column screen column 0 shows. */
export const offI = (y: number, K: RollK): number => MARGIN + Math.floor((K.tq * (2 * y + 1 - BH) + 16384) / 32768);
const FIRST_LINE = 0x2C;

/** The copper list of one buffer: plane pointers for line 0, then only the lines where the shift or a
 *  modulo changes. Planes: 1 and 3 the line planes (LINE_STRIDE apart), 2 the mask. */
export function copperRollI(linep: number, maskp: number, K: RollK): number[] {
    const wp = new Int32Array(BH + 1), d = new Int32Array(BH);
    for (let y = 0; y < BH; y++) {
        const off = offI(y, K);
        wp[y] = (off + 15) >> 4;
        d[y] = 16 * wp[y] - off;
    }
    wp[BH] = wp[BH - 1];
    const m1 = (y: number): number => 2 * (wp[y + 1] - wp[y]) - FETCH;
    const m2 = (y: number): number => STRIDE - FETCH + 2 * (wp[y + 1] - wp[y]);
    const con1 = (v: number): number => v | (v << 4);
    const c = new Copper();
    c.move32(REG.BPL1PTH, linep + 2 * wp[0]).move32(REG.BPL1PTH + 4, maskp + 2 * wp[0]).move32(REG.BPL1PTH + 8, linep + LINE_STRIDE + 2 * wp[0]);
    c.move(REG.BPL1MOD, m1(0)).move(REG.BPL2MOD, m2(0)).move(REG.BPLCON1, con1(d[0]));
    for (let y = 1; y < BH; y++) {
        const cd = d[y] !== d[y - 1], c1 = m1(y) !== m1(y - 1), c2 = m2(y) !== m2(y - 1);
        if (!cd && !c1 && !c2) continue;
        c.wait(FIRST_LINE + y);
        if (cd) c.move(REG.BPLCON1, con1(d[y]));
        if (c1) c.move(REG.BPL1MOD, m1(y));
        if (c2) c.move(REG.BPL2MOD, m2(y));
    }
    return c.end().words;
}
