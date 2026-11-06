import type { Scene } from '../api/scene';
import { SceneAPI } from '../api/api';
import { rgb } from '../core/color';
import { ballShade, clamp, lerp, spriteBall } from './util';

const NP = 4; // bitplanes, interleaved
const ROW = 40 * NP; // bytes per interleaved screen line

export const bobs = (): Scene => {
  let bg = 0, gfx = 0, mask = 0, nullSpr = 0;
  let buf: number[] = [];
  let dirty: number[][] = [[], []];
  const spr: number[] = [];
  return {
    id: 'bobs',
    name: 'Bobs & sprites',
    desc: 'Blitter cookie-cut bobs (minterm $CA) on a 4-plane interleaved screen, double-buffered with dirty-rectangle restore. Sprites above 8 are virtual: they only exist in god mode.',
    controls: [
      { type: 'range', id: 'bobs', label: 'Blitter bobs', min: 0, max: 300, step: 1, flag: (v) => (v > 40 ? 'Likely too many for an A500' : '') },
      { type: 'range', id: 'sprites', label: 'Sprites', min: 0, max: 32, step: 1, flag: (v) => (v > 8 ? `${v - 8} virtual sprites (OCS has 8)` : '') },
    ],
    params: { bobs: 16, sprites: 8 },
    init(api) {
      const m = api.m, W = 320, H = 256, ch = new Uint8Array(W * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const d = Math.abs(x - 160) + Math.abs(y - 128) * 1.25;
          ch[y * W + x] = (Math.floor(d / 14) % 7) + 1;
        }
      bg = api.alloc('background (interleaved)', ROW * H);
      api.planar(ch, W, H, NP, bg, true);
      buf = [api.alloc('screen A', ROW * H), api.alloc('screen B', ROW * H)];
      for (const b of buf) m.mem.copyWithin(b, bg, bg + ROW * H);
      // bob graphics + mask: 3 words wide (last word empty, room for shifting)
      const g = new Uint8Array(48 * 16), mk = new Uint8Array(48 * 16);
      for (let r = 0; r < 16; r++)
        for (let c = 0; c < 16; c++) {
          const s = ballShade(c, r);
          if (s >= 0) { g[r * 48 + c] = 8 + Math.min(7, Math.floor(s * 8)); mk[r * 48 + c] = 15; }
        }
      gfx = api.alloc('bob graphics', 6 * NP * 16);
      mask = api.alloc('bob mask', 6 * NP * 16);
      api.planar(g, 48, 16, NP, gfx, true);
      api.planar(mk, 48, 16, NP, mask, true);
      dirty = [[], []];
      for (let n = 0; n < 32; n++) { const a = api.alloc(`sprite ${n}`, 72); spriteBall(api, a); spr.push(a); }
      nullSpr = api.alloc('empty sprite', 4);
      const bgc = [0, 0x112, 0x123, 0x134, 0x145, 0x134, 0x123, 0x112];
      for (let i = 0; i < 8; i++) api.w(0x180 + i * 2, bgc[i]);
      for (let i = 0; i < 8; i++) { const l = i / 7; api.w(0x190 + i * 2, rgb(lerp(4, 15, l), lerp(1, 13, l * l), lerp(1, 8, l * l * l))); }
      const sc = [[0x26a, 0x4ae, 0xcef], [0x2a4, 0x6e8, 0xdfd], [0x828, 0xc6c, 0xfcf], [0x862, 0xca4, 0xfe8]];
      for (let p = 0; p < 4; p++) for (let k = 0; k < 3; k++) api.w(0x1a2 + p * 8 + k * 2, sc[p][k]);
      const cop = api.copper('copper list', 4);
      cop.end();
      api.setPtr('COP1LCH', cop.addr);
      api.screen(0x4200, { mod1: ROW - 40, mod2: ROW - 40 });
    },
    frame(api, t) {
      const b = t & 1, dst = buf[b];
      // restore what the bobs drew two frames ago in this buffer
      for (const off of dirty[b]) api.blit({ con0: 0x09f0, a: bg + off, d: dst + off, amod: 34, dmod: 34, w: 3, h: 16 * NP });
      const nd: number[] = [];
      const n = this.params.bobs as number;
      for (let i = 0; i < n; i++) {
        const x = Math.round(152 + 150 * Math.sin(t * 0.021 * (1 + (i % 7) * 0.09) + i * 0.71));
        const y = Math.round(120 + 118 * Math.sin(t * 0.017 * (1 + (i % 5) * 0.11) + i * 1.37));
        const cx = clamp(x, 0, 302), cy = clamp(y, 0, 239), off = cy * ROW + (cx >> 4) * 2, sh = cx & 15;
        // cookie cut: D = (A & B) | (~A & C)  →  minterm $CA
        api.blit({ con0: (sh << 12) | 0x0fca, con1: sh << 12, a: mask, b: gfx, c: dst + off, d: dst + off, amod: 0, bmod: 0, cmod: 34, dmod: 34, w: 3, h: 16 * NP });
        nd.push(off);
        api.cpu(60);
      }
      dirty[b] = nd;
      for (let p = 0; p < NP; p++) api.setPtr(0xe0 + p * 4, dst + p * 40);
      const ns = this.params.sprites as number;
      for (let k = 0; k < 32; k++) {
        if (k < ns) {
          const ph = t * 0.025 + k * 0.41;
          const x = Math.round(152 + 140 * Math.cos(ph * 1.3)), y = Math.round(120 + 105 * Math.sin(ph));
          const [pos, ctl] = SceneAPI.sprCtl(x, y, 16);
          api.poke(spr[k], pos);
          api.poke(spr[k] + 2, ctl);
          api.spritePtr(k, spr[k]);
          api.cpu(40);
        } else if (k < 8) api.spritePtr(k, nullSpr);
        else api.m.ext[k] = 0;
      }
    },
  };
};
