// Mask footage -> tile stream (TVQ1): the C64 "Bad Apple 64" method on the same masks, to compare with vectors.
// What: cuts every frame into 16x16 (or 8x8) tiles, builds a codebook of K tiles per chunk of frames (binary
//       k-means), and per frame stores which tiles changed and their codebook index. A player only copies the
//       changed tiles: no clear, no lines, no fill.
// Why:  the one real rival to outline vectors (research doc, method C): about the same data, much less drawing,
//       but lossy and blocky. This makes the files; test page 8 plays them.
// How:  node tilevq.mjs <video|gif|folder|frames.json> out.tvq [--tile 16] [--book 256] [--chunk 128] [--iter 8]
//       A .json input must be mask-lines with "ref" (mask2lines output); footage is traced with mask2lines first.
//       The picture compared against is the full outline (ref), as in pack.mjs. Writes out.tvq and out.tvq.txt.
//
// TVQ1 (big-endian):
//   'TVQ1', word frames, word hold, byte tile (8 or 16), byte cols, byte rows, byte 0, word top (first plane row
//   of the tile grid), word K (codebook size), word chunk (frames per codebook)
//   per chunk: K tiles (16x16: 16 words; 8x8: 8 bytes, one per row), then its frames:
//     word bytes (what follows), change bitmap (one bit per tile, row by row, msb first, (cols * rows + 7) >> 3 bytes),
//     then per changed tile its index: a byte when K <= 256, else a word
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const RY0 = 38, ROWS = 180, TOP = 32, GRID_H = 192;          // tile grid: plane rows 32..223 cover the region 38..217
const args = process.argv.slice(2);
const opt = { tile: 16, book: 256, chunk: 128, iter: 8, minarea: 11, step: 1, thresh: 128 };
const pos = [];
for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) opt[args[i].slice(2)] = Number(args[++i]); else pos.push(args[i]);
}
const [input, outFile] = pos;
if (!input || !outFile || (opt.tile !== 8 && opt.tile !== 16)) {
    console.error('usage: node tilevq.mjs <video|gif|folder|frames.json> out.tvq [--tile 16|8] [--book 256] [--chunk 128] [--iter 8]'); process.exit(1);
}
const T = opt.tile, COLS = 320 / T, TROWS = GRID_H / T, NT = COLS * TROWS, WPT = T === 16 ? 16 : 4;  // Uint16 words per tile
const K = opt.book;

// --- the masks: the full outline of every frame, rasterised as in pack.mjs ---------------------------------
let data;
if (input.endsWith('.json')) data = JSON.parse(readFileSync(input, 'utf8'));
else {
    const here = dirname(fileURLToPath(import.meta.url)), out = join(mkdtempSync(join(tmpdir(), 'tvq-')), 'ref.json');
    const r = spawnSync('node', [join(here, 'mask2lines.mjs'), input, out, '--tol', '1', '--minarea', String(opt.minarea),
        '--step', String(opt.step), '--thresh', String(opt.thresh)], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('mask2lines: ' + r.stderr);
    data = JSON.parse(readFileSync(out, 'utf8'));
}
if (!data.frames?.[0]?.ref) throw new Error('needs mask-lines with "ref" (mask2lines output)');
const hold = data.hold ?? 2, nFrames = data.frames.length;

function raster(polys) {                                      // even-odd at pixel centres, 320 x 180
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
const pix = (g, x, y) => { const r = y - RY0; return r >= 0 && r < ROWS ? g[r * 320 + x] : 0; };   // y = plane row
/** frame -> NT tiles as Uint16 words (16x16: one word a row; 8x8: two rows a word, msb = left pixel, top row first) */
function cut(g) {
    const t = new Uint16Array(NT * WPT);
    for (let ty = 0; ty < TROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
        const o = (ty * COLS + tx) * WPT;
        for (let y = 0; y < T; y++) {
            let v = 0;
            for (let x = 0; x < T; x++) v = (v << 1) | pix(g, tx * T + x, TOP + ty * T + y);
            if (T === 16) t[o + y] = v; else t[o + (y >> 1)] |= (y & 1) ? v : v << 8;
        }
    }
    return t;
}
const POP = new Uint8Array(65536);
for (let i = 1; i < 65536; i++) POP[i] = POP[i >> 1] + (i & 1);
const keyOf = (t, o) => String.fromCharCode(...t.subarray(o, o + WPT));

// --- codebook per chunk: binary k-means over the chunk's distinct tiles, weighted by count -------------------
function codebook(distinct) {                                 // distinct: [{ w: Uint16Array, n }]
    distinct.sort((a, b) => b.n - a.n);
    const k = Math.min(K, distinct.length);
    const cent = distinct.slice(0, k).map((d) => Uint16Array.from(d.w));   // seed: the most common tiles
    const near = new Int32Array(distinct.length);
    const assign = () => {
        let err = 0;
        for (let i = 0; i < distinct.length; i++) {
            const w = distinct[i].w; let best = 1e9, bi = 0;
            for (let c = 0; c < k; c++) {
                const cw = cent[c]; let d = 0;
                for (let j = 0; j < WPT && d < best; j++) d += POP[w[j] ^ cw[j]];
                if (d < best) { best = d; bi = c; if (d === 0) break; }
            }
            near[i] = bi; err += best * distinct[i].n;
        }
        return err;
    };
    let err = assign();
    for (let it = 0; it < opt.iter; it++) {
        const votes = Array.from({ length: k }, () => new Float64Array(WPT * 16)), wsum = new Float64Array(k);
        for (let i = 0; i < distinct.length; i++) {
            const c = near[i], w = distinct[i].w, n = distinct[i].n, v = votes[c];
            wsum[c] += n;
            for (let j = 0; j < WPT; j++) { const x = w[j]; if (x) for (let b = 0; b < 16; b++) if (x & (1 << b)) v[j * 16 + b] += n; }
        }
        for (let c = 0; c < k; c++) {
            if (!wsum[c]) continue;                           // empty cluster: keep its tile
            const v = votes[c], cw = cent[c];
            for (let j = 0; j < WPT; j++) { let x = 0; for (let b = 0; b < 16; b++) if (v[j * 16 + b] * 2 > wsum[c]) x |= 1 << b; cw[j] = x; }
        }
        const e2 = assign();
        if (e2 >= err) { err = e2; break; }
        err = e2;
    }
    while (cent.length < K) cent.push(new Uint16Array(WPT));  // pad to K (unused)
    return { cent, near };
}

// --- encode -----------------------------------------------------------------------------------------------
const refs = data.frames.map((f) => raster(f.ref.map((r) => r.pts)));
const tiles = refs.map(cut);
const bytes = [];
const w16 = (x) => bytes.push((x >> 8) & 255, x & 255);
for (const c of 'TVQ1') bytes.push(c.charCodeAt(0));
w16(nFrames); w16(hold); bytes.push(T, COLS, TROWS, 0); w16(TOP); w16(K); w16(opt.chunk);
const report = [], decoded = [];                              // decoded: per frame NT tile patterns (what is on screen)
let screen = Array.from({ length: NT }, () => new Uint16Array(WPT)), uniqueSum = 0, bookBytes = 0;
for (let c0 = 0; c0 < nFrames; c0 += opt.chunk) {
    const c1 = Math.min(nFrames, c0 + opt.chunk), map = new Map();
    for (let f = c0; f < c1; f++) for (let i = 0; i < NT; i++) {
        const kk = keyOf(tiles[f], i * WPT); const d = map.get(kk);
        if (d) d.n++; else map.set(kk, { w: tiles[f].slice(i * WPT, i * WPT + WPT), n: 1 });
    }
    const distinct = [...map.values()];
    uniqueSum += distinct.length;
    const { cent, near } = codebook(distinct);
    const idxOf = new Map(distinct.map((d, i) => [keyOf(d.w, 0), near[i]]));
    const at = bytes.length;
    for (const cw of cent) {
        if (T === 16) for (const x of cw) w16(x);
        else for (const x of cw) bytes.push(x >> 8, x & 255);
    }
    bookBytes += bytes.length - at;
    for (let f = c0; f < c1; f++) {
        const bits = new Uint8Array((NT + 7) >> 3), idx = [], now = [];
        let changed = 0;
        for (let i = 0; i < NT; i++) {
            const ci = idxOf.get(keyOf(tiles[f], i * WPT)), cw = cent[ci];
            let same = true;
            for (let j = 0; j < WPT; j++) if (screen[i][j] !== cw[j]) { same = false; break; }
            if (!same) { bits[i >> 3] |= 0x80 >> (i & 7); idx.push(ci); changed++; screen[i] = cw; }
            now.push(screen[i]);
        }
        const fb = [...bits];
        for (const ci of idx) if (K <= 256) fb.push(ci); else fb.push(ci >> 8, ci & 255);
        w16(fb.length); bytes.push(...fb);
        decoded.push(now);
        // wrong pixels against the full outline
        let diff = 0, area = 0;
        for (let i = 0; i < NT; i++) {
            const tx = i % COLS, ty = (i / COLS) | 0, cw = now[i];
            for (let y = 0; y < T; y++) {
                const row = T === 16 ? cw[y] : ((y & 1) ? cw[y >> 1] & 255 : cw[y >> 1] >> 8);
                for (let x = 0; x < T; x++) {
                    const want = pix(refs[f], tx * T + x, TOP + ty * T + y), got = (row >> (T - 1 - x)) & 1;
                    diff += want ^ got; area += want;
                }
            }
        }
        report.push({ f, changed, bytes: fb.length + 2, diff, area });
    }
}
const out = Uint8Array.from(bytes);
writeFileSync(outFile, out);

// --- round trip: decode the file the way the page does and compare with what the encoder put on screen -------
{
    let p = 18; const rw = () => { const v = (out[p] << 8) | out[p + 1]; p += 2; return v; };
    const scr = Array.from({ length: NT }, () => new Uint16Array(WPT));
    let book = null;
    for (let f = 0; f < nFrames; f++) {
        if (f % opt.chunk === 0) {
            book = [];
            for (let c = 0; c < K; c++) {
                const cw = new Uint16Array(WPT);
                for (let j = 0; j < WPT; j++) cw[j] = T === 16 ? rw() : (out[p++] << 8) | out[p++];
                book.push(cw);
            }
        }
        const len = rw(), end = p + len, bits = out.subarray(p, p + ((NT + 7) >> 3));
        p += (NT + 7) >> 3;
        for (let i = 0; i < NT; i++) if (bits[i >> 3] & (0x80 >> (i & 7))) scr[i] = book[K <= 256 ? out[p++] : rw()];
        if (p !== end) throw new Error('round trip: frame ' + f + ' length mismatch');
        for (let i = 0; i < NT; i++) for (let j = 0; j < WPT; j++) if (scr[i][j] !== decoded[f][i][j]) throw new Error('round trip failed at frame ' + f);
    }
}

const fps = 50 / hold, secs = nFrames / fps, ch = report.map((r) => r.changed);
const pct = (r) => r.area ? r.diff / r.area * 100 : 0;
const worst = [...report].sort((a, b) => b.diff - a.diff)[0];
const lines = [
    'TVQ1 ' + outFile + ': ' + nFrames + ' frames @ ' + fps.toFixed(1) + ' fps, tiles ' + T + 'x' + T + ' (' + COLS + ' x ' + TROWS + '), codebook ' + K + ' per ' + opt.chunk + ' frames',
    'size ' + (out.length / 1024).toFixed(1) + ' KB, ' + (out.length / 1024 / secs).toFixed(1) + ' KB/s (codebooks ' + (bookBytes / 1024).toFixed(1) + ' KB, frames ' + ((out.length - bookBytes - 18) / 1024).toFixed(1) + ' KB)',
    'changed tiles per frame avg ' + (ch.reduce((a, b) => a + b, 0) / nFrames).toFixed(0) + ', max ' + Math.max(...ch) + ' (of ' + NT + ')',
    'distinct tiles per chunk avg ' + (uniqueSum / Math.ceil(nFrames / opt.chunk)).toFixed(0),
    'pixel error vs the full outline: avg ' + (report.reduce((a, r) => a + r.diff, 0) / nFrames).toFixed(0) + ' px (' +
        (report.reduce((a, r) => a + pct(r), 0) / nFrames).toFixed(2) + '% of the shape), worst ' + worst.diff + ' px (frame ' + worst.f + ')',
];
console.log(lines.join('\n'));
writeFileSync(outFile + '.txt', lines.join('\n') + '\n\nframe changed_tiles bytes pixels_wrong shape_pixels\n' +
    report.map((r) => [r.f, r.changed, r.bytes, r.diff, r.area].join(' ')).join('\n') + '\n');
