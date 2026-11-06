/* Turns a scene into a Program for the virtual Amiga.
 * Hardware mapping (what a real 68000 would do):
 *  - static colours: written once at startup (free per frame)
 *  - animated colours: move.w #value,COLORnn in the vertical blank, every frame (12 cycles each) */

import type { Program } from '../api/program';
import { colorPath, type SceneDoc } from './model';
import { lerpColor, valueAt } from './keys';

export const isColorAnimated = (s: SceneDoc, i: number) => (s.tracks[colorPath(i)]?.length ?? 0) > 0;

export const colorAt = (s: SceneDoc, i: number, f: number) =>
  valueAt(s.tracks[colorPath(i)], f, s.globals.palette.colors[i], lerpColor);

export function sceneProgram(getScene: () => SceneDoc): Program {
  return {
    init(api) {
      api.w('DMACON', 0x7fff); // no bitplanes yet: the display shows COLOR00
      const s = getScene();
      for (let i = 0; i < 32; i++) if (!isColorAnimated(s, i)) api.w(0x180 + i * 2, s.globals.palette.colors[i]);
    },
    frame(api, t) {
      const s = getScene();
      for (let i = 0; i < 32; i++) if (isColorAnimated(s, i)) api.w(0x180 + i * 2, colorAt(s, i, t));
    },
  };
}
