/*
 * Keyframe tracks. A track has a static value (no keys) or keys; its value at
 * frame t blends the two keys around t with the left key's easing.
 * Colours blend per 4-bit channel, positions are rounded to whole pixels,
 * images hold until the next key.
 */
export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'hold';
export const EASES: Ease[] = ['linear', 'in', 'out', 'inOut', 'hold'];

export type Pos = { x: number; y: number };
export type Kind = 'pos' | 'colour' | 'img';
export interface Key<T> { t: number; v: T; ease: Ease; }
export interface Track<T> { kind: Kind; value: T; keys: Key<T>[]; }

export function track<T>(kind: Kind, value: T): Track<T> { return { kind, value, keys: [] }; }

// cubic curves, as in the v2 editor
const EASE_FN: Record<Ease, (u: number) => number> = {
    linear: u => u,
    in: u => u * u * u,
    out: u => 1 - (1 - u) ** 3,
    inOut: u => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
    hold: () => 0,
};

function blend<T>(kind: Kind, a: T, b: T, u: number): T {
    if (kind === 'img') return a;
    if (kind === 'pos') {
        const p = a as unknown as Pos, q = b as unknown as Pos;
        return { x: Math.round(p.x + (q.x - p.x) * u), y: Math.round(p.y + (q.y - p.y) * u) } as unknown as T;
    }
    const c = a as unknown as number, d = b as unknown as number;
    const ch = (s: number) => Math.round(((c >> s) & 15) + (((d >> s) & 15) - ((c >> s) & 15)) * u);
    return ((ch(8) << 8) | (ch(4) << 4) | ch(0)) as unknown as T;
}

export function valueAt<T>(tr: Track<T>, t: number): T {
    const k = tr.keys;
    if (!k.length) return tr.value;
    if (t <= k[0].t) return k[0].v;
    for (let i = 0; i < k.length - 1; i++) {
        const a = k[i], b = k[i + 1];
        if (t < b.t) {
            const ease = tr.kind === 'img' ? 'hold' : a.ease;
            return blend(tr.kind, a.v, b.v, EASE_FN[ease]((t - a.t) / (b.t - a.t)));
        }
    }
    return k[k.length - 1].v;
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
