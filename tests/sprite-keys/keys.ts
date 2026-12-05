/*
 * Keyframe tracks (the editor's model). A track has a static value (no keys)
 * or keys. Its value at frame t comes from Amigo's tween controller (integer
 * maths, the same as the asm twin): colours blend per 4-bit channel,
 * positions are whole pixels, images hold until the next key.
 */
import { tweenNumber, tweenColour, tweenStep, EASE_IDS, type IntKey } from '../../amigo/src/tween';
import { IMG_NAMES, type ImgName } from './images';
export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'hold';
export const EASES: Ease[] = ['linear', 'in', 'out', 'inOut', 'hold'];

export type Pos = { x: number; y: number };
export type Kind = 'pos' | 'colour' | 'img';
export interface Key<T> { t: number; v: T; ease: Ease; }
export interface Track<T> { kind: Kind; value: T; keys: Key<T>[]; }

export function track<T>(kind: Kind, value: T): Track<T> { return { kind, value, keys: [] }; }

const ik = <T>(keys: Key<T>[], v: (x: T) => number): IntKey[] => keys.map(k => ({ t: k.t, v: v(k.v), ease: EASE_IDS[k.ease] }));

export function valueAt<T>(tr: Track<T>, t: number): T {
    const k = tr.keys;
    if (!k.length) return tr.value;
    if (tr.kind === 'pos') {
        const p = k as unknown as Key<Pos>[];
        return { x: tweenNumber(ik(p, q => q.x), t), y: tweenNumber(ik(p, q => q.y), t) } as unknown as T;
    }
    if (tr.kind === 'colour') return tweenColour(ik(k as unknown as Key<number>[], c => c), t) as unknown as T;
    return IMG_NAMES[tweenStep(ik(k as unknown as Key<ImgName>[], n => IMG_NAMES.indexOf(n)), t)] as unknown as T;
}

export function keyAt<T>(tr: Track<T>, t: number): Key<T> | undefined { return tr.keys.find(k => k.t === t); }

/** Sets (or replaces) the key at frame t. A new key takes the easing of the key before it. */
export function setKey<T>(tr: Track<T>, t: number, v: T): void {
    const k = keyAt(tr, t);
    if (k) { k.v = v; return; }
    let ease: Ease = tr.kind === 'img' ? 'hold' : 'linear';
    if (tr.kind !== 'img') for (const q of tr.keys) if (q.t < t) ease = q.ease;
    tr.keys.push({ t, v, ease });
    tr.keys.sort((a, b) => a.t - b.t);
}

/** Retimes a key. False if another key already sits on the target frame. */
export function moveKey<T>(tr: Track<T>, from: number, to: number): boolean {
    const k = keyAt(tr, from);
    if (!k || (from !== to && keyAt(tr, to))) return false;
    k.t = to;
    tr.keys.sort((a, b) => a.t - b.t);
    return true;
}

/** Removes the key at frame t; the last key's value becomes the static value. */
export function deleteKey<T>(tr: Track<T>, t: number): void {
    const k = keyAt(tr, t);
    if (!k) return;
    tr.keys = tr.keys.filter(x => x !== k);
    if (!tr.keys.length) tr.value = k.v;
}
