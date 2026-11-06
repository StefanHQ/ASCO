// Flicker interpolation (temporal dithering) and scene update rate (50 / 25 fps).
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { Color } from '../src/project/color';
import { EASE, setInterp } from '../src/project/keys';
import { createTestProject, propValue, valueOnScreen } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';
import type { SceneDoc as SceneDocT } from '../src/project/model';

const prog = (s: SceneDocT) => sceneProgram(() => ({ name: 't', scenes: [s] }), s.id);

function scene333to444(flicker: boolean) {
  const s = createTestProject().scenes[0];
  const pal = s.globals[0];
  pal.tracks.col00 = [
    { f: 0, v: '$333', e: 'linear' },
    { f: 14, v: '$444', e: 'linear' },
  ];
  if (flicker) pal.tracks.col00 = setInterp(pal.tracks.col00, 0, 'flicker');
  return { s, pal };
}

describe('flicker interpolation', () => {
  it('normal: one step from $333 to $444 halfway', () => {
    const { pal } = scene333to444(false);
    const seq = Array.from({ length: 15 }, (_, f) => propValue<Color>(pal, 'col00', f).r);
    expect(seq).toEqual([3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4]);
  });

  it('flicker: alternates between $333 and $444, more $444 as it gets closer', () => {
    const { pal } = scene333to444(true);
    const seq = Array.from({ length: 15 }, (_, f) => propValue<Color>(pal, 'col00', f).r);
    expect(seq).toEqual([3, 3, 3, 3, 4, 3, 3, 3, 4, 4, 4, 3, 4, 4, 4]);
    // whole colour flips together, never anything but the two neighbours
    for (let f = 0; f <= 14; f++) expect(['$333', '$444']).toContain(propValue<Color>(pal, 'col00', f).hex);
  });

  it('flicker averages to the in-between shade over 8 updates', () => {
    let sum = 0;
    for (let n = 0; n < 8; n++) sum += Color.hex('$000').mix('$100', 0.5, (([0, 4, 2, 6, 1, 5, 3, 7][n] + 0.5) / 8)).r;
    expect(sum / 8).toBe(0.5);
  });

  it('switching back to normal removes the flag from the key', () => {
    const { pal } = scene333to444(true);
    expect(pal.tracks.col00[0].i).toBe('flicker');
    const back = setInterp(pal.tracks.col00, 0, 'normal');
    expect('i' in back[0]).toBe(false);
  });

  it('costs the same as a normal animated colour (one move.w per frame)', () => {
    const { s } = scene333to444(true);
    const r = new Runner();
    r.load(prog(s));
    r.render(5);
    expect(r.m.st.cpu).toBe(12);
  });
});

describe('scene update rate', () => {
  it('25 fps: values change only every 2nd frame, and only those frames cost CPU', () => {
    const s = createTestProject().scenes[0];
    s.updateEvery = 2;
    const pal = s.globals[0];
    pal.tracks.col00 = [{ f: 0, v: '$000', e: 'linear' }, { f: 15, v: '$F00', e: 'linear' }];
    expect(valueOnScreen<Color>(s, pal, 'col00', 3).hex).toBe(valueOnScreen<Color>(s, pal, 'col00', 2).hex);
    expect(valueOnScreen<Color>(s, pal, 'col00', 4).hex).not.toBe(valueOnScreen<Color>(s, pal, 'col00', 3).hex);

    const r = new Runner();
    r.load(prog(s));
    r.render(4);
    expect(r.m.st.cpu).toBe(12);
    const at4 = r.fb[0];
    r.render(5); // in-between frame: same picture, no CPU work
    expect(r.m.st.cpu).toBe(0);
    expect(r.fb[0]).toBe(at4);
  });

  it('an in-between frame renders correctly on its own (scrubbing)', () => {
    const s = createTestProject().scenes[0];
    s.updateEvery = 2;
    s.globals[0].tracks.col00 = [{ f: 0, v: '$000', e: 'linear' }, { f: 10, v: '$F00', e: 'linear' }];
    const r = new Runner();
    r.load(prog(s));
    r.render(7);
    expect(r.fb[0]).toBe(valueOnScreen<Color>(s, s.globals[0], 'col00', 6).value);
  });
});

describe('flicker below 50 fps', () => {
  const at25 = (setting?: 'warn' | 'off') => {
    const { s } = scene333to444(true);
    s.updateEvery = 2;
    const p = { name: 't', settings: setting ? { flickerBelow50fps: setting } : undefined, scenes: [s] };
    const r = new Runner();
    r.load(sceneProgram(() => p, s.id));
    return { r, s };
  };

  it('default: keeps flickering and warns', () => {
    const { r } = at25();
    const res = r.render(8);
    expect(res.warnings.map((w) => w.code)).toContain('flicker-below-50');
    expect(res.warnings.find((w) => w.code === 'flicker-below-50')!.text).toContain('palette.col00');
  });

  it('project setting "off": flicker keys play as normal fades, with an info note', () => {
    const { r, s } = at25('off');
    const seq: number[] = [];
    for (let f = 0; f <= 14; f++) { r.render(f); seq.push((r.fb[0] >> 8) & 15); }
    // same as a normal fade at 25 fps: changes only on even frames, one step, never back
    expect(seq).toEqual(seq.slice().sort((a, b) => a - b));
    expect(r.last!.warnings.map((w) => w.code)).toEqual(['flicker-off']);
    expect(s.updateEvery).toBe(2);
  });

  it('no warning at 50 fps', () => {
    const { s } = scene333to444(true);
    const r = new Runner();
    r.load(prog(s));
    expect(r.render(3).warnings).toEqual([]);
  });
});

describe('easing', () => {
  it('standard curves: same ends, different middles', () => {
    for (const e of Object.values(EASE)) { expect(e(0)).toBe(0); expect(e(1)).toBe(1); }
    expect(EASE.linear(0.25)).toBe(0.25);
    expect(EASE.in(0.25)).toBeLessThan(0.25);
    expect(EASE.out(0.25)).toBeGreaterThan(0.25);
    expect(EASE.inout(0.5)).toBe(0.5);
    expect(EASE.inout(0.25)).toBeLessThan(0.25);
  });

  it('ease in starts slow, ease out starts fast (on screen)', () => {
    const s = createTestProject().scenes[0];
    const pal = s.globals[0];
    const run = (e: 'in' | 'out' | 'linear') => {
      pal.tracks.col00 = [{ f: 0, v: '$000', e }, { f: 30, v: '$F00', e: 'linear' }];
      return propValue<Color>(pal, 'col00', 10).r;
    };
    expect(run('linear')).toBe(5);
    expect(run('in')).toBeLessThan(5);
    expect(run('out')).toBeGreaterThan(5);
  });
});
