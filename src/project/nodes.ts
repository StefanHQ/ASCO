/* Node types: what a node is, which properties it has, and how it drives the hardware. */

import type { HardwareAPI } from '../api/api';
import type { Color } from './color';
import { PROP_TYPES, type PropDef } from './props';
import { sample } from './keys';
import type { NodeDoc, ProjectDoc, ProjectSettings, SceneDoc } from './model';
import { DEFAULT_SETTINGS } from './model';

/** What a node type sees while it runs at beam frame f. Every property has its own ticks. */
export interface NodeContext {
  node: NodeDoc;
  f: number;
  /** Value the screen shows for this property now (its own update rate applied). */
  get<T = unknown>(prop: string): T;
  animated(prop: string): boolean;
  /** Does this property update on this frame? If not, its hardware writes are free (registers keep their value). */
  ticks(prop: string): boolean;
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
      if (!n.animated(p)) continue;
      const write = () => api.w(0x180 + i * 2, n.get<Color>(p).value); // move.w #$RGB,COLORnn
      if (n.ticks(p)) write();
      else api.uncharged(write);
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

// ---------- ticks (update rates) ----------

/** Effective ticks of a property: track setting, else node, else scene. And where it comes from. */
export function effectiveTicks(s: SceneDoc, n: NodeDoc, prop: string): { ticks: number; from: 'track' | 'node' | 'scene' } {
  const tr = n.trackTicks?.[prop];
  if (tr) return { ticks: tr, from: 'track' };
  if (n.ticks) return { ticks: n.ticks, from: 'node' };
  return { ticks: Math.max(1, s.updateEvery || 1), from: 'scene' };
}

/** Effective ticks of a node (node setting, else scene). */
export const nodeTicks = (s: SceneDoc, n: NodeDoc) => n.ticks || Math.max(1, s.updateEvery || 1);

/** For something that updates every `ticks` VBLs: the frame its value comes from, its update number, and whether it updates now. */
export function tickTime(ticks: number, f: number) {
  const step = Math.max(1, ticks);
  const tu = f - (((f % step) + step) % step);
  return { tu, tick: tu / step, update: tu === f };
}

/** Typed value of a property at frame f (keys if animated, else the static value). tick = update number (flicker). */
export function propValue<T = unknown>(n: NodeDoc, prop: string, f: number, tick = f, flicker = true): T {
  const d = propDef(n, prop);
  const T = PROP_TYPES[d.type];
  const fallback = T.parse(n.props[prop] ?? d.default);
  return sample(n.tracks[prop], f, fallback, T.parse, T.lerp as (a: unknown, b: unknown, t: number, d?: number) => typeof fallback, tick, flicker) as T;
}

/** Is flicker active on this property? Always at 50 Hz; slower only if the project allows it. */
export function flickerOn(s: SceneDoc, n: NodeDoc, prop: string, settings: ProjectSettings = DEFAULT_SETTINGS) {
  return effectiveTicks(s, n, prop).ticks === 1 || settings.flickerBelow50fps !== 'off';
}

/** What the screen shows for a property at frame f, with its own update rate applied. */
export function valueOnScreen<T = unknown>(s: SceneDoc, n: NodeDoc, prop: string, f: number, settings: ProjectSettings = DEFAULT_SETTINGS): T {
  const { tu, tick } = tickTime(effectiveTicks(s, n, prop).ticks, f);
  return propValue<T>(n, prop, tu, tick, flickerOn(s, n, prop, settings));
}

export function nodeContext(s: SceneDoc, n: NodeDoc, f: number, settings: ProjectSettings = DEFAULT_SETTINGS): NodeContext {
  return {
    node: n,
    f,
    get: (p) => valueOnScreen(s, n, p, f, settings),
    animated: (p) => isAnimated(n, p),
    ticks: (p) => tickTime(effectiveTicks(s, n, p).ticks, f).update,
  };
}

/** Animated properties with at least one flicker segment, with their effective ticks. */
export function flickerTracks(s: SceneDoc): { path: string; ticks: number }[] {
  const out: { path: string; ticks: number }[] = [];
  for (const n of s.globals)
    for (const [p, keys] of Object.entries(n.tracks))
      if (keys.some((k) => k.i === 'flicker' && k.e !== 'hold')) out.push({ path: `${n.id}.${p}`, ticks: effectiveTicks(s, n, p).ticks });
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
