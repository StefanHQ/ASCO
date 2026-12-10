/*
 * Test inputs per function, inside the limits its declaration gives:
 * a fixed list of edge cases, then random cases from a seed (the same seed
 * gives the same cases, so a difference can be run again), and the fixed
 * cases the cost is measured on. CASES at the end lists them by function.
 */
import type { BenchCase } from '../../amigo/src/bench';
import { tweenNumber, tweenColour, type EaseId, type IntKey } from '../../amigo/src/tween';

const T_MAX = 32767, V_MIN = -16384, V_MAX = 16383;

/** Small seeded random generator (mulberry32): 0 <= x < 1. */
function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const key = (t: number, v: number, ease: number): IntKey => ({ t, v, ease: ease as EaseId });

/** The edge cases: every way a frame can sit against the keys, at the limits. */
function numEdges(): BenchCase[] {
    const out: BenchCase[] = [];
    const at = (keys: IntKey[], ...ts: number[]) => { for (const t of ts) out.push({ keys, t }); };
    at([key(100, 42, 0)], 0, 99, 100, 101, T_MAX);                              // one key
    at([key(0, V_MIN, 0)], 0, 1);
    for (let e = 0; e < 5; e++) {
        at([key(10, 0, e), key(11, 300, e)], 9, 10, 11, 12);                    // keys on neighbouring frames
        at([key(0, 7, e), key(500, 7, e)], 0, 1, 250, 499, 500);                // the same value
        at([key(0, V_MIN, e), key(T_MAX, V_MAX, e)], 0, 1, 127, 128, 16383, 16384, 32766, T_MAX);  // longest segment, widest values
        at([key(0, V_MAX, e), key(256, V_MIN, e)], 0, 1, 2, 127, 128, 129, 254, 255, 256);         // one table step per frame, going down
        at([key(50, -3, e), key(53, 4, e), key(59, -1, e)], 49, 50, 51, 52, 53, 54, 58, 59, 60);    // short segments, rounding around 0
    }
    const eight = [0, 1, 2, 3, 4, 0, 1, 2].map((e, i) => key(i * 40, (i % 2 ? -1 : 1) * i * 100, e));
    for (let t = 0; t <= 300; t += 7) at(eight, t);                              // eight keys, every segment
    return out;
}

/** n random cases; value(wide) gives a key's value. */
function randomCases(seed: number, n: number, value: (int: (lo: number, hi: number) => number, wide: boolean) => number): BenchCase[] {
    const r = rng(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const out: BenchCase[] = [];
    while (out.length < n) {
        const count = int(1, 8);
        const wideT = r() < 0.3, wideV = r() < 0.3;
        const ts = new Set<number>();
        while (ts.size < count) ts.add(wideT ? int(0, T_MAX) : int(0, 600));
        const keys = [...ts].sort((a, b) => a - b)
            .map(t => key(t, value(int, wideV), int(0, 4)));
        // a few frames per track: before, on, next to and between the keys, and after
        for (let i = 0; i < 4 && out.length < n; i++) {
            const k = keys[int(0, count - 1)].t;
            const pick = r();
            const t = pick < 0.2 ? k : pick < 0.3 ? k - 1 : pick < 0.4 ? k + 1
                : int(keys[0].t - 20, keys[count - 1].t + 20);
            out.push({ keys, t: Math.max(0, Math.min(T_MAX, t)) });
        }
    }
    return out;
}

/** The fixed cases the cost is measured on, from the cheapest to the dearest. */
function numCosts(): { name: string; c: BenchCase }[] {
    const eight = [0, 40, 80, 120, 160, 200, 240, 280].map((t, i) => key(t, i % 2 ? 300 : 10, 3));
    return [
        { name: '1 key (no blend)', c: { keys: [key(0, 100, 0)], t: 50 } },
        { name: '2 keys, between them', c: { keys: [key(0, 40, 0), key(499, 260, 0)], t: 250 } },
        { name: '8 keys, last segment', c: { keys: eight, t: 279 } },
    ];
}

// --- colours ($0RGB) ---------------------------------------------------------------------
function colEdges(): BenchCase[] {
    const out: BenchCase[] = [];
    const at = (keys: IntKey[], ...ts: number[]) => { for (const t of ts) out.push({ keys, t }); };
    at([key(100, 0x6AE, 0)], 0, 99, 100, 101, T_MAX);                           // one key
    for (let e = 0; e < 5; e++) {
        at([key(10, 0x000, e), key(11, 0xFFF, e)], 9, 10, 11, 12);              // keys on neighbouring frames
        at([key(0, 0x4C8, e), key(500, 0x4C8, e)], 0, 1, 250, 499, 500);        // the same colour
        at([key(0, 0x000, e), key(256, 0xFFF, e)], 0, 1, 8, 9, 127, 128, 129, 247, 248, 255, 256);  // black to white, one table step per frame
        at([key(0, 0xFFF, e), key(T_MAX, 0x000, e)], 0, 1, 16383, 16384, 32766, T_MAX);            // white to black, longest segment
        at([key(0, 0xF00, e), key(100, 0x00F, e)], 0, 1, 25, 50, 75, 99, 100);  // channels going opposite ways
        at([key(0, 0x787, e), key(64, 0x878, e)], 0, 1, 31, 32, 33, 63, 64);    // one step per channel: rounding
        at([key(50, 0x123, e), key(53, 0xEDC, e), key(59, 0x0F0, e)], 49, 50, 51, 52, 53, 54, 58, 59, 60);
    }
    const eight = [0, 1, 2, 3, 4, 0, 1, 2].map((e, i) => key(i * 40, [0x000, 0xF80, 0x08F, 0xFFF, 0x333, 0xC0C, 0x0F0, 0x6AE][i], e));
    for (let t = 0; t <= 300; t += 7) at(eight, t);                              // eight keys, every segment
    return out;
}
function colCosts(): { name: string; c: BenchCase }[] {
    const eight = [0, 40, 80, 120, 160, 200, 240, 280].map((t, i) => key(t, i % 2 ? 0xFFF : 0x248, 3));
    return [
        { name: '1 key (no blend)', c: { keys: [key(0, 0x6AE, 0)], t: 50 } },
        { name: '2 keys, between them', c: { keys: [key(0, 0x000, 0), key(499, 0xFFF, 0)], t: 250 } },
        { name: '8 keys, last segment', c: { keys: eight, t: 279 } },
    ];
}

/** The largest difference of the three 4-bit channels. */
const colErr = (a: number, b: number) => Math.max(...[8, 4, 0].map(s => Math.abs(((a >> s) & 15) - ((b >> s) & 15))));

export interface CaseSet {
    /** The exact function's value for a case (what a variant is measured against). */
    ref(c: BenchCase): number;
    /** The error of a value against the exact one (for colours: the largest channel difference). */
    err(exact: number, got: number): number;
    edges(): BenchCase[];
    random(seed: number, n: number): BenchCase[];
    costs(): { name: string; c: BenchCase }[];
}
/** The test inputs of each function the bench can run. */
export const CASES: Record<string, CaseSet> = {
    tween_num: { ref: c => tweenNumber(c.keys, c.t), err: (a, b) => Math.abs(a - b), edges: numEdges, costs: numCosts, random: (seed, n) => randomCases(seed, n, (int, wide) => wide ? int(V_MIN, V_MAX) : int(0, 320)) },
    tween_col: { ref: c => tweenColour(c.keys, c.t), err: colErr, edges: colEdges, costs: colCosts, random: (seed, n) => randomCases(seed, n, int => int(0, 0xFFF)) },
};
