/* Property types. A type decides how a property is stored (JSON), shown, and animated. */

import { Color } from './color';

export type Json = string | number | boolean | null;

export interface PropType<T> {
  name: string;
  /** JSON → value. */
  parse(v: Json): T;
  /** Value → JSON (what the project file and keyframes store). */
  serialize(v: T): Json;
  /** Interpolate between two keys, t = 0–1. With a dither threshold (0–1), round by threshold instead (flicker). */
  lerp(a: T, b: T, t: number, dither?: number): T;
  /** Short text for the UI. */
  format(v: T): string;
}

export const ColorType: PropType<Color> = {
  name: 'color',
  parse: (v) => Color.hex(v as string | number),
  serialize: (c) => c.hex, // "$F00"
  lerp: (a, b, t, dither) => a.mix(b, t, dither),
  format: (c) => c.hex,
};

export const PROP_TYPES = { color: ColorType } as const;
export type PropTypeName = keyof typeof PROP_TYPES;

export interface PropDef {
  key: string;
  label: string;
  type: PropTypeName;
  default: Json;
  animatable: boolean;
  /** Hardware register this property maps to, for the UI. */
  hw?: string;
}
