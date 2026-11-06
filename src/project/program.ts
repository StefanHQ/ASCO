/* Turns a scene into a Program for the virtual Amiga: each node type drives its own hardware. */

import type { Program } from '../api/program';
import type { SceneDoc } from './model';
import { nodeContext, nodeType } from './nodes';

export function sceneProgram(getScene: () => SceneDoc): Program {
  return {
    init(api) {
      api.w('DMACON', 0x7fff); // no bitplanes yet: the display shows col00
      for (const n of getScene().globals) nodeType(n).init(api, nodeContext(n, 0));
    },
    frame(api, t) {
      for (const n of getScene().globals) nodeType(n).frame(api, nodeContext(n, t));
    },
  };
}
