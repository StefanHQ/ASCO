// Controllers blend into a register field → one copper list. Components (scripts) attach to nodes.
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { createNode, createTestProject, migrateProject } from '../src/project/nodes';
import { sceneProgram } from '../src/project/program';
import { blendReg } from '../src/project/regfield';
import type { NodeDoc, ProjectDoc } from '../src/project/model';
import { px } from './helpers';

function scene(parts: Partial<Pick<ProjectDoc['scenes'][0], 'controllers' | 'objects' | 'components'>>, planes = 0, colours: Record<string, string> = {}) {
  const p: ProjectDoc = createTestProject();
  const s = p.scenes[0];
  s.globals.find((n) => n.type === 'display')!.props.planes = planes;
  Object.assign(s.globals.find((n) => n.type === 'palette')!.props, colours);
  Object.assign(s, parts);
  migrateProject(p);
  const r = new Runner();
  r.load(sceneProgram(() => p, s.id));
  return { p, s, r };
}
const node = (type: string, props: Record<string, unknown> = {}, id = type, extra: Partial<NodeDoc> = {}) => {
  const n = createNode(type, id);
  Object.assign(n.props, props);
  return Object.assign(n, extra);
};

describe('register blending', () => {
  it('colours blend per RGB channel and clamp at 0 / 15', () => {
    expect(blendReg(0x180, 0x123, 0x111, 'add', 'color')).toBe(0x234);
    expect(blendReg(0x180, 0xf00, 0x100, 'add', 'color')).toBe(0xf00);
    expect(blendReg(0x180, 0x123, 0x111, 'subtract', 'color')).toBe(0x012);
    expect(blendReg(0x180, 0x123, 0x1ff, 'subtract', 'color')).toBe(0x000);
    expect(blendReg(0x180, 0x123, 0xabc, 'replace', 'color')).toBe(0xabc);
  });
  it('a number on a colour is a grey step; BPLCON1 scroll clamps to 0–15 on both playfields', () => {
    expect(blendReg(0x180, 0x123, 2, 'add', 'num')).toBe(0x345);
    expect(blendReg(0x102, 0, 7, 'replace', 'num')).toBe(0x77);
    expect(blendReg(0x102, 0x77, 20, 'add', 'num')).toBe(0xff);
    expect(blendReg(0x108, 0, -2, 'add', 'num')).toBe(0xfffe); // modulo: signed 16-bit, even
  });
});

describe('controllers stack', () => {
  it('two gradients on COLOR00: the top one ADDs into the one below, and only changed lines become copper MOVEs', () => {
    const sky = node('gradient', { colorA: '$100', colorB: '$100', steps: 2 }, 'sky');
    const glow = node('gradient', { blend: 'add', colorA: '$020', colorB: '$020', y: 50, height: 20, steps: 2 }, 'glow');
    const { r } = scene({ controllers: [glow, sky] }); // index 0 = top
    const res = r.render(0);
    expect(px(r, 10, 10)).toBe(0x100);
    expect(px(r, 10, 55)).toBe(0x120);
    expect(px(r, 10, 80)).toBe(0x100);
    // one MOVE for the base at list start, one at line 0, one at 50, one at 70: far fewer than 256
    expect(res.budget.pct.cop).toBeLessThan(1);
  });

  it('subtract darkens; a hidden controller does nothing', () => {
    const base = node('gradient', { colorA: '$888', colorB: '$888', steps: 2 }, 'base');
    const dark = node('gradient', { blend: 'subtract', colorA: '$444', colorB: '$444', y: 0, height: 100, steps: 2 }, 'dark');
    const off = node('gradient', { visible: false, colorA: '$F00', colorB: '$F00' }, 'off');
    const { r } = scene({ controllers: [off, dark, base] });
    r.render(0);
    expect(px(r, 10, 10)).toBe(0x444);
    expect(px(r, 10, 150)).toBe(0x888);
  });

  it('a sine deformer on BPLCON1 shifts bitplane pixels per line (the screen wobbles)', () => {
    const bob = node('bob', { x: 100, y: 0, size: '32', animSpeed: 0, colStart: 1, minterm: 'copy' });
    const sine = node('sine', { target: 'BPLCON1', amplitude: 7, offset: 7, wavelength: 32, speed: 0 });
    const still = scene({ objects: [bob] }, 2, { col01: '$F00', col02: '$F00', col03: '$F00', col04: '$F00' });
    still.r.render(0);
    const wob = scene({ objects: [structuredClone(bob)], controllers: [sine] }, 2, { col01: '$F00', col02: '$F00', col03: '$F00', col04: '$F00' });
    const res = wob.r.render(0);
    // Left edge of the bob at line 8 (sine peak, scroll 14) sits further right than at line 24 (trough, scroll 0).
    const edge = (r: Runner, y: number) => { for (let x = 90; x < 140; x++) if (px(r, x, y) !== 0x113) return x; return -1; };
    expect(edge(wob.r, 8) - edge(still.r, 8)).toBeGreaterThan(edge(wob.r, 24) - edge(still.r, 24));
    expect(res.budget.pct.cop).toBeGreaterThan(0.5); // one MOVE per line
    expect(res.breakdown.find((l) => l.id === 'sine')!.copper).toBeGreaterThan(0);
  });
});

describe('script component', () => {
  it('set() overrides the parent property; keys and behaviours lose', () => {
    const s = node('sprite', { x: 10, y: 10, animSpeed: 0 });
    s.tracks.y = [{ f: 0, v: 10, e: 'linear' }, { f: 100, v: 200, e: 'linear' }];
    const sc = node('script', { code: "set('y', 100); set('x', get('x') + 5);" }, 'sc', { parent: 'sprite' });
    const { r } = scene({ objects: [s], components: [sc] }, 0, { col17: '$FFF', col18: '$FFF', col19: '$FFF' });
    const res = r.render(50);
    expect(px(r, 15 + 8, 108)).toBe(0xfff); // override: y 100, x 10 + 5
    expect(px(r, 15 + 8, 118)).toBe(0x113); // keyed y would be 105: row 118 inside; overridden it is below the sprite
    expect(res.breakdown.find((l) => l.id === 'sc')!.cpu).toBeGreaterThan(0);
  });

  it('reg() blends a register line into the copper list', () => {
    const sc = node('script', { code: "for (let l = 20; l < 40; l++) reg('COLOR00', l, '$0F0');" }, 'sc', { parent: 'display' });
    const { r } = scene({ components: [sc] });
    r.render(0);
    expect(px(r, 10, 30)).toBe(0x0f0);
    expect(px(r, 10, 50)).toBe(0x113);
  });

  it('a broken script warns instead of crashing', () => {
    const sc = node('script', { code: 'this is not code' }, 'sc', { parent: 'display' });
    const { r } = scene({ components: [sc] });
    const res = r.render(0);
    expect(res.warnings.some((w) => w.code === 'script-sc')).toBe(true);
  });
});

describe('bob blits', () => {
  const COLS = { col01: '$111', col02: '$222', col03: '$333', col04: '$444', col05: '$555', col06: '$666', col07: '$777' };
  const cost = (props: Record<string, unknown>) => scene({ objects: [node('bob', { colStart: 4, ...props })] }, 4, COLS).r.render(0).breakdown.find((l) => l.id === 'bob')!.blit;

  it('minterm channels set the price: copy < or < cookie-cut', () => {
    expect(cost({ minterm: 'copy' })).toBeLessThan(cost({ minterm: 'or' }));
    expect(cost({ minterm: 'or' })).toBeLessThan(cost({ minterm: 'cookie' }));
  });
  it('blitting into 2 of 4 planes halves the cost and leaves the other planes alone', () => {
    expect(cost({ planes: 'low' })).toBe(cost({ planes: 'all' }) / 2);
    const under = node('bob', { x: 100, y: 100, colStart: 4, animSpeed: 0, minterm: 'copy' }, 'under'); // colour 4..7 = planes 3(+1,2)
    const over = node('bob', { x: 100, y: 100, colStart: 1, animSpeed: 0, planes: 'low', minterm: 'copy' }, 'over');
    const { r } = scene({ objects: [over, under] }, 4, COLS);
    r.render(0);
    const c = px(r, 108, 108);
    expect(c & 0x400).toBe(0x400); // plane 3 bit from the bob underneath survived
  });
});
