/* Registers every node type. Imported once (by nodes.ts) for its side effect. */

import { registerNodeTypes } from '../registry';
import { PaletteNode } from './palette';
import { DisplayNode } from './display';
import { GradientNode, BarsNode, SineNode } from './copperfx';
import { ScriptNode } from './script';
import { PlasmaNode } from './plasma';
import { RotozoomNode, ScrollerNode, StarsNode } from './chunkyfx';
import { BobNode, SpriteNode } from './sprites';

registerNodeTypes([PaletteNode, DisplayNode, GradientNode, BarsNode, SineNode, SpriteNode, BobNode, ScriptNode, PlasmaNode, RotozoomNode, ScrollerNode, StarsNode]);

export { PaletteNode, DisplayNode, SpriteNode, BobNode, GradientNode, BarsNode, SineNode, ScriptNode, PlasmaNode, RotozoomNode, ScrollerNode, StarsNode };
export { DEFAULT_PALETTE } from './palette';
