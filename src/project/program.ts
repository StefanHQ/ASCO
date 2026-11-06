/* Turns a scene into a Program for the virtual Amiga: each node type drives its own hardware. */

import type { Program } from '../api/program';
import type { SceneDoc } from './model';
import { nodeContext, nodeType, sceneTime } from './nodes';

export function sceneProgram(getScene: () => SceneDoc): Program {
  return {
    init(api) {
      api.w('DMACON', 0x7fff); // no bitplanes yet: the display shows col00
      for (const n of getScene().globals) nodeType(n).init(api, nodeContext(n, 0));
    },
    frame(api, t) {
      const s = getScene();
      const { tu, tick, update } = sceneTime(s, t);
      // At 25 fps the scene only does work every 2nd vertical blank. In between, the registers simply
      // keep their values; we re-apply them for free so any frame can be rendered on its own (scrubbing).
      if (!update) api.charging = false;
      for (const n of s.globals) nodeType(n).frame(api, nodeContext(n, tu, tick));
      api.charging = true;
    },
  };
}
