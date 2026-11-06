/* Shared helpers for example scenes. Asset generation runs in init(), so it is not charged. */

import { rgb } from '../core/color';
import type { SceneAPI } from '../api/api';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** 16×16 lit ball: -1 outside, else light 0..1. */
export function ballShade(c: number, r: number) {
  const dx = c - 7.5, dy = r - 7.5, d = Math.hypot(dx, dy);
  if (d > 7.6) return -1;
  const z = Math.sqrt(Math.max(0, 58 - d * d));
  return clamp((-dx * 0.5 - dy * 0.6 + z * 0.65) / Math.sqrt(58), 0, 1);
}

/** Write a 16-line, 3-colour ball sprite at addr (control words zeroed, terminator after). 72 bytes. */
export function spriteBall(api: SceneAPI, addr: number) {
  const m = api.m;
  m.wr(addr, 0);
  m.wr(addr + 2, 0);
  for (let r = 0; r < 16; r++) {
    let a = 0, b = 0;
    for (let c = 0; c < 16; c++) {
      const s = ballShade(c, r);
      let v = 0;
      if (s >= 0) v = s > 0.72 ? 3 : s > 0.38 ? 2 : 1;
      a = (a << 1) | (v & 1);
      b = (b << 1) | (v >> 1);
    }
    m.wr(addr + 4 + r * 4, a);
    m.wr(addr + 6 + r * 4, b);
  }
  m.wr(addr + 68, 0);
  m.wr(addr + 70, 0);
}

// ---------- colour quantisation for picture conversion ----------
export const cdist = (c: number, r: number, g: number, b: number) => {
  const dr = ((c >> 8) & 15) - r, dg = ((c >> 4) & 15) - g, db = (c & 15) - b;
  return dr * dr * 3 + dg * dg * 4 + db * db * 2;
};
export function nearest(pal: number[], r: number, g: number, b: number) {
  let bi = 0, bd = 1e9;
  for (let i = 0; i < pal.length; i++) {
    const d = cdist(pal[i], r, g, b);
    if (d < bd) { bd = d; bi = i; }
  }
  return bi;
}

type Px = { r: number; g: number; b: number; k: number };
/** Median-cut palette of n 12-bit colours from a colour→count histogram. */
export function medianCut(hist: Map<number, number>, n: number): number[] {
  let boxes: Px[][] = [[...hist.entries()].map(([c, k]) => ({ r: c >> 8, g: (c >> 4) & 15, b: c & 15, k }))];
  while (boxes.length < n) {
    let best = -1, bi = -1, ax: 'r' | 'g' | 'b' = 'r';
    boxes.forEach((bx, i) => {
      if (bx.length < 2) return;
      let tot = 0;
      for (const p of bx) tot += p.k;
      for (const a of ['r', 'g', 'b'] as const) {
        let lo = 99, hi = -1;
        for (const p of bx) { if (p[a] < lo) lo = p[a]; if (p[a] > hi) hi = p[a]; }
        const sc = (hi - lo) * Math.sqrt(tot);
        if (sc > best) { best = sc; bi = i; ax = a; }
      }
    });
    if (bi < 0 || best <= 0) break;
    const bx = boxes[bi].sort((p, q) => p[ax] - q[ax]);
    let tot = 0;
    for (const p of bx) tot += p.k;
    let acc = 0, s = 1;
    for (let i = 0; i < bx.length; i++) {
      acc += bx[i].k;
      if (acc >= tot / 2) { s = clamp(i + 1, 1, bx.length - 1); break; }
    }
    boxes.splice(bi, 1, bx.slice(0, s), bx.slice(s));
  }
  return boxes.map((bx) => {
    let r = 0, g = 0, b = 0, t = 0;
    for (const p of bx) { r += p.r * p.k; g += p.g * p.k; b += p.b * p.k; t += p.k; }
    return rgb(r / t, g / t, b / t);
  });
}
