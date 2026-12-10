/*
 * Test inputs for tween_num, inside the limits its declaration gives:
 * a fixed list of edge cases, then random cases from a seed (the same seed
 * gives the same cases, so a difference can be run again).
 */
import type { BenchCase } from '../../amigo/src/bench';
import type { EaseId, IntKey } from '../../amigo/src/tween';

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
export function edgeCases(): BenchCase[] {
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

/** n random cases. */
export function randomCases(seed: number, n: number): BenchCase[] {
    const r = rng(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const out: BenchCase[] = [];
    while (out.length < n) {
        const count = int(1, 8);
        const wideT = r() < 0.3, wideV = r() < 0.3;
        const ts = new Set<number>();
        while (ts.size < count) ts.add(wideT ? int(0, T_MAX) : int(0, 600));
        const keys = [...ts].sort((a, b) => a - b)
            .map(t => key(t, wideV ? int(V_MIN, V_MAX) : int(0, 320), int(0, 4)));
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
export function costCases(): { name: string; c: BenchCase }[] {
    const eight = [0, 40, 80, 120, 160, 200, 240, 280].map((t, i) => key(t, i % 2 ? 300 : 10, 3));
    return [
        { name: '1 key (no blend)', c: { keys: [key(0, 100, 0)], t: 50 } },
        { name: '2 keys, between them', c: { keys: [key(0, 40, 0), key(499, 260, 0)], t: 250 } },
        { name: '8 keys, last segment', c: { keys: eight, t: 279 } },
    ];
}
