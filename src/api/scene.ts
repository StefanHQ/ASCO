import type { SceneAPI } from './api';

export type ParamValue = number | string | boolean;

export type Control =
  | { type: 'range'; id: string; label: string; min: number; max: number; step: number; flag?: (v: number) => string }
  | { type: 'seg'; id: string; label: string; options: [string, string][] }
  | { type: 'toggle'; id: string; label: string };

/** An effect running on the virtual OCS. One instance per load; holds its own state. */
export interface Scene {
  id: string;
  name: string;
  desc: string;
  controls: Control[];
  params: Record<string, ParamValue>;
  /** One-off setup: allocate memory, convert assets, build copper lists. Not charged to the frame. */
  init(api: SceneAPI): void;
  /** Called once per frame before the chip renders. t = frame number. Charged to the budget. */
  frame(api: SceneAPI, t: number): void;
  /** A param changed outside frame() (e.g. a slider). Rebuild anything that depends on it. */
  onParam?(api: SceneAPI, key: string): void;
  /** Optional one-line status the inspector shows. */
  note?: string;
}

export type SceneFactory = () => Scene;
