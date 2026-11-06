/* Turns a scene into a Program for the virtual Amiga: each node type drives its own hardware. */

import type { Program } from '../api/program';
import type { Warning } from '../core/budget';
import { flickerActive, settingsOf, type ProjectDoc } from './model';
import { flickerPaths, nodeContext, nodeType, sceneTime } from './nodes';

const FPS_LABEL: Record<number, string> = { 1: '50', 2: '25', 3: '16.7', 4: '12.5' };

export function sceneProgram(getProject: () => ProjectDoc, sceneId: string): Program {
  const get = () => {
    const p = getProject();
    const s = p.scenes.find((x) => x.id === sceneId);
    if (!s) throw new Error(`No scene "${sceneId}"`);
    return { p, s };
  };
  return {
    init(api) {
      api.w('DMACON', 0x7fff); // no bitplanes yet: the display shows col00
      for (const n of get().s.globals) nodeType(n).init(api, nodeContext(n, 0));
    },
    frame(api, t) {
      const { p, s } = get();
      const { tu, tick, update } = sceneTime(s, t);
      const flicker = flickerActive(p, s);
      // At 25 fps the scene only does work every 2nd vertical blank. In between, the registers simply
      // keep their values; we re-apply them for free so any frame can be rendered on its own (scrubbing).
      if (!update) api.charging = false;
      for (const n of s.globals) nodeType(n).frame(api, nodeContext(n, tu, tick, flicker));
      api.charging = true;
    },
    warnings() {
      const { p, s } = get();
      const paths = flickerPaths(s);
      if (!paths.length || (s.updateEvery || 1) === 1) return [];
      const fps = FPS_LABEL[s.updateEvery] ?? String(50 / s.updateEvery);
      const list = paths.join(', ');
      const w: Warning =
        settingsOf(p).flickerBelow50fps === 'off'
          ? { level: 'info', code: 'flicker-off', text: `Flicker is turned off below 50 fps (project setting): ${list} play as normal fades.` }
          : { level: 'warn', code: 'flicker-below-50', text: `Flicker at ${fps} fps on ${list}: optical blending needs 50 fps, so it will show as visible flashing.` };
      return [w];
    },
  };
}
