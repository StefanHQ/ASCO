// SVG frames -> per-frame line list (JSON "mask-lines" v1).
// What: reads polygon / polyline / path (M L H V Z, absolute and relative) from each SVG, one file = one frame.
// Why: the first source for the mask player; later sources (traced, keyed) write the same JSON.
// How: node svg2lines.mjs out.json frame_000.svg frame_001.svg ...
// Maps each viewBox into the player's region (x 0..319, y 38..217 of the 320x256 plane: 320x180, 16:9), aspect kept, centred.
// JSON: { format, version, plane:[320,256], frames:[ { lines:[[x1,y1,x2,y2]...] (ints), ref:[ [[x,y]...closed? ] ] (floats, the original outlines) } ] }
import { readFileSync, writeFileSync } from 'node:fs';
const RX0 = 0, RY0 = 38, RW = 320, RH = 180;
const [out, ...files] = process.argv.slice(2);
if (!out || files.length === 0) { console.error('usage: node svg2lines.mjs out.json frame.svg ...'); process.exit(1); }

const nums = (s) => (s.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);

function shapesOf(svg, file) {
    const shapes = [];                                       // { pts:[[x,y]], closed }
    if (/\btransform\s*=/.test(svg)) throw new Error(file + ': transform attributes are not supported');
    for (const m of svg.matchAll(/<(polygon|polyline)\b[^>]*\bpoints\s*=\s*"([^"]*)"/g)) {
        const v = nums(m[2]); const pts = [];
        for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
        shapes.push({ pts, closed: m[1] === 'polygon' });
    }
    for (const m of svg.matchAll(/<path\b[^>]*\bd\s*=\s*"([^"]*)"/g)) {
        let cur = null, x = 0, y = 0, sx = 0, sy = 0;
        const flush = (closed) => { if (cur && cur.pts.length > 1) { cur.closed = closed; shapes.push(cur); } cur = null; };
        for (const c of m[1].matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
            const cmd = c[1], v = nums(c[2]), rel = cmd === cmd.toLowerCase();
            const up = cmd.toUpperCase();
            if (!'MLHVZ'.includes(up)) throw new Error(file + ': path command ' + cmd + ' is not supported (only M L H V Z); convert curves to polylines first');
            if (up === 'Z') { flush(true); x = sx; y = sy; continue; }
            if (up === 'M') {
                flush(false);
                for (let i = 0; i + 1 < v.length; i += 2) {
                    x = rel ? x + v[i] : v[i]; y = rel ? y + v[i + 1] : v[i + 1];
                    if (i === 0) { sx = x; sy = y; cur = { pts: [], closed: false }; }
                    cur.pts.push([x, y]);
                }
            } else {
                if (!cur) { cur = { pts: [[x, y]], closed: false }; sx = x; sy = y; }
                if (up === 'L') for (let i = 0; i + 1 < v.length; i += 2) { x = rel ? x + v[i] : v[i]; y = rel ? y + v[i + 1] : v[i + 1]; cur.pts.push([x, y]); }
                if (up === 'H') for (const a of v) { x = rel ? x + a : a; cur.pts.push([x, y]); }
                if (up === 'V') for (const a of v) { y = rel ? y + a : a; cur.pts.push([x, y]); }
            }
        }
        flush(false);
    }
    return shapes;
}

const frames = [];
for (const file of files) {
    const svg = readFileSync(file, 'utf8');
    const vb = /viewBox\s*=\s*"([^"]*)"/.exec(svg);
    const [vx, vy, vw, vh] = vb ? nums(vb[1]) : [0, 0, Number(/width="([\d.]+)/.exec(svg)?.[1]), Number(/height="([\d.]+)/.exec(svg)?.[1])];
    if (!(vw > 0 && vh > 0)) throw new Error(file + ': no viewBox or width/height');
    const k = Math.min(RW / vw, RH / vh);
    const ox = RX0 + (RW - vw * k) / 2 - vx * k, oy = RY0 + (RH - vh * k) / 2 - vy * k;
    const map = ([px, py]) => [px * k + ox, py * k + oy];
    const lines = [], ref = [];
    for (const s of shapesOf(svg, file)) {
        const pts = s.pts.map(map);
        ref.push({ closed: s.closed, pts: pts.map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]) });
        const q = pts.map(([a, b]) => [Math.round(a), Math.round(b)]);
        const n = s.closed ? q.length : q.length - 1;
        for (let i = 0; i < n; i++) {
            const a = q[i], b = q[(i + 1) % q.length];
            if (a[0] !== b[0] || a[1] !== b[1]) lines.push([a[0], a[1], b[0], b[1]]);
        }
    }
    frames.push({ lines, ref });
}
writeFileSync(out, JSON.stringify({ format: 'mask-lines', version: 1, plane: [320, 256], frames }) + '\n');
const counts = frames.map((f) => f.lines.length);
console.log('wrote', out, '|', frames.length, 'frames | lines per frame min', Math.min(...counts), 'max', Math.max(...counts));
