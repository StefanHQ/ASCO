/* Color: the value type of colour properties. Immutable, always 12-bit OCS ($RGB, 0–15 per channel).
 * Text form is hex: "$F00". Maths like hsv() run in the editor; on a real Amiga they become precalculated tables. */

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export interface HSV {
  /** Hue in degrees, 0–360. */
  h: number;
  /** Saturation 0–1. */
  s: number;
  /** Value (brightness) 0–1. */
  v: number;
}

export class Color {
  /** 12-bit $RGB. */
  readonly value: number;

  private constructor(value: number) {
    this.value = value & 0xfff;
  }

  // ---------- create ----------
  /** "$F00", "#F00", "#FF0000" or 0xF00. 24-bit colours round to the nearest 4-bit channel. */
  static hex(c: string | number): Color {
    if (typeof c === 'number') return new Color(c);
    const s = c.trim().replace(/^(\$|#|0x)/i, '');
    if (/^[0-9a-f]{3}$/i.test(s)) return new Color(parseInt(s, 16));
    if (/^[0-9a-f]{6}$/i.test(s)) {
      const v = parseInt(s, 16), q = (x: number) => Math.round(x / 17);
      return Color.rgb(q((v >> 16) & 255), q((v >> 8) & 255), q(v & 255));
    }
    throw new Error(`Not a colour: "${c}" (use $RGB, #RGB or #RRGGBB)`);
  }

  /** Channels 0–15 (rounded and clamped). */
  static rgb(r: number, g: number, b: number): Color {
    const q = (x: number) => clamp(Math.round(x), 0, 15);
    return new Color((q(r) << 8) | (q(g) << 4) | q(b));
  }

  /** Hue 0–360°, saturation and value 0–1 → nearest 12-bit colour. */
  static hsv(h: number, s: number, v: number): Color {
    h = ((h % 360) + 360) % 360;
    s = clamp(s, 0, 1);
    v = clamp(v, 0, 1);
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return Color.rgb((r + m) * 15, (g + m) * 15, (b + m) * 15);
  }

  /** Accept a Color or anything Color.hex() accepts. */
  static from(c: Color | string | number): Color {
    return c instanceof Color ? c : Color.hex(c);
  }

  // ---------- read ----------
  get r() { return (this.value >> 8) & 15; }
  get g() { return (this.value >> 4) & 15; }
  get b() { return this.value & 15; }

  /** "$F00" */
  get hex() { return '$' + this.value.toString(16).toUpperCase().padStart(3, '0'); }
  /** "#f00" for CSS. */
  get css() { return '#' + this.value.toString(16).padStart(3, '0'); }

  get hsv(): HSV {
    const r = this.r / 15, g = this.g / 15, b = this.b / 15;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    return { h: (h + 360) % 360, s: max ? d / max : 0, v: max };
  }

  /** Relative luminance 0–1 (WCAG). */
  get luminance() {
    const lin = (c: number) => { const s = c / 15; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin(this.r) + 0.7152 * lin(this.g) + 0.0722 * lin(this.b);
  }

  // ---------- maths ----------
  /** Contrast ratio with another colour, 1–21 (WCAG). 4.5+ reads well for text. */
  contrast(other: Color | string | number): number {
    const a = this.luminance, b = Color.from(other).luminance;
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  /** Blend towards another colour, per channel, rounded to 4 bits (like a real OCS fade: max 16 steps).
   *  With a dither threshold (0–1) a channel rounds up only when its fraction is above it: over several
   *  frames with different thresholds the eye averages to the in-between shade (flicker). */
  mix(other: Color | string | number, t: number, dither?: number): Color {
    const o = Color.from(other);
    const ch = (x: number, y: number) => {
      const v = x + (y - x) * t;
      if (dither === undefined) return v;
      const lo = Math.floor(v + 1e-9);
      return v - lo > dither ? lo + 1 : lo;
    };
    return Color.rgb(ch(this.r, o.r), ch(this.g, o.g), ch(this.b, o.b));
  }

  /** Copy with some channels replaced. */
  with(ch: Partial<{ r: number; g: number; b: number }>): Color {
    return Color.rgb(ch.r ?? this.r, ch.g ?? this.g, ch.b ?? this.b);
  }

  equals(other: Color | string | number) {
    return Color.from(other).value === this.value;
  }

  toString() {
    return this.hex;
  }
}
