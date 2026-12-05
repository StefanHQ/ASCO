import { describe, expect, it } from 'vitest';
import { Color } from '../src/project/color';

describe('Color type', () => {
  it('parses hex in Amiga and CSS forms, prints Amiga hex', () => {
    expect(Color.hex('$F00').value).toBe(0xf00);
    expect(Color.hex('#0f0').value).toBe(0x0f0);
    expect(Color.hex('#0000ff').value).toBe(0x00f);
    expect(Color.hex('#888888').hex).toBe('$888');
    expect(Color.hex(0xabc).hex).toBe('$ABC');
    expect(() => Color.hex('red')).toThrow();
  });

  it('reads channels and builds from them', () => {
    const c = Color.hex('$4A2');
    expect([c.r, c.g, c.b]).toEqual([4, 10, 2]);
    expect(Color.rgb(15.4, -3, 7.6).hex).toBe('$F08');
    expect(c.with({ g: 0 }).hex).toBe('$402');
  });

  it('hsv both ways', () => {
    expect(Color.hex('$F00').hsv).toEqual({ h: 0, s: 1, v: 1 });
    expect(Color.hex('$0F0').hsv.h).toBe(120);
    expect(Color.hsv(240, 1, 1).hex).toBe('$00F');
    expect(Color.hsv(60, 1, 1).hex).toBe('$FF0');
    expect(Color.hsv(0, 0, 0.5).hex).toBe('$888');
  });

  it('mix rounds each channel to 4 bits, like an OCS fade', () => {
    expect(Color.hex('$000').mix('$F00', 0.5).hex).toBe('$800');
    expect(Color.hex('$0F0').mix('$00F', 0.5).hex).toBe('$088');
  });

  it('contrast ratio (WCAG)', () => {
    expect(Color.hex('$000').contrast('$FFF')).toBeCloseTo(21, 5);
    expect(Color.hex('$888').contrast('$888')).toBe(1);
  });
});
