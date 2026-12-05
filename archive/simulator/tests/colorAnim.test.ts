// First real test: animate one colour over time and see it in the simulator.
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { Color } from '../src/project/color';
import { moveKey, upsertKey } from '../src/project/keys';
import { createTestProject, isAnimated, propValue } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';
import type { NodeDoc, SceneDoc } from '../src/project/model';

const prog = (s: SceneDoc) => sceneProgram(() => ({ name: 't', scenes: [s] }), s.id);

function sceneWithFade(): { s: SceneDoc; pal: NodeDoc } {
  const s = createTestProject().scenes[0];
  const pal = s.globals[0];
  pal.tracks.col00 = [
    { f: 0, v: '$000', e: 'linear' },
    { f: 50, v: '$F00', e: 'linear' },
  ];
  return { s, pal };
}

describe('palette node', () => {
  it('is one node with properties col00–col31 of type Color', () => {
    const pal = createTestProject().scenes[0].globals[0];
    expect(pal.type).toBe('palette');
    expect(Object.keys(pal.props)).toHaveLength(32);
    expect(Object.keys(pal.props)[31]).toBe('col31');
    expect(propValue<Color>(pal, 'col00', 0)).toBeInstanceOf(Color);
    expect(propValue<Color>(pal, 'col00', 0).hex).toBe('$113');
  });

  it('samples keys: fade, hold before/after, hold ease', () => {
    const { pal } = sceneWithFade();
    expect(isAnimated(pal, 'col00')).toBe(true);
    expect(isAnimated(pal, 'col01')).toBe(false);
    expect(propValue<Color>(pal, 'col00', 25).hex).toBe('$800');
    expect(propValue<Color>(pal, 'col00', -5).hex).toBe('$000');
    expect(propValue<Color>(pal, 'col00', 99).hex).toBe('$F00');
    pal.tracks.col00[0].e = 'hold';
    expect(propValue<Color>(pal, 'col00', 49).hex).toBe('$000');
  });

  it('key edits return new arrays and refuse collisions', () => {
    const { pal } = sceneWithFade();
    const k = pal.tracks.col00;
    const added = upsertKey(k, 25, '$0F0');
    expect(added.map((x) => x.f)).toEqual([0, 25, 50]);
    expect(k.length).toBe(2);
    expect(moveKey(added, 25, 50)).toBeNull();
    expect(moveKey(added, 25, 30)!.map((x) => x.f)).toEqual([0, 30, 50]);
  });
});

describe('colour animation in the simulator', () => {
  it('$000 at frame 0 → $F00 at frame 50: frame 25 shows $800 on screen', () => {
    const { s } = sceneWithFade();
    const r = new Runner();
    r.load(prog(s));
    r.render(25);
    expect(r.fb.every((c) => c === 0x800)).toBe(true);
    r.render(0);
    expect(r.fb[0]).toBe(0x000);
    r.render(50);
    expect(r.fb[0]).toBe(0xf00);
  });

  it('frames can be rendered in any order (scrubbing)', () => {
    const { s } = sceneWithFade();
    const a = new Runner(), b = new Runner();
    a.load(prog(s));
    b.load(prog(s));
    for (let f = 0; f <= 30; f++) a.render(f);
    b.render(30);
    expect(a.fb).toEqual(b.fb);
  });

  it('only animated colours cost CPU each frame (one move.w = 12 cycles)', () => {
    const { s } = sceneWithFade();
    const r = new Runner();
    r.load(prog(s));
    const res = r.render(10);
    expect(r.m.st.cpu).toBe(12);
    expect(res.budget.verdict).toBe('ok');
    expect(res.warnings).toEqual([]);
  });

  it('static colours are set once at init and cost nothing per frame', () => {
    const s = createTestProject().scenes[0];
    const r = new Runner();
    r.load(prog(s));
    r.render(0);
    expect(r.fb[0]).toBe(0x113);
    expect(r.regs[0xc0 + 5]).toBe(0xfff); // col05 → COLOR05
    expect(r.m.st.cpu).toBe(0);
  });
});
