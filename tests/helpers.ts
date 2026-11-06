import { FB_W, H0, V0 } from '../src/core/constants';
import { Runner } from '../src/api/runner';
import type { SceneAPI } from '../src/api/api';
import type { Scene } from '../src/api/scene';

/** Pixel colour at screen coordinates (0,0 = top-left of a standard $2C81 PAL screen). */
export function px(r: Runner, x: number, y: number): number {
  return r.fb[(y + 0x2c - V0) * FB_W + (x + 0x81 - H0)];
}

/** Pixel colour at raw beam coordinates (line, lowres h). */
export function beam(r: Runner, line: number, h: number): number {
  return r.fb[(line - V0) * FB_W + (h - H0)];
}

/** Run a throwaway scene: init once, then `frames` frames. */
export function run(init: (api: SceneAPI) => void, frame: (api: SceneAPI, t: number) => void = () => {}, frames = 1) {
  const r = new Runner();
  const scene: Scene = { id: 't', name: 't', desc: '', controls: [], params: {}, init, frame };
  r.load(() => scene);
  let res = r.step();
  for (let i = 1; i < frames; i++) res = r.step();
  return { r, res };
}
