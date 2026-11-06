/* Shared types for node types (effects, globals). Type-only module: no runtime code. */

import type { HardwareAPI } from '../api/api';
import type { NodeDoc, SceneDoc } from './model';
import type { PropDef } from './props';
import type { CopperComposer, Playfield } from './frame';

/** Shared per-frame hardware resources that several nodes draw into. */
export interface FrameFx {
  /** All copper effects add their changes here; merged into one copper list by beam position. */
  copper: CopperComposer;
  /** Shared chunky playfield (colour indices). Converted to bitplanes at the end of the frame. */
  pf: Playfield;
  /** Bitplanes the Display node enables (0 = copper only). */
  planes: number;
  /** Report a problem the hardware can't see (shown in the Budget panel). */
  warn(code: string, text: string): void;
  /** Hardware sprite channels claimed this frame → name of the node using it. */
  sprites: Map<number, string>;
}

/** What a node type sees while it runs at beam frame f. */
export interface NodeContext {
  node: NodeDoc;
  scene: SceneDoc;
  /** Beam frame (50 per second). */
  f: number;
  /** Node time in seconds, rounded down to the node's own ticks. */
  t: number;
  /** Does the node tick (do charged work) on this frame? */
  update: boolean;
  /** Value of a property as the screen shows it now (keys, behaviours and its own ticks applied). */
  get<T = unknown>(prop: string): T;
  /** Has keys or behaviours. */
  animated(prop: string): boolean;
  /** Does this property tick on this frame? */
  ticks(prop: string): boolean;
  /** Value of a property at another frame (for trails / stagger). */
  at<T = unknown>(prop: string, f: number): T;
  /** Time in seconds, rounded down to this property's own ticks (e.g. sprite animation at Quarter). */
  propTime(prop: string): number;
  /** Per-node scratch data kept from init() through every frame (chip addresses, tables). Reset on reload. */
  state: Record<string, unknown>;
  fx: FrameFx;
}

export interface NodeType {
  type: string;
  label: string;
  glyph: string;
  /** Global (one per scene, e.g. Palette) or object (effects in the layer stack). */
  kind: 'global' | 'object';
  /** One line for the Add menu and the inspector. */
  desc: string;
  props: PropDef[];
  /** One-off hardware setup (static properties). Not charged. */
  init?(api: HardwareAPI, n: NodeContext): void;
  /** Per-frame work. Charged to the budget only on frames where the node ticks and something moves. */
  frame(api: HardwareAPI, n: NodeContext): void;
  /** True if the node does new work every tick even without keys or behaviours (e.g. speed ≠ 0). */
  moving?(n: NodeContext): boolean;
}
