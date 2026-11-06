// Flicker interpolation (temporal dithering) and scene update rate (50 / 25 fps).
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { Color } from '../src/project/color';
import { setInterp } from '../src/project/keys';
import { createTestProject, propValue, valueOnScreen } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';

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
    r.load(sceneProgram(() => s));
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
    r.load(sceneProgram(() => s));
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
    r.load(sceneProgram(() => s));
    r.render(7);
    expect(r.fb[0]).toBe(valueOnScreen<Color>(s, s.globals[0], 'col00', 6).value);
  });
});
