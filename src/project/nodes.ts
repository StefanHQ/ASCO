/* Node types: what a node is, which properties it has, and how it drives the hardware. */

import type { HardwareAPI } from '../api/api';
import type { Color } from './color';
import { PROP_TYPES, type PropDef } from './props';
import { sample } from './keys';
import type { NodeDoc, ProjectDoc, SceneDoc } from './model';
import { DEFAULT_SETTINGS } from './model';

/** What a node type sees while it runs: its properties evaluated at frame t. */
export interface NodeContext {
  node: NodeDoc;
  /** Frame the values are taken from (rounded down to the scene's update rate). */
  t: number;
  get<T = unknown>(prop: string): T;
  animated(prop: string): boolean;
}

export interface NodeType {
  type: string;
  label: string;
  glyph: string;
  props: PropDef[];
  /** One-off hardware setup (static properties). Not charged. */
  init(api: HardwareAPI, n: NodeContext): void;
  /** Per-frame hardware work (animated properties). Charged to the budget. */
  frame(api: HardwareAPI, n: NodeContext): void;
}

const pad2 = (i: number) => String(i).padStart(2, '0');

/** Palette from the Copperline editor prototype. */
export const DEFAULT_PALETTE = [
  '$113', '$000', '$444', '$888', '$CCC', '$FFF', '$400', '$800', '$C20', '$F60', '$FA0', '$FE8',
  '$013', '$036', '$06A', '$0AF', '$6DF', '$BFF', '$030', '$070', '$3B0', '$8F4', '$303', '$707',
  '$B2B', '$F6F', '$430', '$860', '$CA2', '$FF6', '$0F8', '$F08',
];

/** Palette: the 32 colour registers. Static colours are set once; animated ones cost one move.w per frame. */
export const PaletteNode: NodeType = {
  type: 'palette',
  label: 'Palette',
  glyph: '▦',
  props: DEFAULT_PALETTE.map((d, i) => ({ key: `col${pad2(i)}`, label: `col${pad2(i)}`, type: 'color', default: d, animatable: true, hw: `COLOR${pad2(i)}` })),
  init(api, n) {
    for (let i = 0; i < 32; i++) {
      const p = `col${pad2(i)}`;
      if (!n.animated(p)) api.w(0x180 + i * 2, n.get<Color>(p).value);
    }
  },
  frame(api, n) {
    for (let i = 0; i < 32; i++) {
      const p = `col${pad2(i)}`;
      if (n.animated(p)) api.w(0x180 + i * 2, n.get<Color>(p).value); // move.w #$RGB,COLORnn
    }
  },
};

export const NODE_TYPES: Record<string, NodeType> = { palette: PaletteNode };

export const nodeType = (n: NodeDoc) => {
  const t = NODE_TYPES[n.type];
  if (!t) throw new Error(`Unknown node type "${n.type}"`);
  return t;
};

export function propDef(n: NodeDoc, prop: string): PropDef {
  const d = nodeType(n).props.find((p) => p.key === prop);
  if (!d) throw new Error(`${n.name} has no property "${prop}"`);
  return d;
}

export const isAnimated = (n: NodeDoc, prop: string) => (n.tracks[prop]?.length ?? 0) > 0;

/** Typed value of a property at frame f (keys if animated, else the static value). tick = update number (flicker). */
export function propValue<T = unknown>(n: NodeDoc, prop: string, f: number, tick = f, flicker = true): T {
  const d = propDef(n, prop);
  const T = PROP_TYPES[d.type];
  const fallback = T.parse(n.props[prop] ?? d.default);
  return sample(n.tracks[prop], f, fallback, T.parse, T.lerp as (a: unknown, b: unknown, t: number, d?: number) => typeof fallback, tick, flicker) as T;
}

/** Scene time at beam frame f: the frame values come from, the update number, and whether the scene updates now. */
export function sceneTime(s: SceneDoc, f: number) {
  const step = Math.max(1, s.updateEvery || 1);
  const tu = f - (((f % step) + step) % step);
  return { tu, tick: tu / step, update: tu === f };
}

/** What the screen shows for a property at frame f, with the scene's update rate applied.
 *  flicker = false when the project turns flicker off below 50 fps (see flickerActive). */
export function valueOnScreen<T = unknown>(s: SceneDoc, n: NodeDoc, prop: string, f: number, flicker = true): T {
  const { tu, tick } = sceneTime(s, f);
  return propValue<T>(n, prop, tu, tick, flicker);
}

export function nodeContext(n: NodeDoc, t: number, tick = t, flicker = true): NodeContext {
  return { node: n, t, get: (p) => propValue(n, p, t, tick, flicker), animated: (p) => isAnimated(n, p) };
}

/** Properties in a scene that have at least one flicker key, as "node.prop" paths. */
export function flickerPaths(s: SceneDoc): string[] {
  const out: string[] = [];
  for (const n of s.globals) for (const [p, keys] of Object.entries(n.tracks)) if (keys.some((k) => k.i === 'flicker' && k.e !== 'hold')) out.push(`${n.id}.${p}`);
  return out;
}

export function createNode(type: string, id: string, name?: string): NodeDoc {
  const T = NODE_TYPES[type];
  const props: Record<string, PropDef['default']> = {};
  for (const p of T.props) props[p.key] = p.default;
  return { id, type, name: name ?? T.label, props, tracks: {} };
}

export function createTestProject(): ProjectDoc {
  return {
    name: 'Testproject',
    settings: { ...DEFAULT_SETTINGS },
    scenes: [{ id: 'scene-1', name: 'Color anim', length: 250, updateEvery: 1, globals: [createNode('palette', 'palette')] }],
  };
}
