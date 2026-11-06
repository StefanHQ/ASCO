/* Keyframe maths. Pure functions; every edit returns a new array. */

import type { Ease, Key } from './model';

export type Lerp = (a: number, b: number, t: number) => number;

/** 12-bit colour, interpolated per channel and rounded to 4 bits, like a real OCS fade (16 steps max). */
export const lerpColor: Lerp = (a, b, t) => {
  const ch = (s: number) => {
    const x = (a >> s) & 15, y = (b >> s) & 15;
    return Math.round(x + (y - x) * t) << s;
  };
  return ch(8) | ch(4) | ch(0);
};

/** Value of a track at frame f. No keys → fallback. Before the first / after the last key → hold. */
export function valueAt(keys: Key[] | undefined, f: number, fallback: number, lerp: Lerp): number {
  if (!keys || !keys.length) return fallback;
  if (f <= keys[0].f) return keys[0].v;
  const last = keys[keys.length - 1];
  if (f >= last.f) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (f >= a.f && f < b.f) return a.e === 'hold' ? a.v : lerp(a.v, b.v, (f - a.f) / (b.f - a.f));
  }
  return last.v;
}

export const keyAt = (keys: Key[] | undefined, f: number) => keys?.find((k) => k.f === f);

/** Add or overwrite the key at frame f. A new key takes the ease of the key before it. */
export function upsertKey(keys: Key[] | undefined, f: number, v: number): Key[] {
  const out = (keys ?? []).map((k) => ({ ...k }));
  const hit = out.find((k) => k.f === f);
  if (hit) { hit.v = v; return out; }
  let e: Ease = 'linear';
  for (const k of out) if (k.f < f) e = k.e;
  out.push({ f, v, e });
  return out.sort((a, b) => a.f - b.f);
}

export function removeKey(keys: Key[] | undefined, f: number): Key[] {
  return (keys ?? []).filter((k) => k.f !== f);
}

/** Retime a key. Returns null if another key already sits on the target frame. */
export function moveKey(keys: Key[] | undefined, from: number, to: number): Key[] | null {
  if (!keys) return null;
  if (from !== to && keys.some((k) => k.f === to)) return null;
  return keys.map((k) => (k.f === from ? { ...k, f: to } : { ...k })).sort((a, b) => a.f - b.f);
}

export function setEase(keys: Key[] | undefined, f: number, e: Ease): Key[] {
  return (keys ?? []).map((k) => (k.f === f ? { ...k, e } : { ...k }));
}
