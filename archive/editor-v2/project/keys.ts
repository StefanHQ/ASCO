/* Keyframe edits and sampling. Pure functions; every edit returns a new array. */

import type { Ease, Interp, Key } from './model';
import type { Json } from './props';

/** Standard animation easing curves (cubic), t = 0–1. */
export const EASE: Record<Exclude<Ease, 'hold'>, (t: number) => number> = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 3,
  inout: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
};

/** Flicker threshold for update number n: an 8-step ordered (bit-reversed) sequence, so any run of
 *  8 updates shows the in-between shade in the right proportion. Depends only on n, so it scrubs. */
const BITREV8 = [0, 4, 2, 6, 1, 5, 3, 7];
export const flickerThreshold = (n: number) => (BITREV8[((n % 8) + 8) % 8] + 0.5) / 8;

/** Value of a track at frame f. No keys → fallback. Before the first / after the last key → hold.
 *  tick = update number, used for flicker; flicker = false plays flicker keys as normal. */
export function sample<T>(
  keys: Key[] | undefined, f: number, fallback: T,
  parse: (v: Json) => T, lerp: (a: T, b: T, t: number, dither?: number) => T, tick = f, flicker = true,
): T {
  if (!keys || !keys.length) return fallback;
  if (f <= keys[0].f) return parse(keys[0].v);
  const last = keys[keys.length - 1];
  if (f >= last.f) return parse(last.v);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (f >= a.f && f < b.f) {
      if (a.e === 'hold') return parse(a.v);
      const t = (EASE[a.e] ?? EASE.linear)((f - a.f) / (b.f - a.f));
      return a.i === 'flicker' && flicker ? lerp(parse(a.v), parse(b.v), t, flickerThreshold(tick)) : lerp(parse(a.v), parse(b.v), t);
    }
  }
  return parse(last.v);
}

export const keyAt = (keys: Key[] | undefined, f: number) => keys?.find((k) => k.f === f);

/** Add or overwrite the key at frame f. A new key takes the ease of the key before it. */
export function upsertKey(keys: Key[] | undefined, f: number, v: Json): Key[] {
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

export function setInterp(keys: Key[] | undefined, f: number, i: Interp): Key[] {
  return (keys ?? []).map((k) => {
    if (k.f !== f) return { ...k };
    const { i: _old, ...rest } = k;
    return i === 'normal' ? rest : { ...rest, i };
  });
}
