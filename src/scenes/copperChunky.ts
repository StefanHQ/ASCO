import type { Scene } from '../api/scene';
import type { CopperList } from '../api/api';
import { rgb } from '../core/color';

export const copperChunky = (): Scene => {
  let cop: CopperList;
  let first: number[] = [];
  const build = (cols: number) => {
    cop.reset();
    first = [];
    for (let i = 0; i < 256; i++) {
      cop.wait(0x2c + i, 0x3c);
      first.push(cop.move('COLOR00', 0));
      for (let c = 1; c < cols; c++) cop.move('COLOR00', 0);
      cop.move('COLOR00', 0x000);
    }
    cop.end();
  };
  return {
    id: 'chunky',
    name: 'Copper chunky',
    desc: 'No bitplanes at all. Each line is a row of copper MOVEs to COLOR00, so every MOVE paints one colour block. At real speed a MOVE lasts 8 pixels. Push columns past 40, then try 4× copper.',
    controls: [{ type: 'range', id: 'cols', label: 'Columns (MOVEs per line)', min: 8, max: 160, step: 4, flag: (v) => (v > 40 ? 'Over 40: will not fit a line at real speed' : '') }],
    params: { cols: 32 },
    init(api) {
      cop = api.copper('chunky copper list', 256 * 165 + 8);
      build(this.params.cols as number);
      api.screen(0x0200);
      api.setPtr('COP1LCH', cop.addr);
    },
    onParam() {
      build(this.params.cols as number);
    },
    frame(api, t) {
      const n = this.params.cols as number, tt = t * 0.05;
      const cols = new Uint16Array(64 * n);
      for (let ry = 0; ry < 64; ry++)
        for (let c = 0; c < n; c++) {
          const x = (c * 32) / n, y = ry / 2;
          const v = Math.sin(x * 0.35 + tt) + Math.sin(y * 0.3 - tt * 1.3) + Math.sin((x + y) * 0.22 + tt * 0.7) + Math.sin(Math.hypot(x - 16, y - 16) * 0.4 - tt);
          const q = (v + 4) / 8;
          cols[ry * n + c] = rgb(7.5 + 7.5 * Math.sin(q * 9.4), 7.5 + 7.5 * Math.sin(q * 9.4 + 2.0), 7.5 + 7.5 * Math.sin(q * 9.4 + 4.1));
        }
      api.cpu(64 * n * 6);
      for (let i = 0; i < 256; i++) {
        const base = first[i], row = (i >> 2) * n;
        for (let c = 0; c < n; c++) api.poke(base + c * 4, cols[row + c]);
      }
    },
  };
};
