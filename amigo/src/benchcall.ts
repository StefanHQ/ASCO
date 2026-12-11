/*
 * Bench, call mode (amigo/asm/bench.s, ".call"): runs a library function with
 * any registers in and out. Per case JS writes the registers to load (the
 * inputs, a pattern in the others) and the memory the case needs; the bench
 * calls the function and stores every register after it. With the memory
 * read back, JS checks the result, the registers the function changed, the
 * memory it wrote and the stack.
 */
import { MAP } from './amigo';
import { FRAME_CLOCKS } from './player';
import { BENCH_FUNCS, REG_NAMES } from './bench';
import type { VAmigaHook } from './vamigahook';

export type CallReg = typeof REG_NAMES[number];
/** The registers a record holds: d0-d7, a0-a6 (not sp). */
export const CALL_REGS = REG_NAMES.slice(0, 15);
export const RECORD = 128;
const B = { N: 0, FLAGS: 2, RUNS: 4, CIA: 28, BEAM: 32, TARGET: 140, CASES: 144 } as const;
const FLAG = { dry: 1, call: 8 } as const;
/** Bytes from BDATA a batch may use: header, records, then the cases' memory (the rest up to 0x8000 is a guard). */
export const CALL_ROOM = 0x7000;
const GUARD_END = 0x8000;
const STACK_TOP = 0x07F000, STACK_WATCH = 1024;
/** Frames a batch may take (long functions run over several frames). */
const STEP_MAX = 120;

export interface Block { addr: number; len: number; }
/** One call: its input registers, the memory to set up before it, the memory it may write (its output). */
export interface CallCase {
    regs: Partial<Record<CallReg, number>>;
    init: { addr: number; bytes: Uint8Array }[];
    out: Block[];
    scratch?: Block[];              // memory it may write but that is not a result (a work buffer)
}
export interface CallRun {
    clocks: number;
    regsIn: number[][];             // per case: the 15 registers loaded
    regsOut: number[][];            // per case: the 15 registers after the call
    stackOk: boolean[];             // per case: sp after = sp before
    mem: Uint8Array;                // chip RAM after the batch
    writes: Block[];                // check runs: chip RAM written outside the outputs, records, stack and status
}
/** Where the cases' memory starts for a batch of n cases. */
export const heapStart = (n: number) => MAP.BDATA + B.CASES + n * RECORD;

/** Registers that are not inputs get a pattern: two sets, to find a function that reads one (all even: safe as addresses). */
export const PATTERNS = [
    (r: number) => (0x5A5A0000 | (r << 9)) >>> 0,
    (r: number) => (0x2DA40000 | (r << 9) | 0x100) >>> 0,
];

/**
 * Runs one batch. func: the function's name in BENCH_FUNCS. pattern: 0 or 1.
 * check: also guard the free memory and report every write outside the outputs.
 */
export function runCalls(E: VAmigaHook, step: () => void, cases: readonly CallCase[], func: string,
    opts: { dry?: boolean; pattern?: number; check?: boolean } = {}): CallRun {
    const num = BENCH_FUNCS[func];
    if (num === undefined) throw new Error('Amigo: the bench has no function ' + func);
    const pat = PATTERNS[opts.pattern ?? 0];
    const flags = FLAG.call | (opts.dry ? FLAG.dry : 0) | (num << 8);
    const head = [0, flags, E.read16(MAP.BDATA + B.RUNS), 0];
    while (head.length < B.CASES / 2) head.push(0);
    E.writeWords(MAP.BDATA, head);
    const regsIn = cases.map(c => CALL_REGS.map((r, i) => (c.regs[r] ?? pat(i)) >>> 0));
    regsIn.forEach((rs, i) => {
        const w: number[] = [];
        for (const v of rs) w.push(v >>> 16, v & 0xFFFF);
        while (w.length < RECORD / 2) w.push(0);
        E.writeWords(MAP.BDATA + B.CASES + i * RECORD, w);
    });
    let end = heapStart(cases.length);
    for (const c of cases) for (const b of c.init) { E.writeBytes(b.addr, b.bytes); end = Math.max(end, b.addr + b.bytes.length); }
    for (const c of cases) for (const o of c.out) end = Math.max(end, o.addr + o.len);
    if (end > MAP.BDATA + CALL_ROOM) throw new Error('Amigo: call batch too big');
    let before: Uint8Array | null = null;
    if (opts.check) {
        const guard = new Uint8Array(MAP.BDATA + GUARD_END - end);
        let g = 0x9E3779B9;
        for (let i = 0; i < guard.length; i++) { g = (Math.imul(g, 1664525) + 1013904223) >>> 0; guard[i] = g >>> 24; }
        E.writeBytes(end, guard);
        before = E.chip().slice();
    }
    E.write16(MAP.BDATA + B.N, cases.length);                   // last: this starts the batch
    for (let i = 0; E.read16(MAP.BDATA + B.N) !== 0; i++) {
        if (i === STEP_MAX) throw new Error('Amigo: the bench did not run');
        step();
    }
    // the beam gives the position within a frame; the CIA timer (E clock = 5 colour clocks) how many frames went by
    const pos = (v: number) => ((v >>> 8) & 0x1FF) * 227 + (v & 0xFF);
    const beam = pos(E.read32(MAP.BDATA + B.BEAM + 4)) - pos(E.read32(MAP.BDATA + B.BEAM));
    const cia = ((0xFFFF - E.read16(MAP.BDATA + B.CIA)) * 65536 + (0xFFFF - E.read16(MAP.BDATA + B.CIA + 2))) * 5;
    const clocks = beam + Math.round((cia - beam) / FRAME_CLOCKS) * FRAME_CLOCKS;
    const mem = E.chip().slice();
    const long = (a: number) => ((mem[a] << 24) | (mem[a + 1] << 16) | (mem[a + 2] << 8) | mem[a + 3]) >>> 0;
    const rec = (i: number) => MAP.BDATA + B.CASES + i * RECORD;
    const regsOut = cases.map((_, i) => CALL_REGS.map((_, r) => long(rec(i) + 60 + r * 4)));
    const stackOk = cases.map((_, i) => long(rec(i) + 120) === long(rec(i) + 124));
    const writes: Block[] = [];
    if (before) {
        const outs = cases.flatMap(c => [...c.out, ...(c.scratch ?? [])]);
        const ok = (a: number) =>
            (a >= MAP.BDATA && a < heapStart(cases.length))
            || outs.some(o => a >= o.addr && a < o.addr + o.len)
            || (a >= STACK_TOP - STACK_WATCH && a < STACK_TOP)
            || (a >= MAP.STATUS && a < MAP.STATUS + 64);
        for (let a = 0; a < before.length; a++) {
            if (before[a] === mem[a] || ok(a)) continue;
            const last = writes[writes.length - 1];
            if (last && last.addr + last.len === a) last.len++;
            else writes.push({ addr: a, len: 1 });
        }
    }
    return { clocks, regsIn, regsOut, stackOk, mem, writes };
}
