// Makes the test animation: a wobbling blob with a small hole that orbits inside (XOR fill shows the hole).
// What: 48 SVG frames of polygons. Why: test the SVG -> line list -> player path. How: node make-test-svgs.mjs <out folder>
import { mkdirSync, writeFileSync } from 'node:fs';
const out = process.argv[2] ?? 'vectorplayer/data/test-frames';
const N = 48;
mkdirSync(out, { recursive: true });
const ring = (cx, cy, r0, wob, ph, n) => {
    const pts = [];
    for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        const r = r0 + wob * (0.65 * Math.sin(3 * a + ph) + 0.35 * Math.sin(5 * a - 2 * ph));
        pts.push((cx + r * Math.cos(a)).toFixed(2) + ',' + (cy + r * Math.sin(a)).toFixed(2));
    }
    return pts.join(' ');
};
for (let f = 0; f < N; f++) {
    const ph = (2 * Math.PI * f) / N;
    const hole = ring(100 + 14 * Math.cos(ph), 100 + 11 * Math.sin(ph), 16, 3, -ph, 12);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">\n' +
        '<polygon points="' + ring(100, 100, 66, 20, ph, 40) + '"/>\n' +
        '<polygon points="' + hole + '"/>\n</svg>\n';
    writeFileSync(out + '/frame_' + String(f).padStart(3, '0') + '.svg', svg);
}
console.log('wrote', N, 'frames to', out);
