import { describe, expect, it } from 'vitest';
import { HardwareAPI } from '../src/api/api';
import { LAYER } from '../src/core/ocs';
import { FB_W, H0, V0 } from '../src/core/constants';
import { px, run } from './helpers';

/** Standard 320×256 screen with `planes` bitplanes; first word of plane p = words[p]. */
function screenWith(api: HardwareAPI, con0: number, words: number[]) {
  const planes = words.length;
  const mem = api.alloc('planes', 40 * 256 * planes);
  words.forEach((w, p) => {
    api.m.wr(mem + p * 40 * 256, w);
    api.setPtr(0xe0 + p * 4, mem + p * 40 * 256);
  });
  api.screen(con0);
  return mem;
}

describe('bitplanes and display modes', () => {
  it('1 bitplane: set pixel shows COLOR01 at the top-left of the screen', () => {
    const { r } = run(
      (api) => { api.w('COLOR01', 0xfff); },
      (api) => { screenWith(api, 0x1200, [0x8000]); },
    );
    expect(px(r, 0, 0)).toBe(0xfff);
    expect(px(r, 1, 0)).toBe(0x000);
    expect(px(r, 0, 1)).toBe(0x000);
  });

  it('BPLCON1 scroll delays the playfield by n pixels', () => {
    const { r } = run(
      (api) => { api.w('COLOR01', 0xfff); },
      (api) => { screenWith(api, 0x1200, [0x8000]); api.w('BPLCON1', 0x0003); },
    );
    expect(px(r, 0, 0)).toBe(0x000);
    expect(px(r, 3, 0)).toBe(0xfff);
  });

  it('EHB: index 63 shows COLOR31 at half brightness', () => {
    const { r } = run(
      (api) => { api.w('COLOR31', 0xeca); },
      (api) => { screenWith(api, 0x6200, [0x8000, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000]); },
    );
    expect(px(r, 0, 0)).toBe(0x765);
  });

  it('HAM6: set from palette, then modify red', () => {
    // pixel 0 = %000001 (COLOR01), pixel 1 = %101111 (modify R to $F)
    const { r } = run(
      (api) => { api.w('COLOR01', 0x123); },
      (api) => { screenWith(api, 0x6a00, [0xc000, 0x4000, 0x4000, 0x4000, 0x0000, 0x4000]); },
    );
    expect(px(r, 0, 0)).toBe(0x123);
    expect(px(r, 1, 0)).toBe(0xf23);
  });

  it('dual playfield: PF1 in front by default, PF2 in front with PF2PRI', () => {
    const setup = (con2: number) =>
      run(
        (api) => { api.w('COLOR01', 0xf00); api.w('COLOR09', 0x00f); },
        (api) => { screenWith(api, 0x2600, [0x8000, 0x8000]); api.w('BPLCON2', con2); },
      ).r;
    expect(px(setup(0x24), 0, 0)).toBe(0xf00);
    expect(px(setup(0x64), 0, 0)).toBe(0x00f);
  });

  it('layer buffer says what made each pixel', () => {
    const { r } = run(
      () => {},
      (api) => { screenWith(api, 0x1200, [0x8000]); },
    );
    const at = (x: number, y: number) => r.layers[(y + 0x2c - V0) * FB_W + (x + 0x81 - H0)];
    expect(at(0, 0)).toBe(LAYER.PLAYFIELD);
    expect(at(1, 0)).toBe(LAYER.BACKGROUND);
    expect(r.layers[0]).toBe(LAYER.BORDER);
  });

  it('bitplane DMA is counted: 6 planes × 20 words × 256 lines', () => {
    const { r } = run(() => {}, (api) => { screenWith(api, 0x6200, [0, 0, 0, 0, 0, 0]); });
    expect(r.m.st.bpl).toBe(6 * 20 * 256);
  });
});

describe('sprites', () => {
  function oneSprite(api: HardwareAPI, n: number, x: number, y: number) {
    const s = api.alloc(`spr${n}`, 16);
    const [pos, ctl] = HardwareAPI.sprCtl(x, y, 1);
    api.m.wr(s, pos);
    api.m.wr(s + 2, ctl);
    api.m.wr(s + 4, 0x8000); // one pixel, colour 1
    api.m.wr(s + 6, 0);
    api.spritePtr(n, s);
  }

  it('sprite 0 shows COLOR17 at its x,y', () => {
    const { r } = run(
      (api) => { api.w('COLOR17', 0x0f0); api.screen(0x0200); },
      (api) => oneSprite(api, 0, 10, 20),
    );
    expect(px(r, 10, 20)).toBe(0x0f0);
    expect(px(r, 9, 20)).toBe(0x000);
    expect(px(r, 11, 20)).toBe(0x000);
    expect(px(r, 10, 21)).toBe(0x000);
  });

  it('a 9th sprite works in god mode but is flagged', () => {
    const { r, res } = run(
      (api) => { api.screen(0x0200); api.w('COLOR17', 0xfff); },
      (api) => { for (let n = 0; n < 9; n++) oneSprite(api, n, 10 + n * 20, 30); },
    );
    expect(px(r, 10 + 8 * 20, 30)).not.toBe(0x000);
    expect(res.warnings.map((w) => w.code)).toContain('virtual-sprites');
  });
});
