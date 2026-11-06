import type { Scene } from '../api/scene';
import { SceneAPI } from '../api/api';
import { rgb } from '../core/color';
import { lerp, spriteBall } from './util';

export const dualPlayfield = (): Scene => {
  let pf1 = 0, pf2 = 0, s1 = 0, s2 = 0;
  const spr: number[] = [];
  return {
    id: 'dpf',
    name: 'Dual playfield',
    desc: 'Two independent 3-plane playfields: odd planes = foreground, even planes = background. Each scrolls at its own speed. 8 hardware sprites fly on top, copper paints the sky.',
    controls: [
      { type: 'toggle', id: 'pf2pri', label: 'Background playfield in front' },
      { type: 'toggle', id: 'sprBehind', label: 'Sprites behind foreground' },
      { type: 'range', id: 'speed', label: 'Foreground scroll speed', min: 0, max: 8, step: 1 },
    ],
    params: { pf2pri: false, sprBehind: false, speed: 2 },
    init(api) {
      const W = 704, H = 256, P = 320, TAU = Math.PI * 2, c1 = new Uint8Array(W * H), c2 = new Uint8Array(W * H);
      const hash = (x: number, y: number) => {
        let h = (x * 374761393 + y * 668265263) >>> 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
        return (h & 0xffff) / 65536;
      };
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const xx = x % P, a = (xx / P) * TAU, i = y * W + x;
          // background: three mountain ranges + stars
          let v = 0;
          const far = 128 + 16 * Math.sin(a * 2) + 9 * Math.sin(a * 5 + 1) + 4 * Math.sin(a * 11 + 2);
          const mid = 158 + 13 * Math.sin(a * 3 + 0.5) + 6 * Math.sin(a * 7);
          const near = 188 + 10 * Math.sin(a * 4 + 2) + 4 * Math.sin(a * 9 + 1);
          if (y > near) v = y > near + 3 ? 3 : 6;
          else if (y > mid) v = y > mid + 2 ? 2 : 5;
          else if (y > far) v = y > far + 2 ? 1 : 4;
          else if (hash(xx, y) < 0.006) v = 7;
          c2[i] = v;
          // foreground: brick floor, pillars, a ledge
          let f = 0;
          if (y >= 216) {
            const by = (y - 216) >> 3, bx = (xx + (by & 1) * 8) >> 4;
            f = ((y - 216) & 7) === 0 || ((xx + (by & 1) * 8) & 15) === 0 ? 1 : (bx + by) & 1 ? 2 : 3;
          }
          if (y === 215 || y === 214) f = 4;
          for (const c of [40, 200])
            if (xx >= c && xx < c + 32 && y >= 118 && y < 214) {
              const cx = xx - c;
              f = y < 130 ? 7 : cx < 6 ? 6 : cx < 22 ? 5 : 4;
              if (y >= 126 && y < 130) f = 6;
            }
          if (xx >= 104 && xx < 160 && y >= 160 && y < 170) f = y === 160 ? 7 : 5;
          c1[i] = f;
        }
      pf1 = api.alloc('foreground (3 planes)', 88 * H * 3);
      pf2 = api.alloc('background (3 planes)', 88 * H * 3);
      api.planar(c1, W, H, 3, pf1);
      api.planar(c2, W, H, 3, pf2);
      for (let n = 0; n < 8; n++) { const a = api.alloc(`sprite ${n}`, 72); spriteBall(api, a); spr.push(a); }
      const cop = api.copper('copper list (sky)', 80);
      for (let i = 0; i < 32; i++) {
        cop.wait(0x2c + i * 8, 0x07);
        const t = i / 31;
        cop.move('COLOR00', rgb(lerp(1, 12, t * t), lerp(1, 4, t), lerp(5, 9, t)));
      }
      cop.end();
      api.setPtr('COP1LCH', cop.addr);
      api.screen(0x6600, { ddfs: 0x30, ddfe: 0xd0, mod1: 88 - 42, mod2: 88 - 42 });
      const pf1c = [0, 0x532, 0x643, 0x754, 0x865, 0xa87, 0xca9, 0xfdb];
      const pf2c = [0, 0x324, 0x435, 0x547, 0x213, 0x324, 0x436, 0xfff];
      for (let i = 1; i < 8; i++) { api.w(0x180 + i * 2, pf1c[i]); api.w(0x190 + i * 2, pf2c[i]); }
      const sc = [[0xf60, 0xfa4, 0xff9], [0x0c8, 0x6ec, 0xdff], [0xc4f, 0xe8f, 0xfdf], [0xfc0, 0xfe6, 0xfff]];
      for (let p = 0; p < 4; p++) for (let k = 0; k < 3; k++) api.w(0x1a2 + p * 8 + k * 2, sc[p][k]);
      s1 = 0; s2 = 0;
    },
    frame(api, t) {
      const speed = this.params.speed as number;
      s1 = (s1 + speed) % 320;
      s2 = (s2 + speed * 0.35) % 320;
      // scroll position → word offset + BPLCON1 delay
      const sc = (s: number) => { const si = Math.floor(s), co = (si + 15) >> 4; return [co * 2, co * 16 - si]; };
      const [o1, f1] = sc(s1), [o2, f2] = sc(s2);
      for (let k = 0; k < 3; k++) {
        api.setPtr(0xe0 + k * 2 * 4, pf1 + k * 88 * 256 + o1);
        api.setPtr(0xe0 + (k * 2 + 1) * 4, pf2 + k * 88 * 256 + o2);
      }
      api.w('BPLCON1', f1 | (f2 << 4));
      api.w('BPLCON2', (this.params.pf2pri ? 0x40 : 0) | (4 << 3) | (this.params.sprBehind ? 0 : 4));
      for (let n = 0; n < 8; n++) {
        const ph = t * 0.03 - n * 0.32;
        const x = Math.round(152 + 130 * Math.sin(ph)), y = Math.round(110 + 80 * Math.sin(ph * 2));
        const [pos, ctl] = SceneAPI.sprCtl(x, y, 16);
        api.poke(spr[n], pos);
        api.poke(spr[n] + 2, ctl);
        api.spritePtr(n, spr[n]);
      }
      api.cpu(8 * 80);
    },
  };
};
