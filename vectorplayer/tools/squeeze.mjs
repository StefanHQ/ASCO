// Disc-footprint estimates for mask streams: which automatic tricks shrink the data, and what they cost in detail.
// What: takes mask-lines JSON files (mask2lines output, with "ref" = the full outline) and prints, per idea, the
//       packed size (VPK2 step coding: 1 byte for -8..7, 2 for -32..31, else 3) and the wrong pixels against the full
//       outline, frame by frame as shown on screen. Sizes and pictures only: nothing here runs on the Amiga.
// Why:  build only what pays off (disc track). CPU cost needs the asm player; these numbers do not say it.
// How:  node squeeze.mjs tol1.json tol2.json tol4.json [--only rows|curves|patches|frames]
//   rows:    x grid gx, y grid gy, shown with rows yf pixels high (1x2, 1x4 look); a file traced with mask2lines
//            --rows N is tried at y grid N, shown 1 x N (put a full-height file first: its ref is the yardstick)
//   curves:  quadratic curves fitted to the full outline (one control point per curve) instead of straight edges
//   patches: a coarse outline + 16x16 or 8x8 tiles from a codebook where it is most wrong
//   frames:  every other frame stored (12.5 fps), the frame between shown as: the last one again, or its even rows
//            from the last stored frame and odd rows from the next (interlace blend)
import { readFileSync } from 'node:fs';

const RY0 = 38, ROWS = 180, W = 320;
const args = process.argv.slice(2), files = args.filter((a) => a.endsWith('.json'));
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

function rings(lines) {
    const out = []; let v = [];
    for (const l of lines) {
        if (v.length === 0) v.push([l[0], l[1]]);
        if (l[2] === v[0][0] && l[3] === v[0][1]) { if (v.length >= 2) out.push(v); v = []; } else v.push([l[2], l[3]]);
    }
    return out;
}
/** even-odd raster at pixel centres; yf > 1: one sample row per yf rows (its centre), repeated (the 1 x yf look) */
function raster(polys, yf = 1) {
    const g = new Uint8Array(W * ROWS);
    for (let r0 = 0; r0 < ROWS; r0 += yf) {
        const yc = RY0 + r0 + yf / 2, xs = [];
        for (const r of polys) for (let i = 0; i < r.length; i++) {
            const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length];
            if (y1 === y2) continue;
            if ((yc >= y1 && yc < y2) || (yc >= y2 && yc < y1)) xs.push(x1 + (yc - y1) * (x2 - x1) / (y2 - y1));
        }
        xs.sort((a, b) => a - b);
        const row = new Uint8Array(W);
        for (let i = 0; i + 1 < xs.length; i += 2) {
            const a = Math.max(0, Math.ceil(xs[i] - 0.5)), b = Math.min(W - 1, Math.ceil(xs[i + 1] - 0.5) - 1);
            for (let x = a; x <= b; x++) row[x] ^= 1;
        }
        for (let k = 0; k < yf && r0 + k < ROWS; k++) g.set(row, (r0 + k) * W);
    }
    return g;
}
const diffOf = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] ^ b[i]; return d; };
const areaOf = (a) => { let n = 0; for (let i = 0; i < a.length; i++) n += a[i]; return n; };

// --- VPK2 step coding, grid units -----------------------------------------------------------------------
const stepBytes = (dx, dy) => (dx >= -7 && dx <= 7 && dy >= -8 && dy <= 7) ? 1 : (dx >= -32 && dx <= 31 && dy >= -32 && dy <= 31) ? 2 : 3;
function quant(rs, gx, gy) {
    const out = [];
    for (const r of rs) {
        const q = [];
        for (const [x, y] of r) {
            const p = [Math.round(x / gx), Math.round((y - RY0) / gy)];
            if (!q.length || q[q.length - 1][0] !== p[0] || q[q.length - 1][1] !== p[1]) q.push(p);
        }
        while (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
        if (q.length >= 3) out.push(q);
    }
    return out;
}
const toPlane = (rs, gx, gy) => rs.map((r) => r.map(([x, y]) => [x * gx, y * gy + RY0]));
function frameBytes(qr) {
    let b = 3;                                                  // length word + ring count
    for (const r of qr) {
        b += (r.length < 128 ? 1 : 2) + 3;
        for (let i = 1; i < r.length; i++) b += stepBytes(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]);
    }
    return b;
}

// --- curves: quadratic pieces fitted to the full outline ------------------------------------------------
function fitQuad(pts) {                                          // endpoints fixed; control point by least squares
    const n = pts.length - 1, p0 = pts[0], p2 = pts[n];
    const len = [0]; for (let i = 1; i <= n; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = len[n] || 1;
    let sx = 0, sy = 0, s = 0;
    for (let i = 1; i < n; i++) {
        const t = len[i] / L, b0 = (1 - t) ** 2, b1 = 2 * t * (1 - t), b2 = t * t;
        sx += b1 * (pts[i][0] - b0 * p0[0] - b2 * p2[0]); sy += b1 * (pts[i][1] - b0 * p0[1] - b2 * p2[1]); s += b1 * b1;
    }
    const c = s ? [sx / s, sy / s] : [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
    return { c, ts: len.map((v) => v / L) };
}
const quadAt = (p0, c, p2, t) => [(1 - t) ** 2 * p0[0] + 2 * t * (1 - t) * c[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * t * (1 - t) * c[1] + t * t * p2[1]];
function curveRing(r, tol) {                                     // greedy: each piece as long as it stays within tol
    const out = [];                                              // pieces: { p: start, c: control or null }
    let i = 0;
    const n = r.length, at = (k) => r[k % n];
    while (i < n) {
        let best = 1;
        for (let j = 2; j <= Math.min(n, 400) && i + j <= n; j++) {
            const pts = []; for (let k = i; k <= i + j; k++) pts.push(at(k));
            const { c, ts } = fitQuad(pts);
            let ok = true;
            for (let k = 1; k < pts.length - 1 && ok; k++) {
                const q = quadAt(pts[0], c, pts[pts.length - 1], ts[k]);
                if (Math.hypot(q[0] - pts[k][0], q[1] - pts[k][1]) > tol) ok = false;
            }
            if (!ok) break;
            best = j;
        }
        const pts = []; for (let k = i; k <= i + best; k++) pts.push(at(k));
        const { c } = best > 1 ? fitQuad(pts) : { c: null };
        out.push({ p: at(i), c });
        i += best;
    }
    return out;
}
function curveBytesAndPolys(rs, tol, g) {
    let bytes = 3; const polys = [];
    for (const r of rs) {
        const pieces = curveRing(r, tol);
        const q = pieces.map((pc) => ({ p: [Math.round(pc.p[0] / g), Math.round((pc.p[1] - RY0) / g)], c: pc.c && [Math.round(pc.c[0] / g), Math.round((pc.c[1] - RY0) / g)] }));
        bytes += (q.length < 128 ? 1 : 2) + 3 + Math.ceil(q.length / 8);      // + one flag bit a piece: line or curve
        const poly = [];
        for (let i = 0; i < q.length; i++) {
            const a = q[i], b = q[(i + 1) % q.length];
            if (i > 0) bytes += stepBytes(a.p[0] - q[i - 1].p[0], a.p[1] - q[i - 1].p[1]);
            const A = [a.p[0] * g, a.p[1] * g + RY0], B = [b.p[0] * g, b.p[1] * g + RY0];
            poly.push(A);
            if (a.c) {                                          // control: a step from the chord's middle
                const mx = Math.round((a.p[0] + b.p[0]) / 2), my = Math.round((a.p[1] + b.p[1]) / 2);
                bytes += stepBytes(a.c[0] - mx, a.c[1] - my);
                const C = [a.c[0] * g, a.c[1] * g + RY0];
                for (let k = 1; k < 8; k++) poly.push(quadAt(A, C, B, k / 8));     // the player flattens it to 8 lines
            }
        }
        polys.push(poly);
    }
    return { bytes, polys };
}

// --- tile codebook (binary k-means), for the patches --------------------------------------------------------
const POP = new Uint8Array(65536); for (let i = 1; i < 65536; i++) POP[i] = POP[i >> 1] + (i & 1);
function kmeans(tiles, K, iter = 6) {                            // tiles: arrays of Uint16 words
    const wpt = tiles[0].length, k = Math.min(K, tiles.length);
    const cent = tiles.slice(0, k).map((t) => Uint16Array.from(t)), near = new Int32Array(tiles.length);
    const nearest = (t) => { let bd = 1e9, bi = 0; for (let c = 0; c < cent.length; c++) { let d = 0; for (let j = 0; j < wpt && d < bd; j++) d += POP[t[j] ^ cent[c][j]]; if (d < bd) { bd = d; bi = c; } } return bi; };
    for (let it = 0; it < iter; it++) {
        tiles.forEach((t, i) => { near[i] = nearest(t); });
        const votes = cent.map(() => new Float64Array(wpt * 16)), n = new Float64Array(cent.length);
        tiles.forEach((t, i) => { const v = votes[near[i]]; n[near[i]]++; for (let j = 0; j < wpt; j++) for (let b = 0; b < 16; b++) if (t[j] & (1 << b)) v[j * 16 + b]++; });
        cent.forEach((c, ci) => { if (!n[ci]) return; for (let j = 0; j < wpt; j++) { let x = 0; for (let b = 0; b < 16; b++) if (votes[ci][j * 16 + b] * 2 > n[ci]) x |= 1 << b; c[j] = x; } });
    }
    return { cent, nearest };
}
function cutTile(g, tx, ty, T) {                                 // region tile (rows of the 180-row region), T x T
    const w = new Uint16Array(T === 16 ? 16 : 4);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        const yy = ty * T + y, v = yy < ROWS ? g[yy * W + tx * T + x] : 0;
        if (T === 16) w[y] |= v << (15 - x); else w[y >> 1] |= v << (15 - ((y & 1) * 8 + x));
    }
    return w;
}
function pasteTile(g, tx, ty, T, w) {
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        const yy = ty * T + y; if (yy >= ROWS) continue;
        g[yy * W + tx * T + x] = T === 16 ? (w[y] >> (15 - x)) & 1 : (w[y >> 1] >> (15 - ((y & 1) * 8 + x))) & 1;
    }
}

// --- run ------------------------------------------------------------------------------------------------
const data = files.map((f) => ({ name: f.split('/').pop(), d: JSON.parse(readFileSync(f, 'utf8')) }));
const base = data[0].d, n = base.frames.length, secs = n * (base.hold ?? 2) / 50;
const refs = base.frames.map((f) => raster(f.ref.map((r) => r.pts)));
const refArea = refs.reduce((a, g) => a + areaOf(g), 0);
const row = (name, bytes, diff, extra = '') => console.log(name.padEnd(44) + (bytes / 1024).toFixed(1).padStart(7) + ' KB ' +
    (bytes / 1024 / secs).toFixed(1).padStart(5) + ' KB/s ' + (diff / refArea * 100).toFixed(2).padStart(6) + '% wrong' + (extra ? '  ' + extra : ''));
console.log(n + ' frames, ' + secs.toFixed(1) + ' s; sizes include 10 header bytes, no LZ\n' + ''.padEnd(44) + '   size      rate     error');

if (!only || only === 'rows') {
    console.log('\n-- rows: x grid, y grid, shown 1 x yf');
    for (const { name, d } of data) for (const [gx, gy, yf] of (d.source?.rows > 1 ? [1, 2, 3].map((g) => [g, d.source.rows, d.source.rows])   // traced at row height
        : [[3, 3, 1], [1, 2, 2], [2, 2, 2], [3, 4, 2], [2, 4, 4], [3, 4, 4], [3, 8, 4]])) {
        let bytes = 10, diff = 0;
        d.frames.forEach((f, i) => { const q = quant(rings(f.lines), gx, gy); bytes += frameBytes(q); diff += diffOf(raster(toPlane(q, gx, gy), yf), refs[i]); });
        row(name + ' grid ' + gx + 'x' + gy + ' rows 1x' + yf, bytes, diff);
    }
}
if (!only || only === 'curves') {
    console.log('\n-- curves (fitted to the full outline), grid g');
    for (const [tol, g] of [[1, 1], [1.5, 1], [2, 1], [2, 3], [3, 3]]) {
        let bytes = 10, diff = 0, pieces = 0;
        base.frames.forEach((f, i) => { const r = curveBytesAndPolys(f.ref.map((x) => x.pts), tol, g); bytes += r.bytes; diff += diffOf(raster(r.polys), refs[i]); });
        row('curves tol ' + tol + ' grid ' + g, bytes, diff);
    }
}
if (!only || only === 'patches') {
    console.log('\n-- patches: coarse outline + codebook tiles where it is most wrong (codebook in the size)');
    const coarse = data[data.length - 1];                        // the loosest file given (tol 4)
    for (const [T, K, perFrame] of [[16, 256, 4], [16, 256, 8], [16, 256, 16], [8, 256, 16], [8, 256, 32], [8, 256, 64]]) {
        const cols = W / T, trows = Math.ceil(ROWS / T);
        const frames = coarse.d.frames.map((f, i) => {
            const q = quant(rings(f.lines), 3, 3), pic = raster(toPlane(q, 3, 3));
            const bad = [];
            for (let ty = 0; ty < trows; ty++) for (let tx = 0; tx < cols; tx++) {
                let e = 0; for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const yy = ty * T + y; if (yy < ROWS) e += pic[yy * W + tx * T + x] ^ refs[i][yy * W + tx * T + x]; }
                if (e) bad.push({ tx, ty, e });
            }
            bad.sort((a, b) => b.e - a.e);
            return { bytes: frameBytes(q), pic, pick: bad.slice(0, perFrame) };
        });
        const want = []; frames.forEach((fr, i) => fr.pick.forEach((p) => want.push(cutTile(refs[i], p.tx, p.ty, T))));
        const { cent, nearest } = kmeans(want.length ? want : [new Uint16Array(T === 16 ? 16 : 4)], K);
        let bytes = 10 + K * T * T / 8, diff = 0;
        frames.forEach((fr, i) => {
            bytes += fr.bytes + 1 + fr.pick.length * 2;          // count + (tile position, codebook index)
            for (const p of fr.pick) {
                const w = cent[nearest(cutTile(refs[i], p.tx, p.ty, T))];
                const before = new Uint8Array(fr.pic); pasteTile(fr.pic, p.tx, p.ty, T, w);
                if (diffOf(fr.pic, refs[i]) > diffOf(before, refs[i])) fr.pic.set(before);   // keep the patch only if it helps
            }
            diff += diffOf(fr.pic, refs[i]);
        });
        row(coarse.name + ' grid 3 + ' + perFrame + ' patches ' + T + 'x' + T + ' (' + K + ')', bytes, diff);
    }
}
if (!only || only === 'frames') {
    console.log('\n-- frames: every other frame stored, the one between shown as ...');
    for (const { name, d } of data) for (const [gx, gy] of [[3, 3]]) {
        const pics = d.frames.map((f) => raster(toPlane(quant(rings(f.lines), gx, gy), gx, gy)));
        let bytes = 10; d.frames.forEach((f, i) => { if (i % 2 === 0) bytes += frameBytes(quant(rings(f.lines), gx, gy)); });
        let full = 0, hold = 0, lace = 0;
        for (let i = 0; i < n; i++) {
            full += diffOf(pics[i], refs[i]);
            if (i % 2 === 0) { hold += diffOf(pics[i], refs[i]); lace += diffOf(pics[i], refs[i]); continue; }
            const a = pics[i - 1], b = pics[(i + 1) % n];
            hold += diffOf(a, refs[i]);
            const m = new Uint8Array(a.length);
            for (let y = 0; y < ROWS; y++) m.set((y & 1 ? b : a).subarray(y * W, y * W + W), y * W);
            lace += diffOf(m, refs[i]);
        }
        row(name + ' grid 3, every frame', bytes * 0 + 10 + d.frames.reduce((s, f) => s + frameBytes(quant(rings(f.lines), gx, gy)), 0), full);
        row(name + ' grid 3, half the frames: hold', bytes, hold);
        row(name + ' grid 3, half the frames: interlace', bytes, lace);
    }
}
