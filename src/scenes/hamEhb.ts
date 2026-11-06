import type { Scene } from '../api/scene';
import { rgb } from '../core/color';
import { BAYER, cdist, clamp, lerp, medianCut, nearest } from './util';

function sunset(x: number, y: number, refl = false): [number, number, number] {
  const hz = 150;
  let r: number, g: number, b: number;
  if (y < hz || refl) {
    const t = clamp(y / hz, 0, 1);
    r = lerp(2, 15, t * t); g = lerp(0.5, 8.5, t * t * t); b = lerp(7, 4, t);
    const d = Math.hypot(x - 212, y - 112);
    if (d < 30 && !refl) { r = 15; g = lerp(15, 10.5, d / 30); b = lerp(11, 3, d / 30); }
    else { const gl = Math.max(0, 1 - Math.max(0, d - 30) / 95); r += gl * 3; g += gl * 3.5; b += gl; }
    const m1 = 112 + 16 * Math.sin(x * 0.027) + 9 * Math.sin(x * 0.071 + 1) + 4 * Math.sin(x * 0.19);
    if (y > m1) { const k = (y - m1) / 40; r = lerp(6, 3, k); g = lerp(2.2, 1.2, k); b = lerp(7, 5, k); }
    const m2 = 132 + 9 * Math.sin(x * 0.043 + 2) + 5 * Math.sin(x * 0.13) + 2 * Math.sin(x * 0.4);
    if (y > m2) { r = 2.2; g = 1; b = 3.6; }
  } else {
    const dy = y - hz, ry = hz - dy * 1.05 - 1, rip = Math.sin(y * 0.9) * dy * 0.06 + Math.sin(y * 0.37 + x * 0.02) * 2;
    const c = sunset(clamp(x + rip, 0, 319), clamp(ry, 0, hz - 1), true);
    const dk = 1 - dy / 180;
    r = c[0] * dk * 0.85; g = c[1] * dk * 0.85; b = c[2] * dk * 0.9 + 0.6;
  }
  return [clamp(r, 0, 15), clamp(g, 0, 15), clamp(b, 0, 15)];
}

interface ModeData { addr: number; planes: number; con0: number; pal: number[]; uniq: number }

export const hamEhb = (): Scene => {
  const modes: Record<string, ModeData> = {};
  return {
    id: 'ham',
    name: 'HAM & EHB',
    desc: 'One picture, three hardware modes. 5 planes = 32 colours. Extra Half-Brite = 6 planes, 64 colours (32 + half-bright copies). HAM6 = hold-and-modify, up to 4096 colours with colour fringing.',
    controls: [{ type: 'seg', id: 'mode', label: 'Mode', options: [['pal', '32 colours'], ['ehb', 'EHB 64'], ['ham', 'HAM6']] }],
    params: { mode: 'ham' },
    init(api) {
      const W = 320, H = 256, img = new Float32Array(W * H * 3);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) img.set(sunset(x, y), (y * W + x) * 3);
      const hist = (fn: (r: number, g: number, b: number) => number) => {
        const h = new Map<number, number>();
        for (let i = 0; i < W * H; i++) { const c = fn(img[i * 3], img[i * 3 + 1], img[i * 3 + 2]); h.set(c, (h.get(c) || 0) + 1); }
        return h;
      };
      const dith = (x: number, y: number) => (BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.47) * 1.1;

      { // 32 colours, ordered dither
        const pal = medianCut(hist(rgb), 32), ch = new Uint8Array(W * H), seen = new Set<number>();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x, d = dith(x, y);
          ch[i] = nearest(pal, img[i * 3] + d, img[i * 3 + 1] + d, img[i * 3 + 2] + d);
          seen.add(pal[ch[i]]);
        }
        const a = api.alloc('picture · 32 col (5 planes)', 40 * H * 5);
        api.planar(ch, W, H, 5, a);
        modes.pal = { addr: a, planes: 5, con0: 0x5200, pal, uniq: seen.size };
      }
      { // EHB: palette built from colours that survive halving
        const base = medianCut(hist((r, g, b) => {
          const c = rgb(r, g, b), mx = Math.max(c >> 8, (c >> 4) & 15, c & 15);
          return mx <= 7 ? (c & 0x777) << 1 : c;
        }), 32);
        const full = base.concat(base.map((c) => (c >> 1) & 0x777)), ch = new Uint8Array(W * H), seen = new Set<number>();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x, d = dith(x, y);
          ch[i] = nearest(full, img[i * 3] + d, img[i * 3 + 1] + d, img[i * 3 + 2] + d);
          seen.add(full[ch[i]]);
        }
        const a = api.alloc('picture · EHB (6 planes)', 40 * H * 6);
        api.planar(ch, W, H, 6, a);
        modes.ehb = { addr: a, planes: 6, con0: 0x6200, pal: base, uniq: seen.size };
      }
      { // HAM6: greedy per-pixel choice between palette and modify-R/G/B
        const pal = medianCut(hist(rgb), 16), ch = new Uint8Array(W * H), seen = new Set<number>();
        for (let y = 0; y < H; y++) {
          let prev = pal[0];
          for (let x = 0; x < W; x++) {
            const i = y * W + x, dd = dith(x, y);
            const r = clamp(Math.round(img[i * 3] + dd), 0, 15), g = clamp(Math.round(img[i * 3 + 1] + dd), 0, 15), b = clamp(Math.round(img[i * 3 + 2] + dd), 0, 15);
            let bc = 0, bd = 1e9, bout = prev;
            for (let k = 0; k < 16; k++) { const d = cdist(pal[k], r, g, b); if (d < bd) { bd = d; bc = k; bout = pal[k]; } }
            const mb = (prev & 0xff0) | b, mr = (prev & 0x0ff) | (r << 8), mg = (prev & 0xf0f) | (g << 4);
            let d = cdist(mb, r, g, b); if (d < bd) { bd = d; bc = 0x10 | b; bout = mb; }
            d = cdist(mr, r, g, b); if (d < bd) { bd = d; bc = 0x20 | r; bout = mr; }
            d = cdist(mg, r, g, b); if (d < bd) { bd = d; bc = 0x30 | g; bout = mg; }
            ch[i] = bc; prev = bout; seen.add(bout);
          }
        }
        const a = api.alloc('picture · HAM6 (6 planes)', 40 * H * 6);
        api.planar(ch, W, H, 6, a);
        modes.ham = { addr: a, planes: 6, con0: 0x6a00, pal, uniq: seen.size };
      }
      api.screen(0x6a00);
      const cop = api.copper('copper list', 4);
      cop.end();
      api.setPtr('COP1LCH', cop.addr);
    },
    frame(api) {
      const md = modes[this.params.mode as string];
      api.w('BPLCON0', md.con0);
      for (let p = 0; p < md.planes; p++) api.setPtr(0xe0 + p * 4, md.addr + p * 40 * 256);
      for (let i = 0; i < 32; i++) api.w(0x180 + i * 2, md.pal[i] ?? 0);
      this.note = `${md.uniq.toLocaleString()} unique colours on screen`;
    },
  };
};
