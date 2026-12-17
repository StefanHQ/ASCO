// Black-and-white mask footage (video, GIF or a folder of PNGs) -> per-frame line list (JSON "mask-lines" v1).
// What: threshold each frame, trace every outline (holes too), simplify, fit into the 320x180 region.
// Why:  a source for masks that come as pictures (Blender renders, After Effects mattes, roto output).
// How:  node mask2lines.mjs <video|gif|folder> out.json [--tol 1] [--minarea 11] [--step 1] [--thresh 128] [--frames N]
//   --tol      simplify tolerance in output pixels (Douglas-Peucker): the detail / line-count dial
//   --minarea  drop outlines smaller than this many output pixels² (specks, small text, tiny holes)
//   --step     use every Nth frame (2 = half the frames, played at half rate)
//   --thresh   0..255, white above it is the shape
//   --frames   stop after N output frames
// Needs ffmpeg (decodes every format, a PNG folder too). Tracing is plain algorithms: pixel-edge outlines,
// then Douglas-Peucker. No AI.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RX0 = 0, RY0 = 38, RW = 320, RH = 180;
const args = process.argv.slice(2);
const opt = { tol: 1, minarea: 11, step: 1, thresh: 128, frames: Infinity };
const pos = [];
for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) { opt[args[i].slice(2)] = Number(args[++i]); } else pos.push(args[i]);
}
const [input, outFile] = pos;
if (!input || !outFile) { console.error('usage: node mask2lines.mjs <video|gif|folder> out.json [--tol 1] [--minarea 11] [--step 1] [--thresh 128] [--frames N]'); process.exit(1); }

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
const w = Number(W), h = Number(H);
const [rn, rd] = rate.split('/').map(Number);
const fps = rd ? rn / rd : rn;
const vf = 'select=not(mod(n\\,' + opt.step + '))' + ',format=gray';
const dec = spawnSync('ffmpeg', ['-v', 'error', ...inArgs, '-vf', vf, '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 2 ** 31 });
if (dec.status !== 0) throw new Error('ffmpeg: ' + dec.stderr.toString());
const raw = dec.stdout, fsize = w * h;
const nFrames = Math.min(Math.floor(raw.length / fsize), opt.frames);

// --- fit the picture into the region (aspect kept, centred) -------------------------------------
const k = Math.min(RW / w, RH / h);
const fw = w * k, fh = h * k, fx0 = RX0 + (RW - fw) / 2, fy0 = RY0 + (RH - fh) / 2;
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

const frames = [];
const srcTol = opt.tol / k, refTol = 0.3 / k, srcMin = opt.minarea / (k * k);
for (let f = 0; f < nFrames; f++) {
    const img = raw.subarray(f * fsize, (f + 1) * fsize);
    const lines = [], ref = [];
    for (const r0 of trace(img)) {
        if (Math.abs(area(r0)) < srcMin) continue;
        const r = corners(r0);
        if (r.length < 3) continue;
        const rr = dpRing(r, refTol);
        ref.push({ closed: true, pts: rr.map(([x, y]) => [Math.round(mapX(x) * 10) / 10, Math.round(mapY(y) * 10) / 10]) });
        const q = dpRing(r, srcTol).map(([x, y]) => [Math.round(mapX(x)), Math.round(mapY(y))])
            .filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
        if (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
        if (q.length < 3) continue;
        for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; lines.push([a[0], a[1], b[0], b[1]]); }
    }
    frames.push({ lines, ref });
}
const hold = Math.max(1, Math.round(50 / (fps / opt.step)));      // vertical blanks per frame at 50 Hz
writeFileSync(outFile, JSON.stringify({ format: 'mask-lines', version: 1, plane: [320, 256], hold, refFill: 'evenodd',
    source: { file: src, w, h, fps, step: opt.step, tol: opt.tol, minarea: opt.minarea, thresh: opt.thresh }, frames }) + '\n');
const counts = frames.map((fr) => fr.lines.length), total = counts.reduce((a, b) => a + b, 0);
console.log('wrote', outFile, '|', frames.length, 'frames @', (50 / hold).toFixed(1), 'fps | edges per frame avg', (total / frames.length).toFixed(0),
    'max', Math.max(...counts), '| total', total, '| raw size', (total * 4 / 1024).toFixed(0), 'KB (4 bytes per edge)');
