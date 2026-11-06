import { describe, expect, it } from 'vitest';
import { beam, run } from './helpers';

describe('copper', () => {
  it('WAIT + MOVE changes COLOR00 from a given beam position', () => {
    const { r } = run((api) => {
      const cop = api.copper('cop', 16);
      cop.wait(0x80, 0x40); // line $80, colour clock $40 = lowres h $80
      cop.move('COLOR00', 0xf00);
      cop.end();
      api.setPtr('COP1LCH', cop.addr);
      api.w('DMACON', 0x8280); // SET | DMAEN | COPEN
    });
    expect(beam(r, 0x7f, 0x100)).toBe(0x000); // line above: untouched
    expect(beam(r, 0x80, 0x7f)).toBe(0x000); // same line, before the MOVE
    expect(beam(r, 0x80, 0x80)).toBe(0xf00); // from the MOVE onwards
    expect(beam(r, 0x90, 0x70)).toBe(0xf00); // stays until changed
  });

  it('waits for lines past 255 land on the right line (not early)', () => {
    const { r } = run((api) => {
      const cop = api.copper('cop', 16);
      cop.wait(0x12c);
      cop.move('COLOR00', 0x0f0);
      cop.end();
      api.setPtr('COP1LCH', cop.addr);
      api.w('DMACON', 0x8280);
    });
    expect(beam(r, 0x12b, 0x100)).toBe(0x000);
    expect(beam(r, 0x12d, 0x100)).toBe(0x0f0);
  });

  it('too many MOVEs on one line overflow at real speed, but not in instant god mode', () => {
    const build = (speed: number) =>
      run((api) => {
        api.m.opts.copSpeed = speed;
        const cop = api.copper('cop', 200);
        cop.wait(0x40);
        for (let i = 0; i < 100; i++) cop.move('COLOR00', i);
        cop.end();
        api.setPtr('COP1LCH', cop.addr);
        api.w('DMACON', 0x8280);
      });
    const real = build(1);
    expect(real.r.m.st.copOverflow).toBeGreaterThan(0);
    expect(real.res.warnings.map((w) => w.code)).toContain('copper-overflow');
    const god = build(0);
    expect(god.r.m.st.copOverflow).toBe(0);
    expect(god.res.warnings.map((w) => w.code)).toContain('copper-godmode');
    expect(god.res.warnings.map((w) => w.code)).toContain('copper-line-full');
  });

  it('a copper list with no end is reported', () => {
    const { res } = run((api) => {
      const cop = api.copper('cop', 8192);
      for (let i = 0; i < 8000; i++) cop.move('NOOP', 0);
      api.setPtr('COP1LCH', cop.addr);
      api.w('DMACON', 0x8280);
    });
    expect(res.warnings.map((w) => w.code)).toContain('copper-runaway');
  });
});
