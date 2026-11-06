import { describe, expect, it } from 'vitest';
import { run } from './helpers';

describe('blitter', () => {
  it('copies A to D with a barrel shift', () => {
    let dst = 0;
    const { r } = run((api) => {
      const src = api.alloc('src', 4);
      dst = api.alloc('dst', 4);
      api.m.wr(src, 0xffff);
      api.w('DMACON', 0x8240);
      api.blit({ con0: 0x49f0, a: src, d: dst, w: 2, h: 1 }); // shift 4, use A+D, D = A
    });
    expect(r.m.rd(dst)).toBe(0x0fff);
    expect(r.m.rd(dst + 2)).toBe(0xf000);
  });

  it('cookie cut: D = (A & B) | (~A & C), minterm $CA', () => {
    let d = 0;
    const { r } = run((api) => {
      const a = api.alloc('mask', 2), b = api.alloc('gfx', 2), c = api.alloc('bg', 2);
      d = api.alloc('out', 2);
      api.m.wr(a, 0xff00);
      api.m.wr(b, 0xaa00);
      api.m.wr(c, 0x0f0f);
      api.w('DMACON', 0x8240);
      api.blit({ con0: 0x0fca, a, b, c, d, w: 1, h: 1 });
    });
    expect(r.m.rd(d)).toBe(0xaa0f);
  });

  it('area fill: inclusive and exclusive', () => {
    let inc = 0, exc = 0;
    const { r } = run((api) => {
      const src = api.alloc('edges', 2);
      inc = api.alloc('inc', 2);
      exc = api.alloc('exc', 2);
      api.m.wr(src, 0x8001);
      api.w('DMACON', 0x8240);
      api.blit({ con0: 0x09f0, con1: 0x0008 | 0x0002, a: src, d: inc, w: 1, h: 1 }); // IFE + DESC
      api.blit({ con0: 0x09f0, con1: 0x0010 | 0x0002, a: src, d: exc, w: 1, h: 1 }); // EFE + DESC
    });
    expect(r.m.rd(inc)).toBe(0xffff);
    expect(r.m.rd(exc)).toBe(0x7fff);
  });

  it('blits during a frame are counted in the budget', () => {
    const { res, r } = run(
      (api) => {
        api.alloc('buf', 40 * 256);
        api.w('DMACON', 0x8240);
      },
      (api) => api.blit({ con0: 0x01f0, d: 0x1000, adat: 0, w: 20, h: 256 }), // clear 320×256, D only
    );
    expect(r.m.st.blits).toBe(1);
    expect(res.budget.cc.blt).toBe(20 * 256 * 2 + 4);
    expect(res.budget.pct.blt).toBeGreaterThan(14);
  });

  it('warns when blitting with blitter DMA off', () => {
    const { res } = run(() => {}, (api) => api.blit({ con0: 0x01f0, d: 0x1000, w: 1, h: 1 }));
    expect(res.warnings.map((w) => w.code)).toContain('blitter-dma-off');
  });
});
