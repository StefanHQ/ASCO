// Black-and-white mask footage (video, GIF or a folder of PNGs) -> per-frame line list (JSON "mask-lines" v1).
// What: threshold each frame, trace every outline (holes too), simplify, fit into the 320x180 region.
// Why:  a source for masks that come as pictures (Blender renders, After Effects mattes, roto output).
// How:  node mask2lines.mjs <video|gif|folder> out.json [--tol 1] [--minarea 11] [--step 1] [--thresh 128] [--frames N] [--keep R | --track R] [--rows N]
//   --tol      simplify tolerance in output pixels (Douglas-Peucker): the detail / line-count dial
//   --minarea  drop outlines smaller than this many output pixels² (specks, small text, tiny holes)
//   --step     use every Nth frame (2 = half the frames, played at half rate)
//   --thresh   0..255, white above it is the shape
//   --frames   stop after N output frames
//   --keep     coherent tracing: a vertex of the previous frame that lies within R output pixels of the new outline
//              stays exactly where it was (0 = only where the outline did not move); the outline between kept
//              vertices is simplified as usual. Off by default. Less edge jitter, and repeated vertices for frame deltas.
//   --rows     trace at 1/N of the region's height (for the 1x2, 1x4 look): every traced row is N rows high,
//              --tol counts x in pixels and y in traced rows. The "ref" then has the same row height.
//   --track    like --keep, but a kept vertex moves onto the new outline (it follows the shape): every frame then
//              says which vertices are last frame's ones (field "ids", a stable id per vertex) for frame-delta tests.
// Needs ffmpeg (decodes every format, a PNG folder too). Tracing is plain algorithms: pixel-edge outlines,
// then Douglas-Peucker. No AI.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RX0 = 0, RY0 = 38, RW = 320, RH = 180;
const args = process.argv.slice(2);
const opt = { tol: 1, minarea: 11, step: 1, thresh: 128, frames: Infinity, keep: -1, track: -1, rows: 1 };
const pos = [];
for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) { opt[args[i].slice(2)] = Number(args[++i]); } else pos.push(args[i]);
}
const [input, outFile] = pos;
if (!input || !outFile) { console.error('usage: node mask2lines.mjs <video|gif|folder> out.json [--tol 1] [--minarea 11] [--step 1] [--thresh 128] [--frames N] [--keep R | --track R]'); process.exit(1); }
if (opt.keep >= 0 && opt.track >= 0) { console.error('--keep and --track: pick one'); process.exit(1); }
if (opt.rows > 1 && (opt.keep >= 0 || opt.track >= 0)) { console.error('--rows does not go with --keep / --track yet'); process.exit(1); }

// --- decode: ffmpeg gives raw 8-bit grey frames --------------------------------------------------
let src = input, inArgs = ['-i', input];
if (statSync(input).isDirectory()) {
    const pngs = readdirSync(input).filter((f) => /\.png$/i.test(f)).sort();
    if (!pngs.length) throw new Error('no .png files in ' + input);
    writeFileSync('/tmp/mask2lines-list.txt', pngs.map((f) => "file '" + join(process.cwd(), input, f).replace(/'/g, "'\\''") + "'").join('\n'));
    inArgs = ['-f', 'concat', '-safe', '0', '-i', '/tmp/mask2lines-list.txt']; src = pngs.length + ' PNGs';
}
const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'csv=p=0',
    ...(statSync(input).isDirectory() ? [join(input, readdirSync(input).filter((f) => /\.png$/i.test(f)).sort()[0])] : [input])], { encoding: 'utf8' });
const [W, H, rate] = probe.stdout.trim().split(',');
const w = Number(W);
let h = Number(H);
const [rn, rd] = rate.split('/').map(Number);
const fps = rd ? rn / rd : rn;
// --rows N: scale the picture's height so one traced row is N region rows (x keeps the source's pixels)
const k0 = Math.min(RW / w, RH / h);
if (opt.rows > 1) h = Math.max(2, Math.round(h * k0 / opt.rows));
const vf = 'select=not(mod(n\\,' + opt.step + '))' + (opt.rows > 1 ? ',scale=' + w + ':' + h + ':flags=area' : '') + ',format=gray';
const dec = spawnSync('ffmpeg', ['-v', 'error', ...inArgs, '-vf', vf, '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 2 ** 31 });
if (dec.status !== 0) throw new Error('ffmpeg: ' + dec.stderr.toString());
const raw = dec.stdout, fsize = w * h;
const nFrames = Math.min(Math.floor(raw.length / fsize), opt.frames);

// --- fit the picture into the region (aspect kept, centred) -------------------------------------
const k = k0;
const fw = w * k, fh = opt.rows > 1 ? h * opt.rows : h * k, fx0 = RX0 + (RW - fw) / 2, fy0 = RY0 + (RH - fh) / 2;
// pixel corner (0..w, 0..h) -> region pixel; corner w lands on the last pixel column, so lines stay inside
const mapX = (cx) => fx0 + cx * (fw - 1) / w, mapY = (cy) => fy0 + cy * (fh - 1) / h;

// --- trace: outlines along pixel edges, shape on the right (screen coords) ------------------------
function trace(img) {
    const fg = (x, y) => x >= 0 && y >= 0 && x < w && y < h && img[y * w + x] > opt.thresh;
    const CW = w + 1;
    const out = new Map();                                       // corner -> list of next corners
    const add = (ax, ay, bx, by) => { const a = ay * CW + ax; let l = out.get(a); if (!l) out.set(a, (l = [])); l.push(by * CW + bx); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (img[y * w + x] <= opt.thresh) continue;
        if (!fg(x, y - 1)) add(x, y, x + 1, y);
        if (!fg(x + 1, y)) add(x + 1, y, x + 1, y + 1);
        if (!fg(x, y + 1)) add(x + 1, y + 1, x, y + 1);
        if (!fg(x - 1, y)) add(x, y + 1, x, y);
    }
    const rings = [];
    for (const [start, l0] of out) {
        while (l0.length) {
            const ring = [start];
            let cur = l0.pop();
            while (cur !== start) {
                ring.push(cur);
                const l = out.get(cur);
                cur = l.pop();                                     // any closed walk keeps the XOR parity right
            }
            rings.push(ring.map((c) => [c % CW, (c / CW) | 0]));
        }
    }
    return rings;
}
const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
// only the corners where the outline turns (straight runs collapse)
const corners = (r) => r.filter((p, i) => {
    const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length];
    return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
});
function dp(pts, tol) {                                          // Douglas-Peucker on an open polyline
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop();
        const [ax, ay] = pts[i], [bx, by] = pts[j], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
        let best = -1, bi = -1;
        for (let m = i + 1; m < j; m++) {
            const d = Math.abs((pts[m][0] - ax) * dy - (pts[m][1] - ay) * dx) / len;
            if (d > best) { best = d; bi = m; }
        }
        if (best > tol) { keep[bi] = 1; stack.push([i, bi], [bi, j]); }
    }
    return pts.filter((_, m) => keep[m]);
}
function dpRing(r, tol) {                                        // closed: split at the point farthest from the first
    let far = 0, fd = -1;
    for (let i = 1; i < r.length; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = dp(r.slice(0, far + 1), tol), b = dp([...r.slice(far), r[0]], tol);
    return [...a, ...b.slice(1, -1)];
}

// --- coherent tracing: keep last frame's vertices where the new outline still passes them ----------
// prev: last frame's chosen vertices (source pixel corners), in a grid of cells keepR wide
function vertexGrid(pts, r) {
    const cell = Math.max(1, r), g = new Map(), key = (cx, cy) => cx * 65536 + cy;
    for (const p of pts) {
        const kk = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
        let l = g.get(kk); if (!l) g.set(kk, (l = [])); l.push(p);
    }
    return {
        nearest(x, y) {                                          // the closest vertex within r, or null
            const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
            let best = null, bd = r * r;
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
                const l = g.get(key(cx + i, cy + j)); if (!l) continue;
                for (const p of l) { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d <= bd) { bd = d; best = p; } }
            }
            return best ? { p: best, d: bd } : null;
        },
    };
}
// corners r (closed) -> simplified ring that passes through the kept vertices
function dpIdx(pts, tol) {                                       // dp, but returns the kept indices
    const keep = dp(pts.map((p, m) => Object.assign([p[0], p[1]], { m })), tol);
    return keep.map((p) => p.m);
}
function spanFits(r, a, b, pa, pb, tol) {                        // corners a..b (closed ring) within tol of pa-pb
    const dx = pb[0] - pa[0], dy = pb[1] - pa[1], len = Math.hypot(dx, dy) || 1;
    for (let k = (a + 1) % r.length; k !== b; k = (k + 1) % r.length)
        if (Math.abs((r[k][0] - pa[0]) * dy - (r[k][1] - pa[1]) * dx) / len > tol) return false;
    return true;
}
function keepRing(r, tol, grid, follow, newId) {
    const byVertex = new Map();                                  // each old vertex anchors at its closest corner
    for (let i = 0; i < r.length; i++) {
        const m = grid.nearest(r[i][0], r[i][1]);
        if (!m) continue;
        const o = byVertex.get(m.p);
        if (!o || m.d < o.d) byVertex.set(m.p, { i, d: m.d });
    }
    const anchors = [...byVertex].map(([p, { i }]) => ({ i, p })).sort((a, b) => a.i - b.i)
        .filter((a, n, l) => n === 0 || a.i !== l[n - 1].i);
    const tag = (p, id) => Object.assign([p[0], p[1]], { id });
    for (const a of anchors) a.p = tag(follow ? r[a.i] : a.p, a.p.id);
    if (anchors.length === 0) return dpRing(r, tol).map((p) => tag(p, newId()));
    const rot = (i) => r[(i + r.length) % r.length];
    if (anchors.length === 1) {                                  // one anchor: a closed ring that starts there
        const a = anchors[0], rr = [a.p];
        for (let k = 1; k < r.length; k++) rr.push(rot(a.i + k));
        return dpRing(rr, tol).map((p, n) => (n === 0 ? a.p : tag(p, newId())));
    }
    // vertices: the anchors (at their old position) and what dp adds between them
    const v = [];
    for (let n = 0; n < anchors.length; n++) {
        const a = anchors[n], b = anchors[(n + 1) % anchors.length];
        const span = (b.i - a.i + r.length) % r.length || r.length;
        const seg = [a.p];
        for (let k = 1; k < span; k++) seg.push(rot(a.i + k));
        seg.push(b.p);
        const idx = dpIdx(seg, tol);
        v.push({ p: a.p, i: a.i, kept: true });
        for (const m of idx.slice(1, -1)) v.push({ p: tag(seg[m], newId()), i: (a.i + m) % r.length, kept: false });
    }
    // drop kept vertices the outline no longer needs (the span between their neighbours fits without them)
    for (let changed = true; changed && v.length > 3;) {
        changed = false;
        for (let j = 0; j < v.length && v.length > 3; j++) {
            if (!v[j].kept) continue;
            const a = v[(j + v.length - 1) % v.length], b = v[(j + 1) % v.length];
            if (spanFits(r, a.i, b.i, a.p, b.p, tol)) { v.splice(j, 1); changed = true; j--; }
        }
    }
    return v.map((x) => x.p);
}

const frames = [];
const srcTol = opt.tol / k, refTol = 0.3 / k, srcMin = opt.minarea / (k * k) / (opt.rows > 1 ? opt.rows * k : 1);
// --rows: simplify with x in region pixels and y in traced rows (one row step counts 1, not N)
const dpRows = (r, t) => { const m = r.map((p) => Object.assign([p[0] * k, p[1]], { src: p })); return dpRing(m, t).map((q) => q.src); };
const follow = opt.track >= 0, keepR = (follow ? opt.track : opt.keep) >= 0 ? (follow ? opt.track : opt.keep) / k : -1;
let prevSrc = null, prevOut = null, keptV = 0, allV = 0, trackedV = 0, moved = 0, nextId = 0;
const newId = () => nextId++;
for (let f = 0; f < nFrames; f++) {
    const img = raw.subarray(f * fsize, (f + 1) * fsize);
    const lines = [], ref = [], srcV = [], outKeys = new Set(), ids = [], prevPos = new Map();
    if (prevSrc) for (const v of prevSrc) prevPos.set(v.id, v.out);
    const grid = keepR >= 0 && prevSrc ? vertexGrid(prevSrc, keepR) : null;
    for (const r0 of trace(img)) {
        if (Math.abs(area(r0)) < srcMin) continue;
        const r = corners(r0);
        if (r.length < 3) continue;
        const rr = opt.rows > 1 ? dpRows(r, 0.3) : dpRing(r, refTol);
        ref.push({ closed: true, pts: rr.map(([x, y]) => [Math.round(mapX(x) * 10) / 10, Math.round(mapY(y) * 10) / 10]) });
        const simp = grid ? keepRing(r, srcTol, grid, follow, newId)
            : (opt.rows > 1 ? dpRows(r, opt.tol) : dpRing(r, srcTol)).map((p) => Object.assign([p[0], p[1]], { id: newId() }));
        const q = [];
        for (const s of simp) {
            const o = [Math.round(mapX(s[0])), Math.round(mapY(s[1]))];
            if (q.length && q[q.length - 1][0] === o[0] && q[q.length - 1][1] === o[1]) continue;
            q.push(o); o.src = s;
        }
        if (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
        if (q.length < 3) continue;
        for (const o of q) {
            o.src.out = o; srcV.push(o.src); outKeys.add(o[0] * 1024 + o[1]);
            if (prevOut && prevOut.has(o[0] * 1024 + o[1])) keptV++;
            const old = prevPos.get(o.src.id);
            if (old) { trackedV++; moved += Math.hypot(o[0] - old[0], o[1] - old[1]); }
        }
        if (keepR >= 0) ids.push(q.map((o) => o.src.id));
        allV += f > 0 ? q.length : 0;
        for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; lines.push([a[0], a[1], b[0], b[1]]); }
    }
    prevSrc = srcV; prevOut = outKeys;
    frames.push(keepR >= 0 ? { lines, ref, ids } : { lines, ref });
}
const hold = Math.max(1, Math.round(50 / (fps / opt.step)));      // vertical blanks per frame at 50 Hz
writeFileSync(outFile, JSON.stringify({ format: 'mask-lines', version: 1, plane: [320, 256], hold, refFill: 'evenodd',
    source: { file: src, w, h, fps, step: opt.step, tol: opt.tol, minarea: opt.minarea, thresh: opt.thresh, keep: opt.keep, track: opt.track, rows: opt.rows }, frames }) + '\n');
const counts = frames.map((fr) => fr.lines.length), total = counts.reduce((a, b) => a + b, 0);
console.log('wrote', outFile, '|', frames.length, 'frames @', (50 / hold).toFixed(1), 'fps | edges per frame avg', (total / frames.length).toFixed(0),
    'max', Math.max(...counts), '| total', total, '| raw size', (total * 4 / 1024).toFixed(0), 'KB (4 bytes per edge)',
    '| vertices also in the previous frame', (keptV / Math.max(1, allV) * 100).toFixed(1) + '%' +
    (keepR >= 0 ? ' | carried over (same id) ' + (trackedV / Math.max(1, allV) * 100).toFixed(1) + '%, moved avg ' + (moved / Math.max(1, trackedV)).toFixed(2) + ' px' : ''));
