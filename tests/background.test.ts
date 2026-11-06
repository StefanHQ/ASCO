// Use case basics: the background colour is COLOR00.
import { describe, expect, it } from 'vitest';
import { run } from './helpers';

describe('background colour', () => {
  it('COLOR00 = $0F00 makes the whole screen red', () => {
    const { r, res } = run((api) => api.w('COLOR00', 0x0f00));
    expect(r.fb.every((c) => c === 0xf00)).toBe(true);
    expect(res.budget.verdict).toBe('ok');
    expect(res.warnings).toEqual([]);
  });

  it('accepts CSS-style colours through api.color()', () => {
    const { r } = run((api) => api.color(0, '#ff0000'));
    expect(r.fb[0]).toBe(0xf00);
  });
});
