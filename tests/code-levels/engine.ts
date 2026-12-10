/*
 * Test 6, code levels: functions (tween_num, tween_col), each with its declaration and its
 * levels (TS, C, asm). The compare runs the same inputs through the TS twin
 * (here) and through the asm and the C level (on the emulated Amiga, via
 * Amigo's bench), checks that every result is the same and that each level
 * keeps to the declaration, and measures what a call costs.
 */
import * as Amigo from '../../amigo/src/amigo';
import { frameLoop, type FrameLoop } from '../../amigo/src/frames';
import { loadBench, runBatch, checkBatch, BATCH_MAX, BENCH_FUNCS, REG_NAMES, type AmigaLevel, type BenchCase } from '../../amigo/src/bench';
import { FRAME_CLOCKS } from '../../amigo/src/player';
import { ADAPTERS } from '../../amigo/src/adapters';
import type { Declaration, Level } from '../../amigo/src/decl';
import type { Layout } from '../../amigo/src/layout';
import type { EmuWindow } from '../../amigo/src/vamigahook';
import { CASES } from './cases';
import { scopeOf, hashScope } from '../../amigo/src/scope';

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

/** Functions the compare can run: in the bench, with a TS adapter, test inputs and a track layout. */
export const canCompare = (d: Declaration) => d.name in BENCH_FUNCS && d.name in ADAPTERS && d.name in CASES && !!d.layouts?.track;

// --- owner, stale, pinned: from the recorded stamps and the code's hashes ---------------
/** The hash of a level's code (its scope) as the page has it now. */
export const hashOf = (d: Declaration, level: Level) => hashScope(code(d, level));
/**
 * A level's status against its stamp. owner: the level the others come from.
 * unverified: never stamped. changed: its own code changed since the stamp.
 * stale: the owner's code changed since the stamp (it may need to be derived again).
 * current: stamped, and neither changed since.
 */
export type Status = 'owner' | 'empty' | 'unverified' | 'changed' | 'stale' | 'current';
export function status(d: Declaration, level: Level): Status {
    const info = d.levels[level];
    if (level === d.owner) return 'owner';
    if (info.state === 'empty') return 'empty';
    const st = info.verified;
    if (!st) return 'unverified';
    if (st.self !== hashOf(d, level)) return 'changed';
    if (st.owner !== hashOf(d, d.owner)) return 'stale';
    return 'current';
}
/** The stamp command for a level that passed the compare but whose stamp is missing or old. */
export function stampCommand(d: Declaration, level: Level): string | null {
    return verified(d, level) && status(d, level) !== 'current' ? `node amigo/tools/stamp.mjs ${d.name} ${level}` : null;
}

// --- state ---------------------------------------------------------------------------
export const RANDOM_CASES = 2000;
/** The levels that run on the Amiga and are compared with the TS twin. */
export const AMIGA_LEVELS: readonly AmigaLevel[] = ['asm', 'c'];
export interface Diff { n: number; c: BenchCase; ts: number; got: number; }
/** The declaration check: what a level did besides returning results. */
export interface DeclCheck {
    changed: string[];          // registers a call changed (the output register too)
    undeclared: string[];       // changed, but neither the output nor in "changes"
    unused: string[];           // in "changes", but never changed
    inputDiffs: number;         // results that changed when the other registers held a pattern
    writes: { addr: number; len: number }[];    // chip RAM written outside the results (the first places)
    ok: boolean;
}
/** One level's compare against the TS twin. */
export interface LevelResult {
    total: number; equal: number; diffs: Diff[];        // the first differences
    decl: DeclCheck;
    costs: number[];                                    // % of the frame for one call, per cost case
    avgPct: number;                                     // over the random cases
}
export interface Result { name: string; seed: number; costNames: string[]; levels: Partial<Record<AmigaLevel, LevelResult>>; }
export const ui = {
    status: '', ready: false,
    selected: decls[0]?.name ?? '', level: 'ts' as Level,
    seed: 1, running: false, error: '', results: {} as Record<string, Result>,     // the last compare of each function
};
export const selected = (): Declaration | undefined => decls.find(d => d.name === ui.selected);
/** The last compare's result for one level of this function, if it ran. */
export function resultOf(d: Declaration, level: Level): LevelResult | undefined {
    const r = ui.results[d.name];
    return r && level !== 'ts' ? r.levels[level] : undefined;
}
export function breaksDecl(d: Declaration, level: Level): boolean {
    const r = resultOf(d, level);
    return !!r && !r.decl.ok;
}
/** A level is verified when the last compare found no difference from the TS twin and it kept to the declaration. */
export function verified(d: Declaration, level: Level): boolean {
    const r = resultOf(d, level);
    return !!r && r.equal === r.total && r.decl.ok;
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
function compareLevel(d: Declaration, level: AmigaLevel, seed: number): LevelResult {
    const E = W!.vAmigaHook, step = () => loop!.stepQuiet(), adapter = ADAPTERS[d.name];
    const layouts = d.layouts as Record<string, Layout>;
    const target = { func: d.name, level }, set = CASES[d.name];
    const run = (cases: BenchCase[], dry = false) => runBatch(E, step, cases, target, layouts.track, dry ? 'dry' : 'run');
    const diffs: Diff[] = [];
    let total = 0, equal = 0;
    let changedBits = 0, inputDiffs = 0;
    const writes: DeclCheck['writes'] = [];
    /** Runs the cases in batches, checks each result; returns the colour clocks of the full batches and their count. */
    const check = (cases: BenchCase[]) => {
        let clocks = 0, timed = 0;
        for (let i = 0; i < cases.length; i += BATCH_MAX) {
            const part = cases.slice(i, i + BATCH_MAX);
            // first as a check run (registers, memory, hidden inputs), then the plain run
            const k = checkBatch(E, step, part, target, layouts.track);
            const b = run(part);
            if (part.length === BATCH_MAX) { clocks += b.clocks; timed += BATCH_MAX; }
            changedBits |= k.changed;
            inputDiffs += k.results.filter((r, j) => r !== b.results[j]).length;
            for (const w of k.writes) if (writes.length < 8 && !writes.some(x => x.addr === w.addr)) writes.push(w);
            part.forEach((c, j) => {
                // the TS level reads the very track the Amiga read, from chip RAM, through the layout
                const at = b.trackAddr[j];
                const ts = (adapter(layouts, i => E.read16(at + i * 2), c.t) << 16) >> 16;
                total++;
                if (ts === b.results[j]) equal++;
                else if (diffs.length < 10) diffs.push({ n: total, c, ts, got: b.results[j] });
            });
        }
        return { clocks, timed };
    };
    check(set.edges());
    const rnd = check(set.random(seed, RANDOM_CASES));
    // cost: batches of BATCH_MAX calls, minus the same loop without the call
    const fill = (c: BenchCase) => Array.from({ length: BATCH_MAX }, () => c);
    const some = set.costs();
    const dry = run(fill(some[0].c), true).clocks;
    const pct = (clocks: number, calls: number) => (clocks - dry * calls / BATCH_MAX) / calls / FRAME_CLOCKS * 100;
    const changed = REG_NAMES.filter((_, i) => changedBits & (1 << i));
    const allowed = new Set([d.output.reg, ...d.changes]);
    const undeclared = changed.filter(r => !allowed.has(r));
    const decl: DeclCheck = {
        changed, undeclared, unused: d.changes.filter(r => !changed.includes(r as typeof REG_NAMES[number])),
        inputDiffs, writes,
        // every write counts: these functions declare none (one that declares writes needs its ranges allowed here)
        ok: !undeclared.length && !inputDiffs && !writes.length,
    };
    return {
        total, equal, diffs, decl,
        costs: some.map(s => pct(run(fill(s.c)).clocks, BATCH_MAX)),
        avgPct: pct(rnd.clocks, rnd.timed),
    };
}
/** Compares every level that has code (not the owner's own level, not an empty one). */
function compare(d: Declaration, seed: number): Result {
    const levels: Result['levels'] = {};
    for (const l of AMIGA_LEVELS) if (d.levels[l].state !== 'empty') levels[l] = compareLevel(d, l, seed);
    return { name: d.name, seed, costNames: CASES[d.name].costs().map(c => c.name), levels };
}

/** Runs the compare for the selected function (the page shows "running" first). */
export function runCompare(): void {
    const d = selected();
    if (!d || !ui.ready || ui.running || !canCompare(d)) return;
    ui.running = true; ui.error = '';
    changed();
    setTimeout(() => {
        try { ui.results[d.name] = compare(d, ui.seed); }
        catch (e) { ui.error = (e as Error).message; delete ui.results[d.name]; }
        ui.running = false;
        changed();
    }, 30);
}
