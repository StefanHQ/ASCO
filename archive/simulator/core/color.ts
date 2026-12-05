/* 12-bit Amiga colour helpers. Pure; no DOM. */

/** $RGB (4 bits per channel) → 32-bit RGBA as stored little-endian in ImageData (0xAABBGGRR). */
export const RGBA_LUT = (() => {
  const t = new Uint32Array(4096);
  for (let i = 0; i < 4096; i++) {
    const r = (i >> 8) & 15, g = (i >> 4) & 15, b = i & 15;
    t[i] = (0xff000000 | ((b * 17) << 16) | ((g * 17) << 8) | (r * 17)) >>> 0;
  }
  return t;
})();

export function fbToRGBA(fb: Uint16Array, out: Uint32Array) {
  for (let i = 0; i < fb.length; i++) out[i] = RGBA_LUT[fb[i] & 0xfff];
}

export const css12 = (c: number) => '#' + (c & 0xfff).toString(16).padStart(3, '0');

/** '#F00', '#ff0000' or 0xF00 → 12-bit $RGB. 24-bit colours are rounded to 4 bits per channel. */
export function toAmigaColor(c: string | number): number {
  if (typeof c === 'number') return c & 0xfff;
  const s = c.replace('#', '');
  if (s.length === 3) return parseInt(s, 16) & 0xfff;
  if (s.length === 6) {
    const v = parseInt(s, 16);
    const q = (x: number) => Math.round(x / 17);
    return (q((v >> 16) & 255) << 8) | (q((v >> 8) & 255) << 4) | q(v & 255);
  }
  throw new Error(`Not a colour: "${c}"`);
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Build $RGB from 0–15 floats (rounded and clamped). */
export const rgb = (r: number, g: number, b: number) =>
  (clamp(Math.round(r), 0, 15) << 8) | (clamp(Math.round(g), 0, 15) << 4) | clamp(Math.round(b), 0, 15);
