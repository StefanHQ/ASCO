import { FB_W, H0, V0 } from '../src/core/constants';
import { Runner } from '../src/api/runner';
import type { HardwareAPI } from '../src/api/api';

/** Pixel colour at screen coordinates (0,0 = top-left of a standard $2C81 PAL screen). */
export function px(r: Runner, x: number, y: number): number {
  return r.fb[(y + 0x2c - V0) * FB_W + (x + 0x81 - H0)];
}

/** Pixel colour at raw beam coordinates (line, lowres h). */
export function beam(r: Runner, line: number, h: number): number {
  return r.fb[(line - V0) * FB_W + (h - H0)];
}

/** Run a throwaway program: init once, then frames 0..frames-1. */
export function run(init: (api: HardwareAPI) => void, frame: (api: HardwareAPI, t: number) => void = () => {}, frames = 1) {
  const r = new Runner();
  r.load({ init, frame });
  let res = r.render(0);
  for (let i = 1; i < frames; i++) res = r.render(i);
  return { r, res };
}
