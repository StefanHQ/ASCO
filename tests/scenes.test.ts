import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { SCENES } from '../src/scenes';

describe('example scenes', () => {
  for (const factory of SCENES) {
    const id = factory().id;
    it(`${id}: renders headless and stays deterministic`, () => {
      const a = new Runner(), b = new Runner();
      a.load(factory);
      b.load(factory);
      for (let i = 0; i < 4; i++) { a.step(); b.step(); }
      expect(a.fb).toEqual(b.fb);
      const colours = new Set(a.fb).size;
      if (id === 'background') expect(colours).toBe(1);
      else expect(colours).toBeGreaterThan(4);
      expect(a.last!.budget.totalPct).toBeGreaterThan(0);
      expect(a.last!.warnings.map((w) => w.code)).not.toContain('copper-runaway');
    });
  }

  it('bobs: 200 bobs + 20 sprites is over budget and says why', () => {
    const r = new Runner();
    r.load(SCENES.find((f) => f().id === 'bobs')!);
    r.setParam('bobs', 200);
    r.setParam('sprites', 20);
    r.step();
    const res = r.step();
    expect(res.budget.verdict).toBe('over');
    const codes = res.warnings.map((w) => w.code);
    expect(codes).toContain('frame-over');
    expect(codes).toContain('virtual-sprites');
  });

  it('copper chunky: 40 columns fit at real speed, 160 overflow', () => {
    const r = new Runner();
    r.load(SCENES.find((f) => f().id === 'chunky')!);
    r.setParam('cols', 40);
    expect(r.step().warnings.map((w) => w.code)).not.toContain('copper-overflow');
    r.setParam('cols', 160);
    expect(r.step().warnings.map((w) => w.code)).toContain('copper-overflow');
  });
});
