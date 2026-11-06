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

export const NumberType: PropType<number> = {
  name: 'number',
  parse: (v) => (typeof v === 'number' ? v : Number(v) || 0),
  serialize: (n) => n,
  lerp: (a, b, t, dither) => {
    const v = a + (b - a) * t;
    if (dither === undefined) return v;
    const lo = Math.floor(v + 1e-9);
    return v - lo > dither ? lo + 1 : lo;
  },
  format: (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2)),
};

/** Hold-only types: the value jumps at the next key. */
const holdLerp = <T,>(a: T) => a;

export const BoolType: PropType<boolean> = {
  name: 'bool',
  parse: (v) => v === true || v === 'true' || v === 1,
  serialize: (b) => b,
  lerp: holdLerp,
  format: (b) => (b ? 'on' : 'off'),
};

export const EnumType: PropType<string> = {
  name: 'enum',
  parse: (v) => String(v ?? ''),
  serialize: (s) => s,
  lerp: holdLerp,
  format: (s) => s,
};

export const TextType: PropType<string> = {
  name: 'text',
  parse: (v) => String(v ?? ''),
  serialize: (s) => s,
  lerp: holdLerp,
  format: (s) => s,
};

export const PROP_TYPES = { color: ColorType, number: NumberType, bool: BoolType, enum: EnumType, text: TextType } as const;
export type PropTypeName = keyof typeof PROP_TYPES;

export interface PropDef {
  key: string;
  label: string;
  type: PropTypeName;
  default: Json;
  animatable: boolean;
  /** Hardware register this property maps to, for the UI. */
  hw?: string;
  /** number: range and step for sliders; int = whole numbers only. */
  min?: number;
  max?: number;
  step?: number;
  int?: boolean;
  /** Unit shown after the value ("px", "°", "Hz"…). */
  unit?: string;
  /** enum: [value, label]. */
  options?: [string, string][];
  /** One-line help in the inspector. */
  help?: string;
}

/** Helpers to declare properties compactly in node types. */
export const P = {
  num: (key: string, label: string, def: number, o: Partial<PropDef> = {}): PropDef => ({ key, label, type: 'number', default: def, animatable: true, ...o }),
  int: (key: string, label: string, def: number, o: Partial<PropDef> = {}): PropDef => ({ key, label, type: 'number', default: def, animatable: true, int: true, step: 1, ...o }),
  bool: (key: string, label: string, def: boolean, o: Partial<PropDef> = {}): PropDef => ({ key, label, type: 'bool', default: def, animatable: true, ...o }),
  color: (key: string, label: string, def: string, o: Partial<PropDef> = {}): PropDef => ({ key, label, type: 'color', default: def, animatable: true, ...o }),
  enum: (key: string, label: string, def: string, options: [string, string][], o: Partial<PropDef> = {}): PropDef => ({ key, label, type: 'enum', default: def, animatable: true, options, ...o }),
  text: (key: string, label: string, def: string, o: Partial<PropDef> = {}): PropDef => ({ key, label, type: 'text', default: def, animatable: false, ...o }),
};
