// Ticks: every node and property track can update at its own rate (asynchronous, like a real Amiga).
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import type { Color } from '../src/project/color';
import { setInterp } from '../src/project/keys';
import { createTestProject, effectiveTicks, valueOnScreen } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';
import type { ProjectDoc } from '../src/project/model';

/** col00 and col01 both fade $000 → $F00 over 16 frames. */
function twoTracks() {
  const p: ProjectDoc = createTestProject();
  const s = p.scenes[0];
  const pal = s.globals[0];
  for (const c of ['col00', 'col01']) pal.tracks[c] = [{ f: 0, v: '$000', e: 'linear' }, { f: 16, v: '$F00', e: 'linear' }];
  const r = new Runner();
  r.load(sceneProgram(() => p, s.id));
  return { p, s, pal, r };
}

describe('ticks inheritance', () => {
  it('track → node → scene', () => {
    const { s, pal } = twoTracks();
    expect(effectiveTicks(s, pal, 'col00')).toEqual({ ticks: 1, from: 'scene' });
    s.updateEvery = 2;
    expect(effectiveTicks(s, pal, 'col00')).toEqual({ ticks: 2, from: 'scene' });
    pal.ticks = 4;
    expect(effectiveTicks(s, pal, 'col00')).toEqual({ ticks: 4, from: 'node' });
    pal.trackTicks = { col00: 1 };
    expect(effectiveTicks(s, pal, 'col00')).toEqual({ ticks: 1, from: 'track' });
    expect(effectiveTicks(s, pal, 'col01')).toEqual({ ticks: 4, from: 'node' });
  });
});

describe('asynchronous update rates', () => {
  it('two tracks in one node at Full and Quarter', () => {
    const { s, pal } = twoTracks();
    pal.trackTicks = { col00: 1, col01: 4 };
    const full = [1, 2, 3, 4, 5].map((f) => valueOnScreen<Color>(s, pal, 'col00', f).r);
    const quarter = [1, 2, 3, 4, 5].map((f) => valueOnScreen<Color>(s, pal, 'col01', f).r);
    expect(new Set(full).size).toBeGreaterThan(3); // changes nearly every frame
    expect(quarter.slice(0, 3)).toEqual([0, 0, 0]); // holds until frame 4
    expect(quarter[3]).toBeGreaterThan(0);
  });

  it('CPU is charged per track, only on its own tick frames', () => {
    const { pal, r } = twoTracks();
    pal.trackTicks = { col00: 1, col01: 2 };
    r.render(2);
    expect(r.m.st.cpu).toBe(24); // both tracks tick on even frames
    r.render(3);
    expect(r.m.st.cpu).toBe(12); // only the Full track ticks on odd frames
  });

  it('a slower track still renders right when scrubbed to directly', () => {
    const { s, pal, r } = twoTracks();
    pal.trackTicks = { col00: 4 };
    r.render(7);
    expect(r.fb[0]).toBe(valueOnScreen<Color>(s, pal, 'col00', 4).value);
  });
});

describe('flicker follows the track rate, not the scene rate', () => {
  it('a Full track can flicker inside a 25 fps scene without a warning', () => {
    const { s, pal, r } = twoTracks();
    s.updateEvery = 2;
    pal.tracks.col00 = setInterp(pal.tracks.col00, 0, 'flicker');
    pal.trackTicks = { col00: 1 };
    expect(r.render(5).warnings.map((w) => w.code)).not.toContain('flicker-below-50');
  });

  it('a Half track with flicker warns and names its rate', () => {
    const { pal, r } = twoTracks();
    pal.tracks.col00 = setInterp(pal.tracks.col00, 0, 'flicker');
    pal.trackTicks = { col00: 2 };
    const w = r.render(5).warnings.find((x) => x.code === 'flicker-below-50');
    expect(w?.text).toContain('palette.col00 (25 fps)');
  });
});
