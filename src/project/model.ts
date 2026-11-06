/* Project data: what the user builds. Plain JSON, so it can be saved, diffed and edited by an AGENT.
 * Hierarchy: Project › Scene › Globals › Palette (node) › col00…col31 (properties) */

import type { Json } from './props';

export const FPS = 50; // PAL

export type Ease = 'linear' | 'hold';

/** A keyframe: value v (JSON form of the property type) at frame f; e = how to move to the next key. */
export interface Key {
  f: number;
  v: Json;
  e: Ease;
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
}

export interface SceneDoc {
  id: string;
  name: string;
  /** Length in frames (50 per second). */
  length: number;
  /** Scene-level hardware resources shared by everything on screen (e.g. the palette). */
  globals: NodeDoc[];
}

export interface ProjectDoc {
  name: string;
  scenes: SceneDoc[];
}

/** Address of a property, the same as in the API: "palette.col00". */
export type PropPath = string;
export const propPath = (nodeId: string, prop: string): PropPath => `${nodeId}.${prop}`;
export function splitPath(p: PropPath): [string, string] {
  const i = p.indexOf('.');
  return [p.slice(0, i), p.slice(i + 1)];
}

export const findNode = (s: SceneDoc, id: string) => s.globals.find((n) => n.id === id);
