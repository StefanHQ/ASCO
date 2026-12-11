/*
 * Test 6, code levels: functions (tween_num, tween_col and its variants), each with
 * its declaration and its levels (TS, C, asm). The compare runs the same inputs through the TS twin
 * (here) and through the asm and the C level (on the emulated Amiga, via
 * Amigo's bench), checks that every result is the same and that each level
 * keeps to the declaration, and measures what a call costs. A variant is also
 * compared with the exact function: its error against its declared accuracy.
 */
import * as Amigo from '../../amigo/src/amigo';
import { frameLoop, type FrameLoop } from '../../amigo/src/frames';
import { loadBench, runBatch, checkBatch, BATCH_MAX, BATCH_FIXED, BENCH_FUNCS, REG_NAMES, type AmigaLevel, type BenchCase, type BenchData } from '../../amigo/src/bench';
import { FRAME_CLOCKS } from '../../amigo/src/player';
import { ADAPTERS, benchData } from '../../amigo/src/adapters';
import { units, type Declaration, type Level } from '../../amigo/src/decl';
import type { Layout } from '../../amigo/src/layout';
import type { EmuWindow } from '../../amigo/src/vamigahook';
import { CASES } from './cases';
import { scopeOf, hashScope } from '../../amigo/src/scope';
import { runCalls, heapStart, CALL_ROOM, RECORD, CALL_REGS, type CallCase } from '../../amigo/src/benchcall';
import { CALL_TWINS } from '../../amigo/src/lib/twins';
import { CALL_CASES, type CallPlan } from './callcases';

// --- declarations and sources (bundled as text) -------------------------------------
const raw = (g: Record<string, unknown>) => g as Record<string, string>;
const declFiles = raw(import.meta.glob('../../amigo/decl/*.json', { query: '?raw', import: 'default', eager: true }));
const sourceFiles = raw(import.meta.glob(['../../amigo/src/*.ts', '../../amigo/asm/*.s', '../../amigo/c/*.c'],
    { query: '?raw', import: 'default', eager: true }));

/** Every function, each followed by its variants ("name.variant"). */
export const decls: Declaration[] = Object.values(declFiles).flatMap(t => units(JSON.parse(t) as Declaration));
/** A function's variants. */
export const variantsOf = (d: Declaration) => decls.filter(x => x.base === d.name);
/** The code of one level of a function: only the function's scope. */
export function code(d: Declaration, level: Level): string {
    const info = d.levels[level];
    if (!info.file) return '(no code at this level)';
    const src = sourceFiles['../../' + info.file];
    return src === undefined ? `(${info.file}: not found)` : scopeOf(src, level, info.scope);
}

/** Functions the compare can run: in the bench, with a TS adapter, test inputs and a track layout. */
export const canCompare = (d: Declaration) => d.bench === 'call'
    ? d.name in BENCH_FUNCS && d.name in CALL_TWINS && (d.base ?? d.name) in CALL_CASES
    : d.name in BENCH_FUNCS && d.name in ADAPTERS && (d.base ?? d.name) in CASES && !!d.layouts?.track;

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
/** A case whose result differs: what went in, the TS twin's result, the level's. */
export interface Diff { n: number; input: string; ts: string; got: string; }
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
/** A variant against the exact function (its asm results against the exact TS twin on the same keys). */
export interface VsExact { compared: number; differ: number; maxErr: number; limit: number; per?: string; ok: boolean; }
export interface LevelResult {
    total: number; equal: number; diffs: Diff[];        // the first differences
    skipped: number;                                    // cases outside the function's limits (e.g. too long to bake)
    vsExact?: VsExact;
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
/** Byte room in a batch for tracks and cases (the bench reaches its data with 16-bit offsets). */
const BATCH_ROOM = 0x7000;

/** Splits the cases into batches that fit; cases the function cannot take are counted, not run. */
function batches(cases: BenchCase[], data: BenchData): { list: BenchCase[][]; skipped: number } {
    const room = BATCH_ROOM - BATCH_FIXED - (data.extra?.length ?? 0) * 2;
    const size = new Map<readonly unknown[], number>();
    const list: BenchCase[][] = [];
    let cur: BenchCase[] = [], used = 0, skipped = 0;
    let inCur = new Set<readonly unknown[]>();
    for (const c of cases) {
        if (data.fits && !data.fits(c.keys)) { skipped++; continue; }
        if (!size.has(c.keys)) size.set(c.keys, data.pack(c.keys).length * 2);
        const need = () => 6 + (inCur.has(c.keys) ? 0 : size.get(c.keys)!);
        if (cur.length && (cur.length === BATCH_MAX || used + need() > room)) { list.push(cur); cur = []; used = 0; inCur = new Set(); }
        used += need(); cur.push(c); inCur.add(c.keys);
    }
    if (cur.length) list.push(cur);
    return { list, skipped };
}

function compareLevel(d: Declaration, level: AmigaLevel, seed: number): LevelResult {
    const E = W!.vAmigaHook, step = () => loop!.stepQuiet(), adapter = ADAPTERS[d.name];
    const layouts = d.layouts as Record<string, Layout>;
    const target = { func: d.name, level }, set = CASES[d.base ?? d.name], data = benchData(d.name, layouts);
    const run = (cases: BenchCase[], dry = false) => runBatch(E, step, cases, target, data, dry ? 'dry' : 'run');
    // the bench's own cost: the loop without the call, for a full batch and a small one
    const fill = (c: BenchCase, n = BATCH_MAX) => Array.from({ length: n }, () => c);
    const some = set.costs();
    const dryFull = run(fill(some[0].c), true).clocks, drySmall = run(fill(some[0].c, 10), true).clocks;
    const dryPerCall = (dryFull - drySmall) / (BATCH_MAX - 10), dryFixed = drySmall - dryPerCall * 10;
    const net = (clocks: number, calls: number) => clocks - dryFixed - dryPerCall * calls;
    const pct = (clocks: number, calls: number) => clocks / calls / FRAME_CLOCKS * 100;

    const diffs: Diff[] = [];
    let total = 0, equal = 0, skipped = 0;
    let changedBits = 0, inputDiffs = 0;
    const writes: DeclCheck['writes'] = [];
    const vs = d.base && d.accuracy ? { compared: 0, differ: 0, maxErr: 0 } : null;
    /** Runs the cases in batches, checks each result; returns the net colour clocks and the calls they cover. */
    const check = (cases: BenchCase[]) => {
        let clocks = 0, calls = 0;
        const bs = batches(cases, data);
        skipped += bs.skipped;
        for (const part of bs.list) {
            // first as a check run (registers, memory, hidden inputs), then the plain run
            const k = checkBatch(E, step, part, target, data);
            const b = run(part);
            clocks += net(b.clocks, part.length); calls += part.length;
            changedBits |= k.changed;
            inputDiffs += k.results.filter((r, j) => r !== b.results[j]).length;
            for (const w of k.writes) if (writes.length < 8 && !writes.some(x => x.addr === w.addr)) writes.push(w);
            part.forEach((c, j) => {
                // the TS level reads the very track the Amiga read, from chip RAM, through the layout
                const at = b.trackAddr[j];
                const ts = (adapter(layouts, i => E.read16(at + i * 2), c.t) << 16) >> 16;
                total++;
                if (ts === b.results[j]) equal++;
                else if (diffs.length < 10) diffs.push({ n: total, input: `t ${c.t} · ` + c.keys.map(k => `(${k.t}, ${k.v}, ${k.ease})`).join(' '), ts: hex(ts), got: hex(b.results[j]) });
                if (vs) {
                    const err = set.err(set.ref(c), b.results[j]);
                    vs.compared++;
                    if (err) vs.differ++;
                    vs.maxErr = Math.max(vs.maxErr, err);
                }
            });
        }
        return { clocks, calls };
    };
    check(set.edges());
    const rnd = check(set.random(seed, RANDOM_CASES));
    const changed = REG_NAMES.filter((_, i) => changedBits & (1 << i));
    const allowed = new Set([d.output?.reg ?? '', ...d.changes]);
    const undeclared = changed.filter(r => !allowed.has(r));
    const decl: DeclCheck = {
        changed, undeclared, unused: d.changes.filter(r => !changed.includes(r as typeof REG_NAMES[number])),
        inputDiffs, writes,
        // every write counts: these functions declare none (one that declares writes needs its ranges allowed here)
        ok: !undeclared.length && !inputDiffs && !writes.length,
    };
    const vsExact: VsExact | undefined = vs && d.accuracy
        ? { ...vs, limit: d.accuracy.max, per: d.accuracy.per, ok: vs.maxErr <= d.accuracy.max } : undefined;
    return {
        total, equal, diffs, skipped, vsExact, decl,
        costs: some.map(s => pct(net(run(fill(s.c)).clocks, BATCH_MAX), BATCH_MAX)),
        avgPct: pct(rnd.clocks, rnd.calls),
    };
}
const hex = (v: number) => `${v} $${(v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0')}`;
const hexAddr = (v: number) => '$' + v.toString(16).toUpperCase().padStart(6, '0');

// --- compare, call mode (the library) -----------------------------------------------------
/** The most a batch may process: one batch must end inside one frame. */
const WORK_MAX = 6144;
/** Splits plans into batches that fit in memory and in a frame. */
function callBatches(plans: CallPlan[]): CallPlan[][] {
    const list: CallPlan[][] = [];
    let cur: CallPlan[] = [], heap = 0, work = 0;
    const fits = (p: CallPlan) => 144 + (cur.length + 1) * RECORD + heap + p.heap + 16 <= CALL_ROOM && work + p.work <= WORK_MAX && cur.length < BATCH_MAX;
    for (const p of plans) {
        if (cur.length && !fits(p)) { list.push(cur); cur = []; heap = 0; work = 0; }
        cur.push(p); heap += p.heap + 16; work += p.work;
    }
    if (cur.length) list.push(cur);
    return list;
}
/**
 * The cases of a batch at their addresses (16 free bytes after each case's memory: an overrun shows).
 * records: how many records the batch has (more than the plans when one case is called many times).
 */
function place(plans: CallPlan[], records = plans.length, unit?: string): CallCase[] {
    let at = heapStart(records);
    return plans.map(p => { const c = p.build(at, unit); at += (p.heap + 16 + 1) & ~1; return c; });
}

function compareCall(d: Declaration, level: AmigaLevel, seed: number): LevelResult {
    if (level !== 'asm') throw new Error('call mode: asm level only');
    const E = W!.vAmigaHook, step = () => loop!.stepQuiet(), twin = CALL_TWINS[d.name], set = CALL_CASES[d.base ?? d.name];
    const outMask = d.output ? (d.output.type.endsWith('16') ? 0xFFFF : d.output.type.endsWith('8') ? 0xFF : 0xFFFFFFFF) : 0;
    const outIdx = d.output ? CALL_REGS.indexOf(d.output.reg as typeof CALL_REGS[number]) : -1;
    const net = (() => {
        const c = set.costs()[0].c, many = (n: number) => { const cs = place([c], n); return Array.from({ length: n }, () => cs[0]); };
        const full = runCalls(E, step, many(BATCH_MAX), d.name, { dry: true }).clocks;
        const small = runCalls(E, step, many(10), d.name, { dry: true }).clocks;
        const perCall = (full - small) / (BATCH_MAX - 10), fixed = small - perCall * 10;
        return (clocks: number, calls: number) => clocks - fixed - perCall * calls;
    })();
    const pct = (clocks: number, calls: number) => clocks / calls / FRAME_CLOCKS * 100;

    const diffs: Diff[] = [];
    let total = 0, equal = 0, changedBits = 0, inputDiffs = 0, stackBad = 0;
    const writes: DeclCheck['writes'] = [];
    /** Runs plans in batches and checks every case; returns the net clocks and calls. */
    const check = (plans: CallPlan[]) => {
        let clocks = 0, calls = 0;
        for (const part of callBatches(plans)) {
            const cases = place(part), run = place(part, part.length, d.name);   // run: the unit's own input, if it has one
            const a = runCalls(E, step, run, d.name, { pattern: 0, check: true });
            const b = runCalls(E, step, run, d.name, { pattern: 1 });
            clocks += net(a.clocks, cases.length); calls += cases.length;
            for (const w of a.writes) if (writes.length < 8 && !writes.some(x => x.addr === w.addr)) writes.push(w);
            // the TS twin, on a byte copy of the memory as the cases set it up
            const mem = new Uint8Array(a.mem.length);
            for (const c of cases) for (const blk of c.init) mem.set(blk.bytes, blk.addr);
            cases.forEach((c, i) => {
                a.regsIn[i].forEach((v, r) => { if (v !== a.regsOut[i][r]) changedBits |= 1 << r; });
                if (!a.stackOk[i]) stackBad++;
                const out = twin(mem, c.regs);
                let bad = '';
                if (outIdx >= 0 && ((a.regsOut[i][outIdx] & outMask) >>> 0) !== ((out ?? 0) & outMask) >>> 0)
                    bad = `${d.output!.reg} ${hex(out ?? 0)} / ${hex(a.regsOut[i][outIdx])}`;
                for (const o of c.out) for (let k = 0; k < o.len && !bad; k++)
                    if (mem[o.addr + k] !== a.mem[o.addr + k]) bad = `byte ${k} at ${hexAddr(o.addr + k)}: $${mem[o.addr + k].toString(16)} / $${a.mem[o.addr + k].toString(16)}`;
                // the same outputs with the other pattern in the other registers
                const same = (outIdx < 0 || ((a.regsOut[i][outIdx] ^ b.regsOut[i][outIdx]) & outMask) === 0)
                    && c.out.every(o => a.mem.subarray(o.addr, o.addr + o.len).every((v, k) => v === b.mem[o.addr + k]));
                if (!same) inputDiffs++;
                total++;
                if (!bad) equal++;
                else if (diffs.length < 10) {
                    const [ts, got] = bad.includes(' / ') ? [bad.split(' / ')[0], bad.split(' / ')[1]] : [bad, ''];
                    diffs.push({ n: total, input: part[i].label, ts, got });
                }
            });
        }
        return { clocks, calls };
    };
    check(set.edges());
    const rnd = check(set.random(seed, RANDOM_CASES));
    const changed = REG_NAMES.filter((_, i) => changedBits & (1 << i));
    const allowed = new Set([d.output?.reg ?? '', ...d.changes]);
    const undeclared: string[] = changed.filter(r => !allowed.has(r));
    if (stackBad) undeclared.push(`sp (${stackBad} cases)`);
    const decl: DeclCheck = {
        changed, undeclared, unused: d.changes.filter(r => !changed.includes(r as typeof REG_NAMES[number])),
        inputDiffs, writes, ok: !undeclared.length && !inputDiffs && !writes.length,
    };
    const costs = set.costs().map(cc => {
        const cs = place([cc.c], cc.count, d.name);
        const fn = cc.cpu && (d.name + ':go') in BENCH_FUNCS ? d.name + ':go' : d.name;
        return pct(net(runCalls(E, step, Array.from({ length: cc.count }, () => cs[0]), fn).clocks, cc.count), cc.count);
    });
    const vsExact: VsExact | undefined = d.base && d.accuracy
        ? { compared: total, differ: total - equal, maxErr: total === equal ? 0 : 1, limit: d.accuracy.max, ok: total === equal } : undefined;
    return { total, equal, diffs, skipped: 0, vsExact, decl, costs, avgPct: pct(rnd.clocks, rnd.calls) };
}

/** Compares every level that has code (not the owner's own level, not an empty one). */
function compare(d: Declaration, seed: number): Result {
    const levels: Result['levels'] = {};
    for (const l of AMIGA_LEVELS) if (d.levels[l].state !== 'empty')
        levels[l] = d.bench === 'call' ? compareCall(d, l, seed) : compareLevel(d, l, seed);
    const names = d.bench === 'call' ? CALL_CASES[d.base ?? d.name].costs().map(c => c.name) : CASES[d.base ?? d.name].costs().map(c => c.name);
    return { name: d.name, seed, costNames: names, levels };
}

/** Runs the compare for the selected function and its variants (the page shows "running" first). */
export function runCompare(): void {
    const d = selected();
    if (!d || !ui.ready || ui.running || !canCompare(d)) return;
    ui.running = true; ui.error = '';
    changed();
    setTimeout(() => {
        // a function runs with its variants, a variant alone
        for (const u of [d, ...variantsOf(d)].filter(canCompare)) {
            try { ui.results[u.name] = compare(u, ui.seed); }
            catch (e) { ui.error = u.name + ': ' + (e as Error).message; delete ui.results[u.name]; break; }
        }
        ui.running = false;
        changed();
    }, 30);
}
