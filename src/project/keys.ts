/* Keyframe edits and sampling. Pure functions; every edit returns a new array. */

import type { Ease, Key } from './model';
import type { Json } from './props';

/** Value of a track at frame f. No keys → fallback. Before the first / after the last key → hold. */
export function sample<T>(keys: Key[] | undefined, f: number, fallback: T, parse: (v: Json) => T, lerp: (a: T, b: T, t: number) => T): T {
  if (!keys || !keys.length) return fallback;
  if (f <= keys[0].f) return parse(keys[0].v);
  const last = keys[keys.length - 1];
  if (f >= last.f) return parse(last.v);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (f >= a.f && f < b.f) return a.e === 'hold' ? parse(a.v) : lerp(parse(a.v), parse(b.v), (f - a.f) / (b.f - a.f));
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
