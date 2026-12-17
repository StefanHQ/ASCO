// Frame-delta size estimate for a tracked line list (mask2lines --track): how small could a delta stream get?
// What: codes every frame against the last one with a sketch format (below) and prints its size next to VPK1.
// Why:  to decide whether a delta format (VPK2) is worth building, before writing decoders for it.
// How:  node deltaest.mjs tracked.json
//
// Sketch format (sizes only, nothing is written):
//   frame: word bytes, byte rings
//   ring that continues an outline of the last frame: byte source ring, then ops over the source ring's
//   vertices, in order, and an end byte. Op byte = 2-bit type + 6-bit count (runs of up to 63):
//     keep n   vertices unchanged                         (no payload)
//     move n   vertices moved: n steps of 1 byte (dx, dy in -8..7) or 3 bytes ($88, dx, dy)
//     drop n   vertices gone                              (no payload)
//     insert n new vertices: n VPK1 steps from the vertex before (the first one absolute when it opens the ring)
//   new ring: byte $ff, then the ring as in VPK1 (count, first vertex, steps)
import { readFileSync } from 'node:fs';

const RY0 = 38;
const file = process.argv[2];
if (!file) { console.error('usage: node deltaest.mjs tracked.json'); process.exit(1); }
const data = JSON.parse(readFileSync(file, 'utf8'));
if (!data.frames[0].ids) { console.error('no "ids" in this file: trace it with mask2lines --track R'); process.exit(1); }

function rings(lines, ids) {                                  // one ring per ids entry: n vertices = n lines
    const out = []; let at = 0;
    for (const r of ids) { out.push(lines.slice(at, at + r.length).map((l) => [l[0], l[1]])); at += r.length; }
    if (at !== lines.length) throw new Error('ids do not match the lines');
    return out;
}
const step = (a, b) => {                                      // VPK1 step cost between two vertices
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (dx >= -8 && dx <= 7 && dy >= -8 && dy <= 7) return 1;
    return Math.abs(dx) <= 127 && Math.abs(dy) <= 127 ? 3 : 6;
};
const vpk1Ring = (r) => (r.length < 128 ? 1 : 2) + 3 + r.slice(1).reduce((s, p, i) => s + step(r[i], p), 0);

let vpk1 = 8, delta = 8, keyBytes = 0;
const tally = { keep: 0, move: 0, drop: 0, insert: 0, newRings: 0, contRings: 0 };
let prev = null;
for (const fr of data.frames) {
    const rs = rings(fr.lines, fr.ids).map((r, n) => r.map((p, j) => ({ x: p[0], y: p[1], id: fr.ids[n][j] })));
    const plain = 3 + rs.reduce((s, r) => s + vpk1Ring(r.map((v) => [v.x, v.y])), 0);
    vpk1 += plain;
    if (!prev) { delta += plain; keyBytes += plain; prev = rs; continue; }
    const where = new Map();                                  // id -> [old ring, index]
    prev.forEach((r, n) => r.forEach((v, j) => where.set(v.id, [n, j])));
    let bytes = 3;
    for (const r of rs) {
        const votes = new Map();
        for (const v of r) { const w = where.get(v.id); if (w) votes.set(w[0], (votes.get(w[0]) || 0) + 1); }
        let src = -1, best = 0;
        for (const [n, c] of votes) if (c > best) { best = c; src = n; }
        if (src < 0) { bytes += 1 + vpk1Ring(r.map((v) => [v.x, v.y])); tally.newRings++; tally.insert += r.length; continue; }
        tally.contRings++;
        const old = prev[src];
        // start at the carried-over vertex with the lowest old index, so old indices run upwards
        let start = 0, low = Infinity;
        r.forEach((v, j) => { const w = where.get(v.id); if (w && w[0] === src && w[1] < low) { low = w[1]; start = j; } });
        const seq = r.slice(start).concat(r.slice(0, start));
        const ops = [];                                       // [type, payload bytes]
        let j = 0, last = null;
        for (const v of seq) {
            const w = where.get(v.id);
            if (w && w[0] === src && w[1] >= j) {
                if (w[1] > j) { ops.push(['drop', 0, w[1] - j]); tally.drop += w[1] - j; }
                const o = old[w[1]];
                if (o.x === v.x && o.y === v.y) { ops.push(['keep', 0, 1]); tally.keep++; }
                else { ops.push(['move', step([o.x, o.y], [v.x, v.y]), 1]); tally.move++; }
                j = w[1] + 1;
            } else {
                ops.push(['insert', last ? step([last.x, last.y], [v.x, v.y]) : 3, 1]); tally.insert++;
            }
            last = v;
        }
        // runs: same op type merges, at most 63 a run
        let runs = 0, run = null, len = 0;
        for (const op of ops) { if (op[0] !== run || len >= 63) { runs++; run = op[0]; len = 0; } len += op[2]; bytes += op[1]; }
        bytes += 1 + runs + 1;                                // source ring, op bytes, end
    }
    delta += bytes;
    prev = rs;
}
const n = data.frames.length, fps = 50 / (data.hold ?? 2), secs = n / fps;
const tot = tally.keep + tally.move + tally.insert;
console.log(file + ': ' + n + ' frames');
console.log('VPK1        ' + (vpk1 / 1024).toFixed(1) + ' KB (' + (vpk1 / 1024 / secs).toFixed(1) + ' KB/s)');
console.log('delta est.  ' + (delta / 1024).toFixed(1) + ' KB (' + (delta / 1024 / secs).toFixed(1) + ' KB/s), ' + (delta / vpk1 * 100).toFixed(0) + '% of VPK1 (first frame ' + keyBytes + ' B, no other key frames)');
console.log('vertices: kept ' + (tally.keep / tot * 100).toFixed(0) + '%, moved ' + (tally.move / tot * 100).toFixed(0) + '%, new ' + (tally.insert / tot * 100).toFixed(0) +
    '%; dropped ' + tally.drop + '; rings continued ' + tally.contRings + ', new ' + tally.newRings);
