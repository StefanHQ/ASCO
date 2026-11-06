import type { Scene } from '../api/scene';
import { rgb } from '../core/color';

export const copperBars = (): Scene => {
  let img = 0;
  let refs: [number, number, number][] = [];
  return {
    id: 'bars',
    name: 'Copper bars',
    desc: 'Copper rewrites COLOR00, COLOR01 and BPLCON1 on every line. One bitplane, wobbled line by line with hardware fine scroll.',
    controls: [{ type: 'range', id: 'bars', label: 'Copper bars', min: 1, max: 12, step: 1 }],
    params: { bars: 3 },
    init(api) {
      const W = 336, H = 256, ch = new Uint8Array(W * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const d = Math.hypot(x - 168, y - 128);
          ch[y * W + x] = (((x >> 4) + (y >> 4)) & 1) ^ (Math.floor(d / 14) & 1);
        }
      img = api.alloc('op-art bitplane', 42 * H);
      api.planar(ch, W, H, 1, img);
      const cop = api.copper('copper list', 1100);
      refs = [];
      for (let i = 0; i < 256; i++) {
        cop.wait(0x2c + i, 0x07);
        refs.push([cop.move('BPLCON1', 0), cop.move('COLOR00', 0), cop.move('COLOR01', 0)]);
      }
      cop.wait(0x12c, 0x07);
      cop.move('COLOR00', 0x000);
      cop.end();
      api.screen(0x1200, { ddfs: 0x30, ddfe: 0xd0 });
      api.setPtr('COP1LCH', cop.addr);
    },
    frame(api, t) {
      api.setPtr('BPL1PTH', img);
      const nb = this.params.bars as number;
      for (let i = 0; i < 256; i++) {
        const wob = Math.round(7.5 + 7.4 * Math.sin(t * 0.07 + i * 0.045));
        let r = 0, g = 0, b = 1.5 + i / 90;
        for (let k = 0; k < nb; k++) {
          const y = 128 + 100 * Math.sin(t * 0.035 + k * (6.283 / nb));
          const d = Math.abs(i - y);
          if (d < 10) {
            const l = 15 * (1 - d / 10), hue = k / nb;
            r += l * Math.max(0, Math.cos(hue * 6.283));
            g += l * Math.max(0, Math.cos((hue - 0.33) * 6.283));
            b += l * Math.max(0, Math.cos((hue - 0.66) * 6.283));
          }
        }
        const ph = t * 0.02 + i * 0.012;
        const c1 = rgb(8 + 7 * Math.sin(ph * 6.283), 8 + 7 * Math.sin(ph * 6.283 + 2.1), 8 + 7 * Math.sin(ph * 6.283 + 4.2));
        const [a, c, e] = refs[i];
        api.poke(a, wob | (wob << 4));
        api.poke(c, rgb(r, g, b));
        api.poke(e, c1);
      }
      api.cpu(256 * 60); // sine lookups, colour mixing
    },
  };
};
