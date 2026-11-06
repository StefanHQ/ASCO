// V1 use case: change the background colour.
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { background } from '../src/scenes/background';
import { run } from './helpers';

describe('background colour use case', () => {
  it('COLOR00 = $0F00 makes the whole screen red', () => {
    const { r } = run((api) => api.w('COLOR00', 0x0f00));
    expect(r.fb.every((c) => c === 0xf00)).toBe(true);
  });

  it('accepts CSS-style colours through api.color()', () => {
    const { r } = run((api) => api.color(0, '#ff0000'));
    expect(r.fb[0]).toBe(0xf00);
  });

  it('the example scene follows its params and fits an A500 easily', () => {
    const r = new Runner();
    r.load(background);
    let res = r.step();
    expect(r.fb[1234]).toBe(0xf00);
    expect(res.budget.verdict).toBe('ok');
    expect(res.budget.totalPct).toBeLessThan(10);
    expect(res.warnings).toEqual([]);
    r.setParam('r', 0);
    r.setParam('b', 15);
    res = r.step();
    expect(r.fb[1234]).toBe(0x00f);
    expect(r.scene?.note).toBe('move.w #$000F,$DFF180');
  });
});
