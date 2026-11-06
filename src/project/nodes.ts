/* Node helpers: lookup, property evaluation (keys → behaviours → ticks), contexts, project factories. */

import { NODE_TYPES } from './registry';
import './fx'; // registers all node types
import { PROP_TYPES, type PropDef } from './props';
import { sample } from './keys';
import { applyBehaviours } from './behaviours';
import { allNodes, DEFAULT_SETTINGS, FPS, type NodeDoc, type ProjectDoc, type ProjectSettings, type SceneDoc } from './model';
import type { FrameFx, NodeContext } from './types';

export type { NodeContext, NodeType, FrameFx } from './types';
export { NODE_TYPES } from './registry';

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

export const hasKeys = (n: NodeDoc, prop: string) => (n.tracks[prop]?.length ?? 0) > 0;
export const activeBehaviours = (n: NodeDoc, prop: string) => (n.behaviours?.[prop] ?? []).filter((b) => b.enabled !== false);
/** Animated = has keys or behaviours. */
export const isAnimated = (n: NodeDoc, prop: string) => hasKeys(n, prop) || activeBehaviours(n, prop).length > 0;
/** Does anything on this node change over time? */
export const isDynamic = (n: NodeDoc) => nodeType(n).props.some((p) => isAnimated(n, p.key));
export const behaviourCount = (n: NodeDoc) => Object.keys(n.behaviours ?? {}).reduce((a, k) => a + activeBehaviours(n, k).length, 0);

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

// ---------- values ----------

/** Typed value of a property at frame f: keys (or static value), then behaviours, then the type's limits.
 *  tick = update number (flicker); flicker = false plays flicker keys as normal. */
export function propValue<T = unknown>(n: NodeDoc, prop: string, f: number, tick = f, flicker = true, behaviours = true): T {
  const d = propDef(n, prop);
  const T = PROP_TYPES[d.type];
  const fallback = T.parse(n.props[prop] ?? d.default);
  let v = sample(n.tracks[prop], f, fallback, T.parse, T.lerp as (a: unknown, b: unknown, t: number, d?: number) => typeof fallback, tick, flicker) as unknown;
  if (d.type === 'number') {
    let x = behaviours ? applyBehaviours(n.behaviours?.[prop], v as number, f / FPS) : (v as number);
    if (d.min !== undefined && x < d.min) x = d.min;
    if (d.max !== undefined && x > d.max) x = d.max;
    if (d.int) x = Math.round(x);
    v = x;
  }
  return v as T;
}

/** Is flicker active on this property? Always at 50 Hz; slower only if the project allows it. */
export function flickerOn(s: SceneDoc, n: NodeDoc, prop: string, settings: ProjectSettings = DEFAULT_SETTINGS) {
  return effectiveTicks(s, n, prop).ticks === 1 || settings.flickerBelow50fps !== 'off';
}

/** The keyed / static value before behaviours (what the inspector edits). */
export const baseValue = <T = unknown>(n: NodeDoc, prop: string, f: number): T => propValue<T>(n, prop, f, f, false, false);

/** What the screen shows for a property at frame f, with its own update rate applied. */
export function valueOnScreen<T = unknown>(s: SceneDoc, n: NodeDoc, prop: string, f: number, settings: ProjectSettings = DEFAULT_SETTINGS): T {
  const { tu, tick } = tickTime(effectiveTicks(s, n, prop).ticks, f);
  return propValue<T>(n, prop, tu, tick, flickerOn(s, n, prop, settings));
}

const NO_FX = null as unknown as FrameFx;

export function nodeContext(s: SceneDoc, n: NodeDoc, f: number, settings: ProjectSettings = DEFAULT_SETTINGS, fx: FrameFx = NO_FX, state: Record<string, unknown> = {}): NodeContext {
  const nt = tickTime(nodeTicks(s, n), f);
  return {
    node: n,
    scene: s,
    f,
    t: nt.tu / FPS,
    update: nt.update,
    get: (p) => {
      const o = fx?.overrides.get(n.id);
      return (o && p in o ? o[p] : valueOnScreen(s, n, p, f, settings)) as never;
    },
    animated: (p) => isAnimated(n, p),
    ticks: (p) => tickTime(effectiveTicks(s, n, p).ticks, f).update,
    at: (p, f2) => valueOnScreen(s, n, p, f2, settings),
    propTime: (p) => tickTime(effectiveTicks(s, n, p).ticks, f).tu / FPS,
    state,
    fx,
  };
}

/** Animated properties with at least one flicker segment, with their effective ticks. */
export function flickerTracks(s: SceneDoc): { path: string; ticks: number }[] {
  const out: { path: string; ticks: number }[] = [];
  for (const n of allNodes(s))
    for (const [p, keys] of Object.entries(n.tracks))
      if (keys.some((k) => k.i === 'flicker' && k.e !== 'hold')) out.push({ path: `${n.id}.${p}`, ticks: effectiveTicks(s, n, p).ticks });
  return out;
}

// ---------- factories ----------

export function createNode(type: string, id: string, name?: string): NodeDoc {
  const T = NODE_TYPES[type];
  if (!T) throw new Error(`Unknown node type "${type}"`);
  const props: Record<string, PropDef['default']> = {};
  for (const p of T.props) props[p.key] = p.default;
  return { id, type, name: name ?? T.label, props, tracks: {} };
}

/** A unique id like "plasma-2" within a scene. */
export function newNodeId(s: SceneDoc, base: string) {
  const ids = new Set(allNodes(s).map((n) => n.id));
  if (!ids.has(base)) return base;
  for (let i = 2; ; i++) if (!ids.has(`${base}-${i}`)) return `${base}-${i}`;
}

export function createTestProject(): ProjectDoc {
  return {
    name: 'Testproject',
    settings: { ...DEFAULT_SETTINGS },
    scenes: [{
      id: 'scene-1', name: 'Color anim', length: 250, updateEvery: 1,
      globals: [createNode('palette', 'palette'), createNode('display', 'display')],
      controllers: [],
      objects: [],
      components: [],
    }],
  };
}

/** Bring older or hand-written project JSON up to the current shape. */
export function migrateProject(p: ProjectDoc): ProjectDoc {
  p.settings = { ...DEFAULT_SETTINGS, ...p.settings };
  for (const s of p.scenes) {
    s.updateEvery = s.updateEvery || 1;
    s.objects = s.objects ?? [];
    s.controllers = s.controllers ?? [];
    s.components = s.components ?? [];
    // v2 → v3: effects used to be objects. Controllers move to their stack; playfield drawers attach to Display.
    const display = s.globals.find((n) => n.type === 'display');
    for (const n of [...s.objects]) {
      const T = NODE_TYPES[n.type];
      if (!T || T.kind === 'object') continue;
      s.objects = s.objects.filter((o) => o !== n);
      if (T.kind === 'controller') {
        if ('reg' in n.props) { n.props.target = `COLOR${String(n.props.reg).padStart(2, '0')}`; delete n.props.reg; }
        if (n.type === 'gradient') {
          if ('top' in n.props) { n.props.colorA = n.props.top; delete n.props.top; }
          if ('bottom' in n.props) { n.props.colorB = n.props.bottom; delete n.props.bottom; }
          if (n.tracks.top) { n.tracks.colorA = n.tracks.top; delete n.tracks.top; }
          if (n.tracks.bottom) { n.tracks.colorB = n.tracks.bottom; delete n.tracks.bottom; }
          if ('from' in n.props || 'to' in n.props) {
            const from = Number(n.props.from ?? 0), to = Number(n.props.to ?? 256);
            n.props.y = from; n.props.height = to - from; delete n.props.from; delete n.props.to;
          }
        }
        s.controllers.push(n);
      } else if (T.kind === 'component') { n.parent = display?.id ?? 'display'; s.components.push(n); }
    }
    if (!s.globals.some((n) => n.type === 'palette')) s.globals.unshift(createNode('palette', 'palette'));
    if (!s.globals.some((n) => n.type === 'display')) s.globals.push(createNode('display', 'display'));
    for (const n of allNodes(s)) {
      n.tracks = n.tracks ?? {};
      n.props = n.props ?? {};
      for (const d of NODE_TYPES[n.type]?.props ?? []) if (!(d.key in n.props)) n.props[d.key] = d.default;
    }
  }
  return p;
}
