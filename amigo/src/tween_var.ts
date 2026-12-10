/*
 * Variants of the colour tween (amigo/decl/tween_col.json, "variants"): the same
 * function at other speed / quality levels. TS twins of amigo/asm/tween_var.s,
 * and the converters that make each variant's data from the keys.
 *   table:  the multiply becomes a lookup in MUL_TABLE; identical results
 *   baked:  one colour per frame, made from the keys ahead of time; identical
 *   nodiv:  the divide becomes a multiply by a step stored per key; may be off by 1 per channel
 * Integer maths only, exactly as the asm does it.
 */
import { EASE_TABLES, tweenColour, type IntKey } from './tween';

/** Blend factor 0..256 between keys a and b at frame t (a.t <= t < b.t): as tween.ts. */
function factor(a: IntKey, b: IntKey, t: number): number {
    const p = Math.floor(((t - a.t) << 8) / (b.t - a.t));
    return EASE_TABLES[a.ease * 256 + p];
}

/** Finds the segment around t: index of the left key, or -1 before the first / last index after the last. */
function segment(keys: readonly { t: number }[], t: number): number {
    if (t <= keys[0].t) return -1;
    for (let i = 0; i < keys.length - 1; i++) if (t < keys[i + 1].t) return i;
    return keys.length - 1;
}

// --- table: the multiply as a lookup ----------------------------------------------------
/** Row e (0..256) of 32 bytes; byte 15 + diff (diff -15..15) = ((diff * e + 128) >> 8), signed. */
export const MUL_ROW = 32, MUL_ROWS = 257;
function makeMulTable(): Int8Array {
    const t = new Int8Array(MUL_ROWS * MUL_ROW);
    for (let e = 0; e <= 256; e++)
        for (let d = -15; d <= 15; d++) t[e * MUL_ROW + 15 + d] = (d * e + 128) >> 8;
    return t;
}
export const MUL_TABLE = makeMulTable();
/** The table as big-endian words, for Amiga memory (8224 bytes). */
export const mulTableWords = (): number[] =>
    Array.from({ length: MUL_TABLE.length / 2 }, (_, i) => ((MUL_TABLE[i * 2] & 0xFF) << 8) | (MUL_TABLE[i * 2 + 1] & 0xFF));

/** A $RGB colour track: each channel is a + table[e][b - a]. */
export function tweenColourTable(keys: readonly IntKey[], t: number): number {
    const i = segment(keys, t);
    if (i < 0) return keys[0].v;
    if (i === keys.length - 1) return keys[i].v;
    const a = keys[i].v, b = keys[i + 1].v, row = factor(keys[i], keys[i + 1], t) * MUL_ROW + 15;
    const ch = (s: number) => { const x = (a >> s) & 15; return x + MUL_TABLE[row + ((b >> s) & 15) - x]; };
    return (ch(8) << 8) | (ch(4) << 4) | ch(0);
}

// --- baked: one colour per frame ----------------------------------------------------------
/** The longest track that is baked, in frames from the first key to the last. */
export const BAKE_MAX = 2048;
/** Bakes a track: the colour of every frame from the first key to the last; null if longer than BAKE_MAX. */
export function bakeColour(keys: readonly IntKey[]): { t0: number; values: number[] } | null {
    const t0 = keys[0].t, n = keys[keys.length - 1].t - t0 + 1;
    if (n > BAKE_MAX) return null;
    return { t0, values: Array.from({ length: n }, (_, i) => tweenColour(keys, t0 + i)) };
}
/** A baked track's colour at frame t: before t0 the first value, after the last the last. */
export function tweenColourBaked(t0: number, values: readonly number[], t: number): number {
    const i = t - t0;
    return i < 0 ? values[0] : values[Math.min(i, values.length - 1)];
}

// --- nodiv: a step per key instead of the divide ------------------------------------------
/** A key with the step of its segment: p = (dt * mant) >> sh. */
export interface StepKey { t: number; v: number; ease: number; mant: number; sh: number; }
/** The step for a segment of len frames: the smallest sh that gives mant = floor(2^sh * 256 / len) >= 32768. */
export function stepOf(len: number): { mant: number; sh: number } {
    for (let sh = 0; sh < 32; sh++) {
        const mant = Math.floor(2 ** sh * 256 / len);
        if (mant >= 32768) return { mant, sh };
    }
    throw new Error('stepOf: segment too long');
}
/** The keys with the step of the segment to the next key (the last key: 0, 0). */
export function stepKeys(keys: readonly IntKey[]): StepKey[] {
    return keys.map((k, i) => {
        const st = i + 1 < keys.length ? stepOf(keys[i + 1].t - k.t) : { mant: 0, sh: 0 };
        return { t: k.t, v: k.v, ease: k.ease, ...st };
    });
}
/** A $RGB colour track with the stored steps: p = (dt * mant) >> sh, never above the exact p. */
export function tweenColourNodiv(keys: readonly StepKey[], t: number): number {
    const i = segment(keys, t);
    if (i < 0) return keys[0].v;
    if (i === keys.length - 1) return keys[i].v;
    const k = keys[i], a = k.v, b = keys[i + 1].v;
    const p = Math.floor((t - k.t) * k.mant / 2 ** k.sh);
    const e = EASE_TABLES[k.ease * 256 + p];
    const ch = (s: number) => { const x = (a >> s) & 15; return x + ((((b >> s) & 15) - x) * e + 128 >> 8); };
    return (ch(8) << 8) | (ch(4) << 4) | ch(0);
}
