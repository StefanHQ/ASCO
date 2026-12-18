// Mask footage -> packed line-list stream (VPK1), with an optional per-frame byte budget.
// What: traces the footage at a ladder of simplify tolerances (mask2lines.mjs), packs every frame's outlines
//       as small steps from vertex to vertex, and per frame keeps the finest tolerance that fits the budget.
// Why:  memory and disk: a demo streams data at an even rate; heavy frames give up detail instead of the stream
//       growing. The report says which frames lost detail and by how much (pixels against the full outline).
// How:  node pack.mjs <video|gif|folder|frames.json> out.vpk [--budget BYTES | --kbs KB_PER_S [--buffer BYTES]]
//                     [--ladder 1,1.5,2,3,4,6] [--grid 1] [--mid 0|1] [--box 0|1] [--minarea 11] [--step 1] [--thresh 128]
//       --budget: every frame at most BYTES. --kbs alone: the same cap, from a rate.
//       --kbs with --buffer: a steady stream. The loader adds KB_PER_S every second into a read-ahead buffer of
//       BYTES (full at the start); a frame plays only if its data is in the buffer, so heavy frames borrow from
//       light ones. When the buffer would run dry, the frame that loses the fewest pixels per byte saved (since
//       the buffer was last full) steps down the ladder, until the whole clip fits.
//       A .json input (mask-lines) is packed as it is, no budget. Writes out.vpk and out.vpk.txt (per-frame report).
//       --grid G: vertices on a G-pixel grid (stored divided by G, the decoder multiplies back): smaller steps, less
//       detail. --mid 1: a 2-byte middle step size. --box 1: each frame starts with its box. Any of them writes VPK2
//       (below); none keeps VPK1.
//
// VPK1 (big-endian):
//   'VPK1', word frames, word hold
//   frame: word bytes (what follows), byte rings, then per ring:
//     count: byte n (< 128) or word n | $8000
//     first vertex: word x, byte y (y = row in the 320 x 180 frame = plane row - 38)
//     n - 1 steps (dx, dy) to the next vertex (the ring closes back to the first):
//       one byte (dx + 8) << 4 | (dy + 8) when both are in -8..7 (never $88: that is (0, 0))
//       $88, byte dx, byte dy when both are in -127..127
//       $88, $80, word dx, word dy otherwise
//
// VPK2: as VPK1, with a longer header and coordinates and steps in grid units:
//   'VPK2', word frames, word hold, byte grid G, byte flags (bit 0: middle steps, bit 1: boxes)
//   with boxes each frame starts (after its word bytes) with: byte first word, byte last word (16-pixel
//     columns of the decoded x), byte first row, byte last row (stored rows, grid units); an empty frame 0, 0, 1, 0
//   decoded x = stored x * G, row = stored row * G (rows still counted from the region's top)
//   with middle steps the one-byte step leaves out dx = -8 (bytes $00..$0f), and
//     $0h, byte b: v = h << 8 | b, dx = (v >> 6) - 32, dy = (v & 63) - 32 (both in -32..31)
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const RY0 = 38, ROWS = 180;
const args = process.argv.slice(2);
const opt = { budget: 0, kbs: 0, buffer: 0, ladder: '1,1.5,2,3,4,6', grid: 1, mid: 0, box: 0, minarea: 11, step: 1, thresh: 128 };
const pos = [];
for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) { const k = args[i].slice(2); opt[k] = k === 'ladder' ? args[++i] : Number(args[++i]); } else pos.push(args[i]);
}
const [input, outFile] = pos;
if (!input || !outFile) { console.error('usage: node pack.mjs <video|gif|folder|frames.json> out.vpk [--budget BYTES | --kbs KB_PER_S] [--ladder 1,1.5,2,3,4,6]'); process.exit(1); }

// --- the ladder of traced versions ---------------------------------------------------------
const here = dirname(fileURLToPath(import.meta.url));
let ladder, versions;
if (input.endsWith('.json')) {
    ladder = [null];
    versions = [JSON.parse(readFileSync(input, 'utf8'))];
} else {
    ladder = opt.ladder.split(',').map(Number).sort((a, b) => a - b);
    const tmp = mkdtempSync(join(tmpdir(), 'pack-'));
    versions = ladder.map((tol) => {
        const out = join(tmp, 'tol' + tol + '.json');
        const r = spawnSync('node', [join(here, 'mask2lines.mjs'), input, out, '--tol', String(tol), '--minarea', String(opt.minarea),
            '--step', String(opt.step), '--thresh', String(opt.thresh)], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error('mask2lines: ' + r.stderr);
        return JSON.parse(readFileSync(out, 'utf8'));
    });
}
const nFrames = versions[0].frames.length, hold = versions[0].hold ?? 2, fps = 50 / hold;
const steady = opt.kbs > 0 && opt.buffer > 0;
const budget = steady ? 0 : opt.budget || (opt.kbs ? Math.floor(opt.kbs * 1024 / fps) : 0);

// --- packing ----------------------------------------------------------------------------------
/** closed outlines from a frame's line list (consecutive lines share their ends) */
function rings(lines) {
    const out = []; let v = [];
    for (const l of lines) {
        if (v.length === 0) v.push([l[0], l[1]]);
        else if (v[v.length - 1][0] !== l[0] || v[v.length - 1][1] !== l[1]) throw new Error('a line does not continue the outline');
        if (l[2] === v[0][0] && l[3] === v[0][1]) { if (v.length >= 2) out.push(v); v = []; } else v.push([l[2], l[3]]);
    }
    if (v.length) throw new Error('an outline is not closed');
    return out;
}
// vertices on the grid (in grid units, rows from the region's top); repeated vertices go, tiny outlines too
const G = opt.grid, V2 = G > 1 || opt.mid > 0 || opt.box > 0;
const XMAX = Math.floor(319 / G), YMAX = Math.floor((ROWS - 1) / G);   // inside the 320 x 180 frame
function quant(rs) {
    const out = [];
    for (const r of rs) {
        const q = [];
        for (const [x, y] of r) {
            const p = [Math.min(XMAX, Math.round(x / G)), Math.min(YMAX, Math.max(0, Math.round((y - RY0) / G)))];
            if (!q.length || q[q.length - 1][0] !== p[0] || q[q.length - 1][1] !== p[1]) q.push(p);
        }
        while (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
        if (q.length >= 3) out.push(q);
    }
    return out;
}
const toPlane = (rs) => rs.map((r) => r.map(([x, y]) => [x * G, y * G + RY0]));
/** a frame's box: first and last 16-pixel column of the decoded x, first and last stored row */
function boxOf(rs) {
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (const r of rs) for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return x1 < 0 ? [0, 0, 1, 0] : [(x0 * G) >> 4, (x1 * G) >> 4, y0, y1];
}
function packFrame(rs) {
    const b = [];
    const w = (x) => b.push((x >> 8) & 255, x & 255);
    if (opt.box) b.push(...boxOf(rs));
    b.push(rs.length);
    for (const r of rs) {
        if (r.length < 128) b.push(r.length); else w(r.length | 0x8000);
        w(r[0][0]); b.push(r[0][1]);
        for (let i = 1; i < r.length; i++) {
            const dx = r[i][0] - r[i - 1][0], dy = r[i][1] - r[i - 1][1];
            if (dx >= (opt.mid ? -7 : -8) && dx <= 7 && dy >= -8 && dy <= 7) b.push(((dx + 8) << 4) | (dy + 8));
            else if (opt.mid && dx >= -32 && dx <= 31 && dy >= -32 && dy <= 31) { const v = ((dx + 32) << 6) | (dy + 32); b.push(v >> 8, v & 255); }
            else if (Math.abs(dx) <= 127 && Math.abs(dy) <= 127) b.push(0x88, dx & 255, dy & 255);
            else { b.push(0x88, 0x80); w(dx & 0xffff); w(dy & 0xffff); }
        }
    }
    if (rs.length > 255) throw new Error('more than 255 outlines in a frame');
    return b;
}
/** the decoder (the same one the page uses): VPK1 bytes -> frames of rings */
function unpack(bytes) {
    const v2 = bytes[3] === 0x32, g = v2 ? bytes[8] : 1, mid = v2 && (bytes[9] & 1), hasBox = v2 && (bytes[9] & 2);
    let p = v2 ? 10 : 8;
    const rw = () => { const v = (bytes[p] << 8) | bytes[p + 1]; p += 2; return v; };
    const sb = (x) => (x << 24) >> 24, sw = (x) => (x << 16) >> 16;
    const frames = (bytes[4] << 8) | bytes[5], out = [];
    for (let f = 0; f < frames; f++) {
        const len = rw(), end = p + len, box = hasBox ? Array.from(bytes.slice(p, p + 4)) : null;
        if (box) p += 4;
        const nr = bytes[p++], rs = [];
        for (let r = 0; r < nr; r++) {
            let n = bytes[p++];
            if (n & 0x80) n = ((n & 0x7f) << 8) | bytes[p++];
            let x = rw(), y = bytes[p++];
            const ring = [[x, y]];
            for (let i = 1; i < n; i++) {
                const c = bytes[p++];
                if (mid && c < 16) { const v = (c << 8) | bytes[p++]; x += (v >> 6) - 32; y += (v & 63) - 32; }
                else if (c !== 0x88) { x += (c >> 4) - 8; y += (c & 15) - 8; }
                else if (bytes[p] !== 0x80) { x += sb(bytes[p]); y += sb(bytes[p + 1]); p += 2; }
                else { p++; x += sw(rw()); y += sw(rw()); }
                ring.push([x, y]);
            }
            rs.push(ring.map(([a, b]) => [a * g, b * g + RY0]));
        }
        if (p !== end) throw new Error('frame ' + f + ': length mismatch');
        if (box && JSON.stringify(box) !== JSON.stringify(boxOf(rs.map((r) => r.map(([a, b]) => [a / g, (b - RY0) / g]))))) throw new Error('frame ' + f + ': box mismatch');
        out.push(rs);
    }
    return out;
}

// --- quality: geometric even-odd fill at pixel centres, against the full outline (ref) -------------------
function raster(polys) {                                    // polys: arrays of [x, y] (closed), plane coords
    const g = new Uint8Array(320 * ROWS);
    for (let row = 0; row < ROWS; row++) {
        const yc = row + RY0 + 0.5, xs = [];
        for (const r of polys) for (let i = 0; i < r.length; i++) {
            const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length];
            if (y1 === y2) continue;
            if ((yc >= y1 && yc < y2) || (yc >= y2 && yc < y1)) xs.push(x1 + (yc - y1) * (x2 - x1) / (y2 - y1));
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
            const a = Math.max(0, Math.ceil(xs[i] - 0.5)), b = Math.min(319, Math.ceil(xs[i + 1] - 0.5) - 1);
            for (let x = a; x <= b; x++) g[row * 320 + x] ^= 1;
        }
    }
    return g;
}
function pixelError(rs, ref) {
    const a = raster(rs), b = raster(ref.map((r) => r.pts));
    let diff = 0, area = 0;
    for (let i = 0; i < a.length; i++) { diff += a[i] ^ b[i]; area += b[i]; }
    return { diff, area };
}

// --- per frame: the finest version that fits (a cap per frame, or the steady stream) -------------------
const qr = versions.map((v) => v.frames.map((f) => quant(rings(f.lines))));   // per version and frame, grid units
const packed = qr.map((v) => v.map(packFrame));
const sel = new Array(nFrames).fill(0);
const fsize = (k, f) => packed[k][f].length + 2;
let errTab = null;                                          // errTab[k][f]: wrong pixels of version k at frame f
const errOf = (k, f) => {
    if (!errTab) errTab = versions.map(() => new Array(nFrames).fill(-1));
    if (errTab[k][f] < 0) errTab[k][f] = pixelError(toPlane(qr[k][f]), versions[0].frames[f].ref).diff;
    return errTab[k][f];
};
let levels = null, stuck = 0;
if (budget) for (let f = 0; f < nFrames; f++) while (sel[f] < versions.length - 1 && fsize(sel[f], f) > budget) sel[f]++;
if (steady) {
    const rate = opt.kbs * 1024 / fps;                      // bytes loaded per frame
    for (;;) {
        let level = opt.buffer, lastFull = 0, under = -1;
        levels = [];
        for (let f = 0; f < nFrames; f++) {
            level -= fsize(sel[f], f);                      // frame f must be loaded when it plays
            if (level < 0) { under = f; break; }
            level = Math.min(opt.buffer, level + rate);     // loading goes on while it plays
            if (level >= opt.buffer) lastFull = f + 1;
            levels.push(level);
        }
        if (under < 0) break;
        let best = -1, bestScore = -1;                      // fewest extra wrong pixels per byte saved
        for (let g = lastFull; g <= under; g++) {
            const k = sel[g];
            if (k >= versions.length - 1) continue;
            const saved = fsize(k, g) - fsize(k + 1, g);
            if (saved <= 0) continue;
            const score = saved / (1 + Math.max(0, errOf(k + 1, g) - errOf(k, g)));
            if (score > bestScore) { bestScore = score; best = g; }
        }
        if (best < 0) { stuck++; break; }                   // nothing left to give: the clip does not fit
        sel[best]++;
    }
}
const chosen = [], report = [];
for (let f = 0; f < nFrames; f++) {
    const k = sel[f];
    const err = pixelError(toPlane(qr[k][f]), versions[0].frames[f].ref);
    chosen.push(packed[k][f]);
    report.push({ f, tol: ladder[k], bytes: fsize(k, f), over: budget > 0 && fsize(k, f) > budget, diff: err.diff, area: err.area, level: levels ? Math.round(levels[f] ?? 0) : null });
}

const words = [0x5650, V2 ? 0x4b32 : 0x4b31, nFrames, hold];
const bytes = [];
for (const w of words) bytes.push((w >> 8) & 255, w & 255);
if (V2) bytes.push(G, (opt.mid ? 1 : 0) | (opt.box ? 2 : 0));
for (const fb of chosen) { bytes.push((fb.length >> 8) & 255, fb.length & 255); bytes.push(...fb); }
const outBytes = Uint8Array.from(bytes);
writeFileSync(outFile, outBytes);

// round trip: the decoded rings must be exactly the chosen ones
const back = unpack(outBytes);
for (let f = 0; f < nFrames; f++) {
    const k = ladder.indexOf(report[f].tol), want = toPlane(qr[k < 0 ? 0 : k][f]);
    if (JSON.stringify(back[f]) !== JSON.stringify(want)) throw new Error('round trip failed at frame ' + f);
}

const sizes = report.map((r) => r.bytes), total = outBytes.length;
const verts = back.reduce((a, rs) => a + rs.reduce((b, r) => b + r.length, 0), 0);
const pct = (r) => r.area ? r.diff / r.area * 100 : 0;
const worst = [...report].sort((a, b) => b.diff - a.diff).slice(0, 5);
const lines = [
    (V2 ? 'VPK2 grid ' + G + (opt.mid ? ', middle steps' : '') + (opt.box ? ', boxes ' : ' ') : 'VPK1 ') + outFile + ': ' + nFrames + ' frames @ ' + fps.toFixed(1) + ' fps',
    'size ' + (total / 1024).toFixed(1) + ' KB, ' + (total / 1024 / (nFrames / fps)).toFixed(1) + ' KB/s, ' + (total / verts).toFixed(2) + ' bytes per vertex',
    'frame bytes avg ' + (sizes.reduce((a, b) => a + b, 0) / nFrames).toFixed(0) + ', max ' + Math.max(...sizes) + ', min ' + Math.min(...sizes) +
        (budget ? ' (budget ' + budget + ', over budget: ' + report.filter((r) => r.over).length + ')' : '') +
        (steady ? ' (steady stream ' + opt.kbs + ' KB/s, buffer ' + opt.buffer + ' B, lowest buffer ' + Math.min(...report.map((r) => r.level)) + ' B' +
            (stuck ? ', DOES NOT FIT: the coarsest ladder step is still too big' : '') + ')' : ''),
    ladder[0] !== null ? 'tolerance used: ' + ladder.map((t) => t + ' px x' + report.filter((r) => r.tol === t).length).join(', ') : '',
    'pixel error vs the full outline: avg ' + (report.reduce((a, r) => a + r.diff, 0) / nFrames).toFixed(0) + ' px (' +
        (report.reduce((a, r) => a + pct(r), 0) / nFrames).toFixed(2) + '% of the shape), worst ' + worst[0].diff + ' px (frame ' + worst[0].f + ', tol ' + worst[0].tol + ')',
    'worst frames: ' + worst.map((r) => r.f + ' (' + r.diff + ' px, tol ' + r.tol + ')').join(', '),
].filter(Boolean);
console.log(lines.join('\n'));
writeFileSync(outFile + '.txt', lines.join('\n') + '\n\nframe tol bytes over pixels_wrong shape_pixels buffer_after\n' +
    report.map((r) => [r.f, r.tol, r.bytes, r.over ? 1 : 0, r.diff, r.area, r.level ?? ''].join(' ')).join('\n') + '\n');
