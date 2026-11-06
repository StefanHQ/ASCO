/* Project data: what the user builds. Plain JSON, so it can be saved, diffed and edited by an AGENT.
 * Hierarchy: Project › Scene › Globals › Palette (node) › col00…col31 (properties) */

import type { Json } from './props';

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
}

export interface SceneDoc {
  id: string;
  name: string;
  /** Length in frames (50 per second). */
  length: number;
  /** Update rate: the scene updates every Nth vertical blank (1 = 50 fps, 2 = 25 fps, 3 = 16.7, 4 = 12.5). */
  updateEvery: number;
  /** Scene-level hardware resources shared by everything on screen (e.g. the palette). */
  globals: NodeDoc[];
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

/** Is flicker active in this scene? Always at 50 fps; below that only if the project allows it. */
export const flickerActive = (p: ProjectDoc, s: SceneDoc) => (s.updateEvery || 1) === 1 || settingsOf(p).flickerBelow50fps !== 'off';

/** Address of a property, the same as in the API: "palette.col00". */
export type PropPath = string;
export const propPath = (nodeId: string, prop: string): PropPath => `${nodeId}.${prop}`;
export function splitPath(p: PropPath): [string, string] {
  const i = p.indexOf('.');
  return [p.slice(0, i), p.slice(i + 1)];
}

export const findNode = (s: SceneDoc, id: string) => s.globals.find((n) => n.id === id);
