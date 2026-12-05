/*
 * Tween controller: the value of a keyed track at frame t.
 *
 * Integer maths only, exactly as the 68000 twin (amigo/asm) does it, so god
 * mode and asm mode give the same pixels:
 *   p = ((t - t0) << 8) / (t1 - t0)          0..255   (divu)
 *   e = EASE[ease][p]                         0..256   (word table)
 *   v = v0 + (((v1 - v0) * e + 128) >> 8)              (muls, asr)
 * Colours blend each 4-bit channel this way. Before the first key the track
 * holds the first value, after the last key the last value. Stateless: the
 * result depends only on the keys and t.
 */

export const EASE_IDS = { linear: 0, in: 1, out: 2, inOut: 3, hold: 4 } as const;
export type EaseId = typeof EASE_IDS[keyof typeof EASE_IDS];

/** Ease tables: 5 x 256 words, 0..256. Also written into Amiga memory for the asm twin. */
export const EASE_TABLES: Int16Array = (() => {
    const curves = [
        (u: number) => u,
        (u: number) => u * u * u,
        (u: number) => 1 - (1 - u) ** 3,
        (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
        () => 0,
    ];
    const t = new Int16Array(5 * 256);
    curves.forEach((f, i) => { for (let p = 0; p < 256; p++) t[i * 256 + p] = Math.round(f(p / 256) * 256); });
    return t;
})();

export interface IntKey { t: number; v: number; ease: EaseId; }

/** Blend factor 0..256 between keys a and b at frame t (a.t <= t < b.t). */
function factor(a: IntKey, b: IntKey, t: number): number {
    const p = Math.floor(((t - a.t) << 8) / (b.t - a.t));
    return EASE_TABLES[a.ease * 256 + p];
}
const lerp = (v0: number, v1: number, e: number) => v0 + (((v1 - v0) * e + 128) >> 8);

/** Finds the segment around t: index of the left key, or -1 before the first / last index after the last. */
function segment(keys: readonly IntKey[], t: number): number {
    if (t <= keys[0].t) return -1;
    for (let i = 0; i < keys.length - 1; i++) if (t < keys[i + 1].t) return i;
    return keys.length - 1;
}

/** A number track (e.g. a position). Keys sorted by frame, at least one. */
export function tweenNumber(keys: readonly IntKey[], t: number): number {
    const i = segment(keys, t);
    if (i < 0) return keys[0].v;
    if (i === keys.length - 1) return keys[i].v;
    return lerp(keys[i].v, keys[i + 1].v, factor(keys[i], keys[i + 1], t));
}

/** A $RGB colour track: each 4-bit channel blends on its own. */
export function tweenColour(keys: readonly IntKey[], t: number): number {
    const i = segment(keys, t);
    if (i < 0) return keys[0].v;
    if (i === keys.length - 1) return keys[i].v;
    const a = keys[i].v, b = keys[i + 1].v, e = factor(keys[i], keys[i + 1], t);
    const ch = (s: number) => lerp((a >> s) & 15, (b >> s) & 15, e);
    return (ch(8) << 8) | (ch(4) << 4) | ch(0);
}

/** A step track (e.g. an image index): holds each key until the next. */
export function tweenStep(keys: readonly IntKey[], t: number): number {
    const i = segment(keys, t);
    return keys[Math.max(0, i)].v;
}
