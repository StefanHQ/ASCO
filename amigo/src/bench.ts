/*
 * Bench: runs an asm function on the Amiga over a batch of test cases
 * (amigo/asm/bench.s, called by the host's per-frame hook), so its results can
 * be compared with the TS twin and its cost measured. Functions under test:
 * BENCH_FUNCS, at the asm level or (tween_num) the C level, gcc's code behind a shim.
 * Batch layout: see the header in bench.s.
 */
import { MAP, REG, ST } from './amigo';
import { hookCost } from './player';
import { EASE_TABLES, type IntKey } from './tween';
import { pack, type Layout } from './layout';
import type { VAmigaHook } from './vamigahook';

/** The levels that run on the Amiga. */
export type AmigaLevel = 'asm' | 'c';
/** The functions the bench can call, with their numbers in bench.s (.funcs). All take a track and a frame. */
export const BENCH_FUNCS: Record<string, number> = {
    tween_num: 0, tween_col: 1, 'tween_col.table': 2, 'tween_col.baked': 3, 'tween_col.nodiv': 4,
    // call mode (amigo/src/benchcall.ts); ":go" = a blitter variant's start only (the CPU's share)
    mem_fill: 5, 'mem_fill.movem': 6, 'mem_fill.blitter': 7, 'mem_fill.blitter:go': 8,
    mem_copy: 9, 'mem_copy.movem': 10, 'mem_copy.blitter': 11, 'mem_copy.blitter:go': 12,
    rand16: 13,
    c2p: 14, 'c2p.merge': 15, 'c2p.blitter': 16, 'c2p.blitter:go': 17,
};
/**
 * The data a batch gives the function: how a track is packed (its declared layout,
 * or a variant's converter), words written right behind the ease tables, and
 * which tracks the function can take at all.
 */
export interface BenchData { pack(keys: readonly IntKey[]): number[]; extra?: readonly number[]; fits?(keys: readonly IntKey[]): boolean; }
/** Tracks packed with the declared layout (t, v, ease per key). */
export const layoutData = (track: Layout): BenchData => ({ pack: keys => pack(track, keys.map(k => ({ t: k.t, v: k.v, ease: k.ease }))) });
/** Header and ease tables: the bytes of a batch before its cases' tracks (plus the extra words). */
export const BATCH_FIXED = 144 + 2560;
/** What a batch calls: a function (by its declared name) at a level. */
export interface Target { func: string; level: AmigaLevel; }
export interface BenchCase { keys: readonly IntKey[]; t: number; }
export interface Batch {
    results: number[]; clocks: number;
    trackAddr: number[];        // per case: where its track sits in chip RAM (until the next batch)
}
/** What a check run saw besides the results. */
export interface Checked extends Batch {
    changed: number;                            // bit set = that register changed in a call (REG_NAMES order)
    writes: { addr: number; len: number }[];    // chip RAM the batch wrote outside its results
}
export const REG_NAMES = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'sp'] as const;

/** Cases per batch: a batch must finish well inside one frame. */
export const BATCH_MAX = 100;
const B = { N: 0, FLAGS: 2, RUNS: 4, CHANGED: 6, EASE: 8, BEFORE: 12, TARGET: 140, CASES: 144 } as const;
const FLAG = { dry: 1, check: 2, c: 4 } as const;
const GUARD_END = 0x8000;                            // bytes from BDATA that a check run owns: batch, then guard pattern
let guardSeed = 1;
const STACK_TOP = 0x07F000, STACK_WATCH = 1024;     // the host's stack (host.s): it changes with every interrupt

/** Loads the assembled bench, points the host's frame hook at it and turns all DMA off but the blitter's (the best case for timing). */
export function loadBench(E: VAmigaHook, code: Uint8Array): void {
    E.write16(MAP.BDATA + B.N, 0);
    E.writeBytes(MAP.BENCH, code);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.DMACON, 0x8240);          // DMA on, blitter only: for the library's blitter variants
    E.write32(MAP.STATUS + ST.HOOK, MAP.BENCH);
}

const s16 = (v: number) => (v << 16) >> 16;

/**
 * Runs one batch on the Amiga and returns each case's result (signed 16-bit)
 * and the batch's run time in colour clocks. step() must run one emulator
 * frame. mode 'dry': the same loop without the call, to time the loop itself.
 * Cases that share a keys array share one track.
 */
export function runBatch(E: VAmigaHook, step: () => void, cases: readonly BenchCase[], target: Target, data: BenchData, mode: 'run' | 'dry' = 'run'): Batch {
    return run(E, step, cases, target, data, mode);
}
/** written(size): called when the batch (size bytes at BDATA) is in memory, just before it runs. */
/** data: how the bench packs every track, and the extra words. */
function run(E: VAmigaHook, step: () => void, cases: readonly BenchCase[], target: Target, data: BenchData, mode: 'run' | 'dry' | 'check', written?: (size: number) => void): Batch {
    if (!cases.length || cases.length > BATCH_MAX) throw new Error('Amigo: a bench batch holds 1..' + BATCH_MAX + ' cases');
    const func = BENCH_FUNCS[target.func];
    if (func === undefined) throw new Error('Amigo: the bench has no function ' + target.func);
    const flags = (mode === 'dry' ? FLAG.dry : mode === 'check' ? FLAG.check : 0) | (target.level === 'c' ? FLAG.c : 0) | (func << 8);
    const w: number[] = [0, flags, E.read16(MAP.BDATA + B.RUNS), 0];
    while (w.length < B.CASES / 2 + cases.length * 3) w.push(0);
    const easeOff = w.length * 2;
    for (const v of EASE_TABLES) w.push(v & 0xFFFF);
    for (const v of data.extra ?? []) w.push(v & 0xFFFF);
    const tracks = new Map<readonly IntKey[], number>();
    cases.forEach((c, i) => {
        let off = tracks.get(c.keys);
        if (off === undefined) {
            off = w.length * 2;
            tracks.set(c.keys, off);
            w.push(...data.pack(c.keys));
        }
        w[B.CASES / 2 + i * 3] = off;
        w[B.CASES / 2 + i * 3 + 1] = c.t & 0xFFFF;
    });
    if (w.length * 2 > 0x7FFF) throw new Error('Amigo: bench batch too big (' + w.length * 2 + ' bytes)');
    const ease = MAP.BDATA + easeOff;
    w[B.EASE / 2] = ease >>> 16; w[B.EASE / 2 + 1] = ease & 0xFFFF;
    E.writeWords(MAP.BDATA, w);
    E.write16(MAP.BDATA + B.N, cases.length);                   // last: this starts the batch
    written?.(w.length * 2);
    for (let i = 0; E.read16(MAP.BDATA + B.N) !== 0; i++) {
        if (i === 4) throw new Error('Amigo: the bench did not run');
        step();
    }
    const clocks = hookCost(E);
    const raw = E.readBytes(MAP.BDATA + B.CASES, cases.length * 6);
    const results = cases.map((_, i) => s16((raw[i * 6 + 4] << 8) | raw[i * 6 + 5]));
    const trackAddr = cases.map((_, i) => MAP.BDATA + w[B.CASES / 2 + i * 3]);
    return { results, clocks, trackAddr };
}

/**
 * A check run of one batch: is the function's declaration true? The bench
 * fills every register that is not an input with a pattern and reports which
 * registers a call changed; here all of chip RAM is compared before and after,
 * and every byte that changed outside the results is reported. The memory
 * behind the batch (up to BDATA + GUARD_END) is filled with a new pattern
 * first, so a write just past the data shows even if it stores a 0.
 * Not seen: a write of the value that was already there, custom registers,
 * fast RAM.
 */
export function checkBatch(E: VAmigaHook, step: () => void, cases: readonly BenchCase[], target: Target, data: BenchData): Checked {
    let before = new Uint8Array(0);
    const b = run(E, step, cases, target, data, 'check', size => {
        const guard = new Uint8Array(GUARD_END - size);
        for (let i = 0; i < guard.length; i++) { guardSeed = (Math.imul(guardSeed, 1664525) + 1013904223) >>> 0; guard[i] = guardSeed >>> 24; }
        E.writeBytes(MAP.BDATA + size, guard);
        before = E.chip().slice();
    });
    const after = E.chip();
    // what may change: the bench's own header and results, the host's stack and its status block
    const ok = (a: number) =>
        (a >= MAP.BDATA && a < MAP.BDATA + B.CASES)
        || (a >= MAP.BDATA + B.CASES && a < MAP.BDATA + B.CASES + cases.length * 6 && (a - MAP.BDATA - B.CASES) % 6 >= 4)
        || (a >= STACK_TOP - STACK_WATCH && a < STACK_TOP)
        || (a >= MAP.STATUS && a < MAP.STATUS + 64);
    const writes: Checked['writes'] = [];
    for (let a = 0; a < before.length; a++) {
        if (before[a] === after[a] || ok(a)) continue;
        const last = writes[writes.length - 1];
        if (last && last.addr + last.len === a) last.len++;
        else writes.push({ addr: a, len: 1 });
    }
    return { ...b, changed: E.read16(MAP.BDATA + B.CHANGED), writes };
}
