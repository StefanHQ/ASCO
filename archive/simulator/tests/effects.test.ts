// v2 engine: objects (layer stack), copper compositor, shared playfield, effect nodes, cost model.
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { FB_W, H0, V0 } from '../src/core/constants';
import { createNode, createTestProject, migrateProject, NODE_TYPES } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';
import { CopperComposer } from '../src/project/frame';
import { applyBehaviours, behaviourOutput, createBehaviour } from '../src/project/behaviours';
import { propValue } from '../src/project/nodes';
import type { NodeDoc, ProjectDoc } from '../src/project/model';

/** Pixel at screen coordinates (0,0 = top-left of the 320×256 screen). */
const px = (r: Runner, x: number, y: number) => r.fb[(y + 0x2c - V0) * FB_W + (x + 0x81 - H0)];

function project(objects: NodeDoc[], planes = 0) {
  const p: ProjectDoc = createTestProject();
  const s = p.scenes[0];
  s.globals.find((n) => n.type === 'display')!.props.planes = planes;
  s.objects = objects;
  migrateProject(p); // sorts controllers / objects / components into their groups
  const r = new Runner();
  r.load(sceneProgram(() => p, s.id));
  return { p, s, r };
}

const obj = (type: string, props: Record<string, unknown> = {}, id = type) => {
  const n = createNode(type, id);
  Object.assign(n.props, props);
  return n;
};

describe('node registry', () => {
  it('has the globals and the effect objects', () => {
    expect(Object.keys(NODE_TYPES)).toEqual(expect.arrayContaining(['palette', 'display', 'gradient', 'bars', 'plasma', 'roto', 'scroller', 'stars']));
  });
});

describe('copper compositor', () => {
  it('merges line values, emits only changes, and restores the base value', () => {
    const { r } = project([obj('gradient', { colorA: '$F00', colorB: '$F00', y: 10, height: 10, steps: 2 })]);
    r.render(0);
    expect(px(r, 50, 5)).toBe(0x113); // above: palette col00
    expect(px(r, 50, 10)).toBe(0xf00);
    expect(px(r, 50, 19)).toBe(0xf00);
    expect(px(r, 50, 20)).toBe(0x113); // back to base
  });

  it('later (front) nodes overwrite earlier ones on the same line', () => {
    const back = obj('gradient', { colorA: '$00F', colorB: '$00F' }, 'back');
    const front = obj('gradient', { colorA: '$0F0', colorB: '$0F0', y: 100, height: 10, steps: 2 }, 'front');
    const { r } = project([front, back]); // index 0 = front
    r.render(0);
    expect(px(r, 10, 50)).toBe(0x00f);
    expect(px(r, 10, 105)).toBe(0x0f0);
    expect(px(r, 10, 120)).toBe(0x00f);
  });

  it('copper rows place 8-px cells across the line', () => {
    const c = new CopperComposer();
    c.row(5, 0x40, [[0x180, 0xf00], [0x180, 0x0f0]], 0x180);
    expect(c.ops).toBe(3);
  });
});

describe('effects render and cost', () => {
  it('raster bars colour the bar lines and cost CPU only when they move', () => {
    const { r } = project([obj('bars', { count: 1, y: 128, spread: 0, height: 9, speed: 0, colorA: '$F00' })]);
    const res = r.render(0);
    expect(px(r, 100, 128)).not.toBe(0x113);
    expect(px(r, 100, 100)).toBe(0x113);
    expect(res.breakdown.find((l) => l.id === 'bars')!.cpu).toBe(0); // static: precomputed list, free per frame
    const moving = project([obj('bars', { speed: 120 })]);
    expect(moving.r.render(0).breakdown.find((l) => l.id === 'bars')!.cpu).toBeGreaterThan(0);
  });

  it('copper plasma needs no bitplanes and puts many colours on one line', () => {
    const { r } = project([obj('plasma', { technique: 'copper', cell: 4 })]);
    const res = r.render(10);
    const row = new Set(Array.from({ length: 40 }, (_, i) => px(r, i * 8 + 4, 100)));
    expect(row.size).toBeGreaterThan(5);
    expect(r.m.st.copLineMax).toBeGreaterThan(30);
    expect(res.warnings.map((w) => w.code)).not.toContain('copper-overflow');
  });

  it('chunky plasma without bitplanes warns, with bitplanes it shows', () => {
    const none = project([obj('plasma', { technique: 'chunky' })], 0);
    expect(none.r.render(0).warnings.map((w) => w.code)).toContain('no-bitplanes');
    const four = project([obj('plasma', { technique: 'chunky', colStart: 1, colCount: 15 })], 4);
    four.r.render(0);
    const cols = new Set(Array.from({ length: 64 }, (_, i) => px(four.r, i * 5, 120)));
    expect(cols.size).toBeGreaterThan(4);
  });

  it('colours beyond the bitplanes are reported', () => {
    const { r } = project([obj('plasma', { technique: 'chunky', colStart: 16, colCount: 8 })], 4);
    expect(r.render(0).warnings.map((w) => w.code)).toContain('colours-out-of-range');
  });

  it('rotozoomer cost grows with smaller blocks; 1×1 full screen is way over budget', () => {
    const cost = (block: string) => project([obj('roto', { x: 0, y: 0, w: 320, h: 256, block })], 4).r.render(0).budget.totalPct;
    expect(cost('8')).toBeLessThan(cost('4'));
    expect(cost('4')).toBeLessThan(cost('2'));
    expect(cost('1')).toBeGreaterThan(300);
  });

  it('sine scroller draws text pixels and charges the blitter', () => {
    const { r } = project([obj('scroller', { speed: 0, text: 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH', y: 100, amplitude: 0, color: 15, waveSpeed: 0.5 })], 4);
    const res = r.render(0);
    let lit = 0;
    for (let x = 0; x < 320; x++) for (let y = 100; y < 114; y++) if (px(r, x, y) === r.regs[0xc0 + 15]) lit++;
    expect(lit).toBeGreaterThan(100);
    expect(res.budget.cc.blt).toBeGreaterThan(0);
  });

  it('starfield plots stars in its layer colours and moves over time', () => {
    const a = project([obj('stars', { count: 50, speed: 100 })], 4);
    a.r.render(0);
    const f0 = a.r.fb.slice();
    a.r.render(10);
    expect(a.r.fb).not.toEqual(f0);
    expect(a.r.last!.breakdown.find((l) => l.id === 'stars')!.cpu).toBe(50 * 70);
  });

  it('hidden objects cost nothing and draw nothing', () => {
    const { r } = project([obj('bars', { visible: false })]);
    const res = r.render(0);
    expect(px(r, 100, 128)).toBe(0x113);
    expect(res.breakdown.find((l) => l.id === 'bars')!.cpu).toBe(0);
  });

  it('display owns the bitplane DMA in the breakdown', () => {
    const { r } = project([], 4);
    expect(r.render(0).breakdown.find((l) => l.id === 'display')!.dma).toBe(4 * 20 * 256);
  });

  it('a node at Half ticks only pays on even frames', () => {
    const roto = obj('roto', { spin: 90 });
    roto.ticks = 2;
    const { r } = project([roto], 4);
    expect(r.render(2).breakdown.find((l) => l.id === 'roto')!.cpu).toBeGreaterThan(0);
    expect(r.render(3).breakdown.find((l) => l.id === 'roto')!.cpu).toBe(0);
  });
});

describe('behaviours (Cavalry style)', () => {
  it('oscillator waves', () => {
    const b = createBehaviour('oscillator', 'b1');
    b.amplitude = 10; b.frequency = 1; b.phase = 0;
    expect(behaviourOutput(b, 0)).toBeCloseTo(0);
    expect(behaviourOutput(b, 0.25)).toBeCloseTo(10);
    b.wave = 'square';
    expect(behaviourOutput(b, 0.1)).toBe(10);
    expect(behaviourOutput(b, 0.6)).toBe(-10);
  });

  it('noise is smooth and repeatable', () => {
    const b = createBehaviour('noise', 'n1');
    const a1 = behaviourOutput(b, 1.234), a2 = behaviourOutput(b, 1.234), a3 = behaviourOutput(b, 1.244);
    expect(a1).toBe(a2);
    expect(Math.abs(a1 - a3)).toBeLessThan(1);
  });

  it('modes: add, multiply, replace', () => {
    const b = createBehaviour('oscillator', 'b');
    b.wave = 'square'; b.amplitude = 2; b.offset = 1; b.frequency = 1;
    expect(applyBehaviours([{ ...b, mode: 'add' }], 10, 0.1)).toBe(13);
    expect(applyBehaviours([{ ...b, mode: 'multiply' }], 10, 0.1)).toBe(30);
    expect(applyBehaviours([{ ...b, mode: 'replace' }], 10, 0.1)).toBe(3);
  });

  it('drives a property, respects its limits, and costs a table lookup per tick', () => {
    const bars = obj('bars', { speed: 0 });
    bars.behaviours = { y: [{ ...createBehaviour('oscillator', 'o'), amplitude: 500, frequency: 1 }] };
    expect(propValue<number>(bars, 'y', 12.5)).toBe(255); // clamped to max
    const { r } = project([bars]);
    expect(r.render(0).breakdown.find((l) => l.id === 'bars')!.cpu).toBeGreaterThan(0); // now dynamic
  });
});

describe('frames render the same in any order', () => {
  it('the top border shows palette colour 0, not the last copper colour of the frame before', () => {
    const { r } = project([obj('gradient', { colorA: '$F00', colorB: '$0F0', y: 10, height: 246, steps: 8 })]);
    r.render(0);
    r.render(0); // second pass: the copper ended the last frame on green
    expect(r.fb[2 * FB_W + 40]).toBe(0x113); // border line above the display window
    expect(px(r, 50, 5)).toBe(0x113);
  });

  it('a colour the copper changed in another frame does not leak into this one', () => {
    const grad = obj('gradient', { target: 'COLOR03', colorA: '$F00', colorB: '$0F0', steps: 8 });
    grad.tracks.visible = [{ f: 0, v: true, e: 'hold' }, { f: 10, v: false, e: 'hold' }];
    const a = project([grad]);
    a.r.render(5); // gradient on: copper leaves colour 3 green
    a.r.render(15); // gradient off
    const b = project([structuredClone(grad)]);
    b.r.render(15); // fresh machine
    expect(a.r.m.R[(0x180 + 3 * 2) >> 1]).toBe(b.r.m.R[(0x180 + 3 * 2) >> 1]);
    expect(Array.from(a.r.fb)).toEqual(Array.from(b.r.fb));
  });
});
