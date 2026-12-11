/*
 * Test inputs for the library's functions (the bench's call mode): fixed edge
 * cases, random cases from a seed, and the cases the cost is measured on.
 * A plan knows how much memory it needs; the batcher gives it an address.
 */
import type { CallCase } from '../../amigo/src/benchcall';
import { c2pPackBlit } from '../../amigo/src/lib/c2p';

export interface CallPlan {
    label: string;
    heap: number;                   // bytes of memory it needs
    work: number;                   // bytes it processes (to keep a batch inside one frame)
    build(at: number, unit?: string): CallCase;    // at: where its memory starts (even); unit: the variant's own input, if it has one
}
export interface CallCost { name: string; c: CallPlan; count: number; cpu?: boolean; }
export interface CallSet { edges(): CallPlan[]; random(seed: number, n: number): CallPlan[]; costs(): CallCost[]; }

/** Seeded bytes (mulberry32). */
function bytes(seed: number, n: number): Uint8Array {
    const out = new Uint8Array(n);
    let a = seed >>> 0;
    for (let i = 0; i < n; i++) {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        out[i] = ((t ^ (t >>> 14)) >>> 0) >>> 24;
    }
    return out;
}
function rng(seed: number) {
    let a = seed >>> 0;
    return (lo: number, hi: number) => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return lo + Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (hi - lo + 1));
    };
}

const fill = (len: number, value: number, seed: number): CallPlan => ({
    label: `len ${len}, value $${value.toString(16).toUpperCase().padStart(2, '0')}`, heap: len, work: len,
    build: at => ({ regs: { a0: at, d0: len, d1: value }, init: [{ addr: at, bytes: bytes(seed, len) }], out: [{ addr: at, len }] }),
});
const copy = (len: number, seed: number): CallPlan => ({
    label: `len ${len}`, heap: len * 2 + 16, work: len,
    build: at => {
        const dst = at + len + 16;
        return {
            regs: { a0: at, a1: dst, d0: len },
            init: [{ addr: at, bytes: bytes(seed, len) }, { addr: dst, bytes: bytes(seed ^ 0x5555, len) }],
            out: [{ addr: dst, len }],
        };
    },
});
const rand = (state: number): CallPlan => ({
    label: `state ${state}`, heap: 0, work: 0,
    build: () => ({ regs: { d0: state }, init: [], out: [] }),
});

type C2pLayout = 'interleaved' | 'separate' | 'wide';
type C2pPattern = 'zero' | 'full' | 'checker' | 'gradient' | 'random';
/** c2p: chunky at at (w*h bytes: the blitter's packed input and work buffer share it), then the planes. */
const conv = (w: number, h: number, layout: C2pLayout, pattern: C2pPattern, seed: number): CallPlan => {
    const row = w >> 3;
    const rowStep = layout === 'interleaved' ? 4 * row : layout === 'separate' ? row : row + 8;
    const planeStep = layout === 'interleaved' ? row : h * rowStep;
    const planesLen = 3 * planeStep + (h - 1) * rowStep + row;
    const rnd = bytes(seed, w * h);
    const px = new Uint8Array(w * h).map((_, i) => {
        const x = i % w, y = (i / w) | 0;
        return pattern === 'zero' ? 0 : pattern === 'full' ? 15 : pattern === 'checker' ? ((x ^ y) & 1) * 15
            : pattern === 'gradient' ? (x + y) & 15 : rnd[i] & 15;
    });
    return {
        label: `${w}×${h}, ${layout}, ${pattern}`, heap: w * h + 16 + planesLen, work: w * h,
        build: (at, unit) => {
            const planes = at + w * h + 16, work = at + ((w * h) >> 1);
            const blit = unit === 'c2p.blitter';
            return {
                regs: { a0: at, a1: planes, a2: work, d0: w, d1: h, d2: rowStep, d3: planeStep },
                init: [{ addr: at, bytes: blit ? c2pPackBlit(px, w, h) : px }, { addr: planes, bytes: bytes(seed ^ 0x3C3C, planesLen) }],
                out: [{ addr: planes, len: planesLen }],
                scratch: blit ? [{ addr: work, len: (w * h) >> 1 }] : undefined,
            };
        },
    };
};
const C2P_SIZES = [[16, 1], [16, 2], [32, 1], [16, 16], [48, 5], [64, 8], [80, 3], [128, 4], [320, 2]];
const C2P_LAYOUTS: C2pLayout[] = ['interleaved', 'separate', 'wide'];
const C2P_PATTERNS: C2pPattern[] = ['zero', 'full', 'checker', 'gradient', 'random'];

const LENS = [0, 2, 4, 6, 46, 48, 50, 94, 96, 126, 128, 130, 254, 256, 258, 1022, 1024, 4096, 8192];
const memCosts = (make: (len: number) => CallPlan): CallCost[] => [
    { name: '1 KB', c: make(1024), count: 10 },
    { name: '10 KB', c: make(10240), count: 1 },
    { name: '1 KB, CPU busy', c: make(1024), count: 1, cpu: true },
    { name: '10 KB, CPU busy', c: make(10240), count: 1, cpu: true },
];

export const CALL_CASES: Record<string, CallSet> = {
    mem_fill: {
        edges: () => LENS.flatMap((len, i) => [0x00, 0xFF, 0x80, 0x5A].map((v, j) => fill(len, v, i * 4 + j + 1))),
        random: (seed, n) => { const r = rng(seed); return Array.from({ length: n }, (_, i) => fill(r(0, 2048) * 2, r(0, 255), seed * 7919 + i)); },
        costs: () => memCosts(len => fill(len, 0xA5, 1)),
    },
    mem_copy: {
        edges: () => LENS.map((len, i) => copy(len, i + 1)),
        random: (seed, n) => { const r = rng(seed); return Array.from({ length: n }, (_, i) => copy(r(0, 2048) * 2, seed * 7919 + i)); },
        costs: () => memCosts(len => copy(len, 1)),
    },
    c2p: {
        edges: () => C2P_SIZES.flatMap(([w, h], i) => C2P_LAYOUTS.flatMap((l, j) => C2P_PATTERNS.map((p, k) => conv(w, h, l, p, i * 100 + j * 10 + k + 1)))),
        random: (seed, n) => {
            const r = rng(seed);
            return Array.from({ length: n }, (_, i) => conv(r(1, 4) * 16, r(1, 12), C2P_LAYOUTS[r(0, 2)], 'random', seed * 7919 + i));
        },
        costs: () => [
            { name: '64×64', c: conv(64, 64, 'interleaved', 'random', 1), count: 1 },
            { name: '128×128', c: conv(128, 128, 'interleaved', 'random', 2), count: 1 },
            { name: '64×64, CPU busy', c: conv(64, 64, 'interleaved', 'random', 1), count: 1, cpu: true },
            { name: '128×128, CPU busy', c: conv(128, 128, 'interleaved', 'random', 2), count: 1, cpu: true },
        ],
    },
    rand16: {
        edges: () => [1, 2, 0x8000, 0xFFFF, 0x7FFF, 0x0101, 0xACE1].map(rand),
        random: (seed, n) => { const r = rng(seed); return Array.from({ length: n }, () => rand(r(1, 0xFFFF))); },
        costs: () => [{ name: '1 call', c: rand(0xACE1), count: 100 }],
    },
};
