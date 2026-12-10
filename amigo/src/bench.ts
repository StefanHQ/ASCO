/*
 * Bench: runs an asm function on the Amiga over a batch of test cases
 * (amigo/asm/bench.s, called by the host's per-frame hook), so its results can
 * be compared with the TS twin and its cost measured. Function under test:
 * tween_num. Batch layout: see the header in bench.s.
 */
import { MAP, REG, ST } from './amigo';
import { hookCost } from './player';
import { EASE_TABLES, type IntKey } from './tween';
import type { VAmigaHook } from './vamigahook';

export interface BenchCase { keys: readonly IntKey[]; t: number; }
export interface Batch { results: number[]; clocks: number; }

/** Cases per batch: a batch must finish well inside one frame. */
export const BATCH_MAX = 100;
const B = { N: 0, FLAGS: 2, RUNS: 4, EASE: 8, CASES: 12 } as const;

/** Loads the assembled bench, points the host's frame hook at it and turns all DMA off (the best case for timing). */
export function loadBench(E: VAmigaHook, code: Uint8Array): void {
    E.write16(MAP.BDATA + B.N, 0);
    E.writeBytes(MAP.BENCH, code);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.write32(MAP.STATUS + ST.HOOK, MAP.BENCH);
}

const s16 = (v: number) => (v << 16) >> 16;

/**
 * Runs one batch on the Amiga and returns each case's result (signed 16-bit)
 * and the batch's run time in colour clocks. step() must run one emulator
 * frame. dry: the same loop without the call, to time the loop itself.
 * Cases that share a keys array share one track.
 */
export function runBatch(E: VAmigaHook, step: () => void, cases: readonly BenchCase[], dry = false): Batch {
    if (!cases.length || cases.length > BATCH_MAX) throw new Error('Amigo: a bench batch holds 1..' + BATCH_MAX + ' cases');
    const w: number[] = [0, dry ? 1 : 0, E.read16(MAP.BDATA + B.RUNS), 0, 0, 0];
    for (let i = 0; i < cases.length * 3; i++) w.push(0);
    const easeOff = w.length * 2;
    for (const v of EASE_TABLES) w.push(v & 0xFFFF);
    const tracks = new Map<readonly IntKey[], number>();
    cases.forEach((c, i) => {
        let off = tracks.get(c.keys);
        if (off === undefined) {
            off = w.length * 2;
            tracks.set(c.keys, off);
            w.push(c.keys.length);
            for (const k of c.keys) w.push(k.t & 0xFFFF, k.v & 0xFFFF, k.ease);
        }
        w[B.CASES / 2 + i * 3] = off;
        w[B.CASES / 2 + i * 3 + 1] = c.t & 0xFFFF;
    });
    if (w.length * 2 > 0x7FFF) throw new Error('Amigo: bench batch too big (' + w.length * 2 + ' bytes)');
    const ease = MAP.BDATA + easeOff;
    w[B.EASE / 2] = ease >>> 16; w[B.EASE / 2 + 1] = ease & 0xFFFF;
    E.writeWords(MAP.BDATA, w);
    E.write16(MAP.BDATA + B.N, cases.length);                   // last: this starts the batch
    for (let i = 0; E.read16(MAP.BDATA + B.N) !== 0; i++) {
        if (i === 4) throw new Error('Amigo: the bench did not run');
        step();
    }
    const clocks = hookCost(E);
    const raw = E.readBytes(MAP.BDATA + B.CASES, cases.length * 6);
    const results = cases.map((_, i) => s16((raw[i * 6 + 4] << 8) | raw[i * 6 + 5]));
    return { results, clocks };
}
