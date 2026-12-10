// Run: npx esbuild amigo/tools/checks/scroller-model.ts --bundle --platform=node --outfile=build/scroller-model.js && node build/scroller-model.js
// Simulates the hardware on the scroller's copper writes (fetch 21 words from the pointer, fine scroll, modulo)
// and compares the screen with lineSource's picture, for many states.
import { scrollLayout, scrollFrame, scrollChunky, lineSources, SCROLL_BASE, FETCH_BYTES } from '../../src/scroller';
import { REG } from '../../src/amigo';
const W = 70, H = 45;
const px = new Uint8Array(W * H); for (let i = 0; i < px.length; i++) px[i] = 1 + (i * 7 + (i / W | 0) * 3) % 15;
let bad = 0, runs = 0, maxCop = 0;
const states = [];
for (const x of [-100, -37, -1, 0, 3, 15, 16, 17, 100, 290, 330]) for (const y of [-60, -10, 0, 7, 100, 250])
  for (const sy of [100, 37, 50, 150, 300]) for (const skew of [0, 10, -25, 45, 70]) states.push({ x, y, sy, skew, vis: true });
// layout over all states
let cmin = 0, cmax = 0;
for (const s of states) for (let L = 0; L < 256; L++) { const r = lineSources(s, W, H)[L]; if (r.row >= 0) { cmin = Math.min(cmin, r.col); cmax = Math.max(cmax, r.col); } }
const lay = scrollLayout(W, H, 1, cmin, cmax);
const buf = scrollChunky(lay, px), BW = lay.rowBytes * 8;
for (const s of states) {
  const f = scrollFrame(lay, SCROLL_BASE, s);
  maxCop = Math.max(maxCop, f.top.length + f.lines.reduce((n, l) => n + 1 + l.moves.length, 0));
  const reg = new Map<number, number>();
  const apply = (m: [number, number][]) => { for (const [r, v] of m) reg.set(r, v); };
  apply(f.top);
  let ptr = ((reg.get(REG.BPL1PTH)! << 16) | reg.get(REG.BPL1PTH + 2)!) - SCROLL_BASE;
  const byLine = new Map(f.lines.map(l => [l.y, l.moves])), srcs = lineSources(s, W, H);
  for (let L = 0; L < 256; L++) {
    const m = byLine.get(L);
    if (m) { apply(m); if (m.some(([r]) => r === REG.BPL1PTH)) ptr = ((reg.get(REG.BPL1PTH)! << 16) | reg.get(REG.BPL1PTH + 2)!) - SCROLL_BASE; }
    const d = reg.get(REG.BPLCON1)! & 15;
    const src = srcs[L];
    for (let x = 0; x < 320; x++) {
      const b = x + 16 - d;                           // bit in the fetched stream
      const off = ptr * 8 + b;                        // buffer bit
      const got = off < 0 || off >= buf.length ? -1 : buf[off];
      const want = src.row < 0 ? 0 : (src.col + x >= 0 && src.col + x < W ? px[src.row * W + src.col + x] : 0);
      if (got !== want) { bad++; if (bad < 5) console.log('diff', JSON.stringify(s), L, x, got, want); break; }
    }
    const mod = (reg.get(REG.BPL1MOD)! << 16) >> 16;
    ptr += FETCH_BYTES + mod;
  }
  runs++;
}
console.log(`${runs} states, ${bad} wrong lines, buffer ${lay.bytes} B (${lay.rowBytes}x${lay.rows}), max copper ${maxCop}`);
