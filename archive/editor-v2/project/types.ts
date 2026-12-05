/* Shared types for node types (effects, globals). Type-only module: no runtime code. */

import type { HardwareAPI } from '../api/api';
import type { NodeDoc, SceneDoc } from './model';
import type { PropDef } from './props';
import type { CopperComposer, Playfield } from './frame';
import type { RegisterField } from './regfield';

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
  /** Sprite pairs (0–3) that go behind the playfield this frame (BPLCON2 PF2P). */
  spritesBehind: Set<number>;
  /** Per-line register values all controllers blend into; compiled into the copper list at the end. */
  field: RegisterField;
  /** Values scripts set on nodes this frame (node id → prop → value). They win over keys and behaviours. */
  overrides: Map<string, Record<string, unknown>>;
  /** Charge CPU cycles to the node running now. */
  cpu(cycles: number): void;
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
  /** global: registers (one per scene: Palette, Display) · controller: drives registers per line (Cavalry style)
   *  · object: sprite or bob · component: attached to a node (Unity style: scripts, playfield drawers). */
  kind: 'global' | 'controller' | 'object' | 'component';
  /** Components: node types it can attach to (omitted = any). */
  attachTo?: string[];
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
