/*
 * Test 6, code levels: one function (tween_num) with its declaration and its
 * levels (TS, C, asm). The compare runs the same inputs through the TS twin
 * (here) and the asm (on the emulated Amiga, via Amigo's bench) and checks
 * that every result is the same; it also measures what a call costs.
 */
import * as Amigo from '../../amigo/src/amigo';
import { frameLoop, type FrameLoop } from '../../amigo/src/frames';
import { loadBench, runBatch, BATCH_MAX, type BenchCase } from '../../amigo/src/bench';
import { FRAME_CLOCKS } from '../../amigo/src/player';
import { tweenNumber } from '../../amigo/src/tween';
import type { Declaration, Level } from '../../amigo/src/decl';
import type { EmuWindow } from '../../amigo/src/vamigahook';
import { edgeCases, randomCases, costCases } from './cases';
import { scopeOf } from './scope';

// --- declarations and sources (bundled as text) -------------------------------------
const raw = (g: Record<string, unknown>) => g as Record<string, string>;
const declFiles = raw(import.meta.glob('../../amigo/decl/*.json', { query: '?raw', import: 'default', eager: true }));
const sourceFiles = raw(import.meta.glob(['../../amigo/src/*.ts', '../../amigo/asm/*.s', '../../amigo/c/*.c'],
    { query: '?raw', import: 'default', eager: true }));

export const decls: Declaration[] = Object.values(declFiles).map(t => JSON.parse(t) as Declaration);
/** The code of one level of a function: only the function's scope. */
export function code(d: Declaration, level: Level): string {
    const info = d.levels[level];
    const src = sourceFiles['../../' + info.file];
    return src === undefined ? `(${info.file}: not found)` : scopeOf(src, level, info.scope);
}

/** Functions the bench can run: the TS twin of each. */
const TS_TWIN: Record<string, (c: BenchCase) => number> = {
    tween_num: c => tweenNumber(c.keys, c.t),
};
export const canCompare = (d: Declaration) => d.name in TS_TWIN;

// --- state ---------------------------------------------------------------------------
export const RANDOM_CASES = 2000;
export interface Diff { n: number; c: BenchCase; ts: number; asm: number; }
export interface Result {
    name: string; seed: number; total: number; equal: number; diffs: Diff[];     // the first differences
    costs: { name: string; pct: number }[];                                      // % of the frame for one call
    avgPct: number;                                                              // over the random cases
}
export const ui = {
    status: '', ready: false,
    selected: decls[0]?.name ?? '', level: 'ts' as Level,
    seed: 1, running: false, error: '', result: null as Result | null,
};
export const selected = (): Declaration | undefined => decls.find(d => d.name === ui.selected);
/** A level is verified when the last compare of this function found no difference. */
export function verified(d: Declaration, level: Level): boolean {
    const r = ui.result;
    return level === 'asm' && !!r && r.name === d.name && r.equal === r.total;
}

let version = 0;
const subs = new Set<() => void>();
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getVersion = () => version;
export function changed(): void { version++; subs.forEach(f => f()); }
export function setStatus(s: string): void { ui.status = s; changed(); }
export function select(name: string): void { ui.selected = name; changed(); }
export function setLevel(l: Level): void { ui.level = l; changed(); }
export function setSeed(n: number): void { if (Number.isFinite(n)) { ui.seed = Math.max(0, Math.floor(n)); changed(); } }

// --- the emulator ----------------------------------------------------------------------
let W: EmuWindow | null = null;
let loop: FrameLoop | null = null;

export async function start(w: EmuWindow): Promise<void> {
    const bench = new Uint8Array(await (await fetch('bench.bin')).arrayBuffer());
    W = w;
    loop = frameLoop(w, () => { loadBench(w.vAmigaHook, bench); ui.ready = true; setStatus('ready'); }, () => { /* nothing per frame */ });
}

// --- compare -----------------------------------------------------------------------------
function compare(d: Declaration, seed: number): Result {
    const E = W!.vAmigaHook, step = () => loop!.stepQuiet(), twin = TS_TWIN[d.name];
    const run = (cases: BenchCase[], dry = false) => runBatch(E, step, cases, dry);
    const diffs: Diff[] = [];
    let total = 0, equal = 0;
    /** Runs the cases in batches, checks each result; returns the colour clocks of the full batches and their count. */
    const check = (cases: BenchCase[]) => {
        let clocks = 0, timed = 0;
        for (let i = 0; i < cases.length; i += BATCH_MAX) {
            const part = cases.slice(i, i + BATCH_MAX);
            const b = run(part);
            if (part.length === BATCH_MAX) { clocks += b.clocks; timed += BATCH_MAX; }
            part.forEach((c, j) => {
                const ts = (twin(c) << 16) >> 16;
                total++;
                if (ts === b.results[j]) equal++;
                else if (diffs.length < 10) diffs.push({ n: total, c, ts, asm: b.results[j] });
            });
        }
        return { clocks, timed };
    };
    check(edgeCases());
    const rnd = check(randomCases(seed, RANDOM_CASES));
    // cost: batches of BATCH_MAX calls, minus the same loop without the call
    const fill = (c: BenchCase) => Array.from({ length: BATCH_MAX }, () => c);
    const some = costCases();
    const dry = run(fill(some[0].c), true).clocks;
    const pct = (clocks: number, calls: number) => (clocks - dry * calls / BATCH_MAX) / calls / FRAME_CLOCKS * 100;
    return {
        name: d.name, seed, total, equal, diffs,
        costs: some.map(s => ({ name: s.name, pct: pct(run(fill(s.c)).clocks, BATCH_MAX) })),
        avgPct: pct(rnd.clocks, rnd.timed),
    };
}

/** Runs the compare for the selected function (the page shows "running" first). */
export function runCompare(): void {
    const d = selected();
    if (!d || !ui.ready || ui.running || !canCompare(d)) return;
    ui.running = true; ui.error = '';
    changed();
    setTimeout(() => {
        try { ui.result = compare(d, ui.seed); }
        catch (e) { ui.error = (e as Error).message; ui.result = null; }
        ui.running = false;
        changed();
    }, 30);
}
