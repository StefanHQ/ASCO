// Moving objects: hardware sprites and bobs.
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { FRAME_CC } from '../src/core/constants';
import { createNode, createTestProject } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';
import { shapeFrames } from '../src/project/fx/sprites';
import type { NodeDoc, ProjectDoc } from '../src/project/model';
import { px } from './helpers';

function project(objects: NodeDoc[], planes = 0, colours: Record<string, string> = {}) {
  const p: ProjectDoc = createTestProject();
  const s = p.scenes[0];
  s.globals.find((n) => n.type === 'display')!.props.planes = planes;
  Object.assign(s.globals.find((n) => n.type === 'palette')!.props, colours);
  s.objects = objects;
  const r = new Runner();
  r.load(sceneProgram(() => p, s.id));
  return { p, s, r };
}
const obj = (type: string, props: Record<string, unknown> = {}, id = type) => {
  const n = createNode(type, id);
  Object.assign(n.props, props);
  return n;
};
const SPR = { col17: '$F00', col18: '$0F0', col19: '$00F' };
const sprPtr = (r: Runner, ch = 0) => (r.m.R[(0x120 + ch * 4) >> 1] << 16) | r.m.R[(0x122 + ch * 4) >> 1];

describe('procedural images', () => {
  it('8 looping frames, levels in range, transparent corners', () => {
    for (const kind of ['ball', 'coin']) {
      const f = shapeFrames(kind, 16, 3);
      expect(f).toHaveLength(8);
      for (const img of f) {
        expect(img[0]).toBe(0);
        expect(Math.max(...img)).toBeLessThanOrEqual(3);
        expect(img[8 * 16 + 8]).toBeGreaterThan(0);
      }
    }
  });
});

describe('sprite node', () => {
  it('shows at x,y in the channel colours, even with 0 bitplanes', () => {
    const { r } = project([obj('sprite', { x: 40, y: 30, animSpeed: 0 })], 0, SPR);
    const res = r.render(0);
    expect([0xf00, 0x0f0, 0x00f]).toContain(px(r, 48, 38));
    expect(px(r, 40, 30)).toBe(0x113); // transparent corner: background
    expect(res.budget.pct.spr).toBeGreaterThan(0);
  });

  it('moving a sprite costs the CPU next to nothing', () => {
    const s = obj('sprite', { y: 30 });
    s.tracks.x = [{ f: 0, v: 0, e: 'linear' }, { f: 100, v: 300, e: 'linear' }];
    const { r } = project([s], 0, SPR);
    const res = r.render(10);
    const line = res.breakdown.find((l) => l.id === 'sprite')!;
    expect(line.cpu).toBeGreaterThan(0);
    expect((line.cpu / 2 / FRAME_CC) * 100).toBeLessThan(0.1);
  });

  it('animates on its Frame track ticks while it moves every frame', () => {
    const s = obj('sprite', { y: 30, animSpeed: 12.5 });
    s.tracks.x = [{ f: 0, v: 0, e: 'linear' }, { f: 100, v: 100, e: 'linear' }];
    s.trackTicks = { frame: 4 }; // Quarter: 12.5 fps
    const { r } = project([s], 0, SPR);
    const ptrs = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((f) => { r.render(f); return sprPtr(r); });
    expect(new Set(ptrs.slice(0, 4)).size).toBe(1);
    expect(new Set(ptrs.slice(4, 8)).size).toBe(1);
    expect(ptrs[4]).not.toBe(ptrs[0]);
    expect(ptrs[8]).not.toBe(ptrs[4]);
  });

  it('two sprites on one channel: warned', () => {
    const { r } = project([obj('sprite', {}, 'a'), obj('sprite', { x: 10 }, 'b')], 0, SPR);
    expect(r.render(0).warnings.map((w) => w.code)).toContain('sprite-shared-0');
  });

  it('a channel above 7 is virtual: shown, but flagged', () => {
    const { r } = project([obj('sprite', { channel: 9, x: 60, y: 60, animSpeed: 0 })], 0, { col25: '$FFF', col26: '$FFF', col27: '$FFF' });
    const res = r.render(0);
    expect(px(r, 68, 68)).not.toBe(0x113);
    expect(res.warnings.map((w) => w.code)).toContain('virtual-sprites');
  });

  it('unused channels show nothing', () => {
    const { r } = project([obj('sprite', { channel: 3, animSpeed: 0 })], 0, SPR);
    const res = r.render(0);
    expect(res.warnings.map((w) => w.code)).not.toContain('virtual-sprites');
    expect(sprPtr(r, 0)).not.toBe(sprPtr(r, 3));
  });
});

describe('bob node', () => {
  const COLS = { col04: '$100', col05: '$200', col06: '$300', col07: '$400' };

  it('draws into the bitplanes in its 4 shades', () => {
    const { r } = project([obj('bob', { x: 100, y: 100, colStart: 4, animSpeed: 0 })], 4, COLS);
    r.render(0);
    expect([0x100, 0x200, 0x300, 0x400]).toContain(px(r, 108, 108));
    expect(px(r, 100, 100)).toBe(0x113);
  });

  it('cost: cookie-cut + erase per bob, scales with count', () => {
    const cost = (count: number) => {
      const { r } = project([obj('bob', { count, colStart: 4 })], 4, COLS);
      return r.render(0).breakdown.find((l) => l.id === 'bob')!.blit;
    };
    // 16×16, 4 planes: (16/16 + 1) words × 16 lines × 4 planes = 128 words → 128 × 4 + 128 × 2 cc
    expect(cost(1)).toBe(768);
    expect(cost(10)).toBe(7680);
  });

  it('a snake: copy i is where the head was i × delay frames ago', () => {
    const b = obj('bob', { y: 100, count: 3, delay: 10, colStart: 4, animSpeed: 0 });
    b.tracks.x = [{ f: 0, v: 0, e: 'linear' }, { f: 100, v: 200, e: 'linear' }];
    const { r } = project([b], 4, COLS);
    r.render(50); // head at x 100, copies at 80 and 60
    for (const x of [60, 80, 100]) expect(px(r, x + 8, 108)).not.toBe(0x113);
    expect(px(r, 48, 108)).toBe(0x113);
  });
});
