// First real test: animate one colour over time and see it in the simulator.
import { describe, expect, it } from 'vitest';
import { Runner } from '../src/api/runner';
import { colorPath, createTestProject, type SceneDoc } from '../src/project/model';
import { lerpColor, moveKey, upsertKey, valueAt } from '../src/project/keys';
import { sceneProgram } from '../src/project/program';

function sceneWithFade(): SceneDoc {
  const s = createTestProject().scenes[0];
  s.tracks[colorPath(0)] = [
    { f: 0, v: 0x000, e: 'linear' },
    { f: 50, v: 0xf00, e: 'linear' },
  ];
  return s;
}

describe('keyframes', () => {
  it('colour fades per channel, rounded to OCS 4-bit steps', () => {
    expect(lerpColor(0x000, 0xf00, 0.5)).toBe(0x800);
    expect(lerpColor(0x0f0, 0x00f, 0.5)).toBe(0x088);
  });

  it('holds before the first and after the last key', () => {
    const k = sceneWithFade().tracks[colorPath(0)];
    expect(valueAt(k, -5, 0x123, lerpColor)).toBe(0x000);
    expect(valueAt(k, 80, 0x123, lerpColor)).toBe(0xf00);
    expect(valueAt(undefined, 10, 0x123, lerpColor)).toBe(0x123);
  });

  it('hold ease jumps at the next key', () => {
    const k = sceneWithFade().tracks[colorPath(0)].map((x) => ({ ...x, e: 'hold' as const }));
    expect(valueAt(k, 49, 0, lerpColor)).toBe(0x000);
    expect(valueAt(k, 50, 0, lerpColor)).toBe(0xf00);
  });

  it('edits return new arrays and refuse collisions', () => {
    const k = sceneWithFade().tracks[colorPath(0)];
    const added = upsertKey(k, 25, 0x0f0);
    expect(added.map((x) => x.f)).toEqual([0, 25, 50]);
    expect(k.length).toBe(2);
    expect(moveKey(added, 25, 50)).toBeNull();
    expect(moveKey(added, 25, 30)!.map((x) => x.f)).toEqual([0, 30, 50]);
  });
});

describe('colour animation in the simulator', () => {
  it('$000 at frame 0 → $F00 at frame 50: frame 25 shows $800 on screen', () => {
    const scene = sceneWithFade();
    const r = new Runner();
    r.load(sceneProgram(() => scene));
    r.render(25);
    expect(r.fb.every((c) => c === 0x800)).toBe(true);
    r.render(0);
    expect(r.fb[0]).toBe(0x000);
    r.render(50);
    expect(r.fb[0]).toBe(0xf00);
  });

  it('frames can be rendered in any order (scrubbing)', () => {
    const scene = sceneWithFade();
    const a = new Runner(), b = new Runner();
    a.load(sceneProgram(() => scene));
    b.load(sceneProgram(() => scene));
    for (let f = 0; f <= 30; f++) a.render(f);
    b.render(30);
    expect(a.fb).toEqual(b.fb);
  });

  it('only animated colours cost CPU each frame (one move.w = 12 cycles)', () => {
    const scene = sceneWithFade();
    const r = new Runner();
    r.load(sceneProgram(() => scene));
    r.render(10);
    expect(r.m.st.cpu).toBe(12);
    const res = r.render(10);
    expect(res.budget.verdict).toBe('ok');
    expect(res.warnings).toEqual([]);
  });

  it('a static colour is set once at init and costs nothing per frame', () => {
    const scene = createTestProject().scenes[0];
    const r = new Runner();
    r.load(sceneProgram(() => scene));
    r.render(0);
    expect(r.fb[0]).toBe(scene.globals.palette.colors[0]);
    expect(r.m.st.cpu).toBe(0);
  });
});
