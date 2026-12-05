/* Project data: what the user builds. Plain JSON, so it can be saved, diffed and edited by an AGENT.
 * Hierarchy: Project › Scene › Globals (Palette, Display) + Objects (effects, layer stack) › properties */

import type { Json } from './props';
import type { BehaviourDoc } from './behaviours';

export const FPS = 50; // PAL

/** Timing of the segment to the next key. hold = jump at the next key. */
export type Ease = 'linear' | 'in' | 'out' | 'inout' | 'hold';

/** How in-between values are made. flicker = temporal dithering between the two nearest hardware values. */
export type Interp = 'normal' | 'flicker';

/** A keyframe: value v (JSON form of the property type) at frame f.
 *  e and i describe the segment from this key to the next one. */
export interface Key {
  f: number;
  v: Json;
  e: Ease;
  /** Omitted = normal. */
  i?: Interp;
}

/** A node in the scene: a typed thing with properties, like a Unity GameObject with one component. */
export interface NodeDoc {
  id: string;
  type: string;
  name: string;
  /** Property values used when not animated. */
  props: Record<string, Json>;
  /** Keyframes per property. A property with keys is animated. */
  tracks: Record<string, Key[]>;
  /** Ticks: update every N vertical blanks (1 = 50 Hz, 2 = 25, 4 = 12.5). Omitted = inherit from the scene. */
  ticks?: number;
  /** Ticks per property track. Omitted = inherit from the node. */
  trackTicks?: Record<string, number>;
  /** Behaviours (Cavalry style) per property, applied after keys. */
  behaviours?: Record<string, BehaviourDoc[]>;
  /** Components only: id of the node this component is attached to (Unity style). */
  parent?: string;
}

/** Ticks options for nodes and tracks (VBLs per update). The scene rate also allows 3 (16.7 fps). */
export const TICK_OPTIONS: [number, string][] = [[1, 'Full'], [2, 'Half'], [4, 'Quarter']];
const FPS_LABELS: Record<number, string> = { 1: '50', 2: '25', 3: '16.7', 4: '12.5' };
/** "25" for 2 ticks. */
export const fpsLabel = (ticks: number) => FPS_LABELS[ticks] ?? (50 / ticks).toFixed(1);

export interface SceneDoc {
  id: string;
  name: string;
  /** Length in frames (50 per second). */
  length: number;
  /** Scene rate (the main loop): every Nth vertical blank (1 = 50 fps, 2 = 25, 3 = 16.7, 4 = 12.5).
   *  The default ticks for everything in the scene; nodes and tracks can override it. */
  updateEvery: number;
  /** Registers: scene-level hardware state shared by everything on screen (palette, display). */
  globals: NodeDoc[];
  /** Controllers (Cavalry style): global objects that drive registers per line (gradients, sine deformers…).
   *  A stack: index 0 is on top. They blend (replace / add / subtract) and the sum becomes the copper list. */
  controllers: NodeDoc[];
  /** Objects: sprites and bobs, a layer stack: index 0 is the front (drawn last). */
  objects: NodeDoc[];
  /** Components (Unity style), each attached to a node by `parent`: scripts and playfield drawers. */
  components: NodeDoc[];
}

export interface ProjectSettings {
  /** Flicker (optical blending) needs 50 fps. Below that: keep it and warn, or play it as normal interpolation. */
  flickerBelow50fps: 'warn' | 'off';
}

export const DEFAULT_SETTINGS: ProjectSettings = { flickerBelow50fps: 'warn' };

export interface ProjectDoc {
  name: string;
  settings?: ProjectSettings;
  scenes: SceneDoc[];
}

export const settingsOf = (p: ProjectDoc): ProjectSettings => ({ ...DEFAULT_SETTINGS, ...p.settings });


/** Address of a property, the same as in the API: "palette.col00". */
export type PropPath = string;
export const propPath = (nodeId: string, prop: string): PropPath => `${nodeId}.${prop}`;
export function splitPath(p: PropPath): [string, string] {
  const i = p.indexOf('.');
  return [p.slice(0, i), p.slice(i + 1)];
}

export const allNodes = (s: SceneDoc): NodeDoc[] => [...s.globals, ...(s.controllers ?? []), ...(s.objects ?? []), ...(s.components ?? [])];
export type Group = 'globals' | 'controllers' | 'objects' | 'components';
export const GROUPS: Group[] = ['globals', 'controllers', 'objects', 'components'];
/** Which list of the scene a node lives in. */
export const groupOf = (s: SceneDoc, id: string): Group | undefined => GROUPS.find((g) => (s[g] ?? []).some((n) => n.id === id));
/** Components attached to a node, in order (index 0 = runs last, on top). */
export const componentsOf = (s: SceneDoc, id: string) => (s.components ?? []).filter((c) => c.parent === id);
export const findNode = (s: SceneDoc, id: string) => allNodes(s).find((n) => n.id === id);
export const isGlobal = (s: SceneDoc, id: string) => s.globals.some((n) => n.id === id);
