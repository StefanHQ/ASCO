/* Turns a scene into a Program for the virtual Amiga: each node type drives its own hardware.
 * Things run asynchronously, like on a real Amiga: every property track has its own ticks
 * (e.g. a sprite moving at 50 Hz while its animation runs at 12.5 Hz). */

import type { Program } from '../api/program';
import type { Warning } from '../core/budget';
import { fpsLabel, settingsOf, type ProjectDoc } from './model';
import { flickerTracks, nodeContext, nodeType } from './nodes';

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
      const { p, s } = get();
      for (const n of s.globals) nodeType(n).init(api, nodeContext(s, n, 0, settingsOf(p)));
    },
    frame(api, t) {
      // Each property only does (charged) work on its own tick frames. In between, registers keep
      // their values; node types re-apply them for free so any frame can be rendered on its own.
      const { p, s } = get();
      for (const n of s.globals) nodeType(n).frame(api, nodeContext(s, n, t, settingsOf(p)));
    },
    warnings() {
      const { p, s } = get();
      const slow = flickerTracks(s).filter((x) => x.ticks > 1);
      if (!slow.length) return [];
      const list = slow.map((x) => `${x.path} (${fpsLabel(x.ticks)} fps)`).join(', ');
      const w: Warning =
        settingsOf(p).flickerBelow50fps === 'off'
          ? { level: 'info', code: 'flicker-off', text: `Flicker is turned off below 50 fps (project setting): ${list} play as normal fades.` }
          : { level: 'warn', code: 'flicker-below-50', text: `Flicker on ${list}: optical blending needs 50 fps (Full ticks), so it will show as visible flashing.` };
      return [w];
    },
  };
}
