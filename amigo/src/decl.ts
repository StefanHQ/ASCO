/*
 * Declarations: one file per function (amigo/decl/<name>.json). It is the
 * function's interface for every code level (TS, C, asm): inputs and outputs
 * with their registers, what it may change, read and write, and which level
 * owns the function. The levels' code lives in their own files; the interface
 * only changes here.
 */
export type Level = 'ts' | 'c' | 'asm';
export const LEVELS: readonly Level[] = ['ts', 'c', 'asm'];
/** empty = a stub, ai = written by AI, hand = written or edited by hand. */
export type LevelState = 'empty' | 'ai' | 'hand';

import type { Layout } from './layout';

export interface Param { name: string; reg: string; type: string; layout?: string; note?: string; }
/** How a level gets the declared inputs: the registers as they are, a shim (asm glue), or an adapter (TS). */
export interface Binding { kind: 'registers' | 'shim' | 'adapter'; file?: string; note: string; }
/** Written by amigo/tools/stamp.mjs after a passing compare: the hashes of the code it was verified with. */
export interface Stamp { owner: string; self: string; date: string; }
export interface LevelInfo {
    file: string;           // from the repo root
    symbol: string;         // the function at this level
    scope: string[];        // the symbols shown as this function's scope (helpers first)
    state: LevelState;
    binding?: Binding;
    verified?: Stamp;       // the last recorded verification (not on the owner's level)
    pinned?: boolean;       // edited by hand: no tool may overwrite this level's code
    note?: string;
}
/** How close a variant is to the exact function: max 0 = identical. */
export interface Accuracy { max: number; per?: string; note?: string; }
/** Memory a variant needs. */
export interface Need { name: string; bytes?: number; per?: string; shared?: boolean; short?: string; note?: string; }
/** The same function at another speed / quality level: its own levels, and what differs from the function. */
export interface Variant {
    summary: string;
    accuracy: Accuracy;
    needs: Need[];
    layouts?: Record<string, Layout>;
    inputs?: Param[];
    changes?: string[];
    limits?: string[];
    writes?: string[];
    levels: Partial<Record<Level, LevelInfo>>;
}
export interface Declaration {
    name: string;
    summary: string;
    owner: Level;                       // the other levels are derived from this one
    path: 'fast' | 'logic';             // fast: TS -> asm; logic: TS -> C -> asm (gcc)
    bench?: 'call';                     // how the bench runs it: call mode (any registers, memory out), else the track mode
    layouts?: Record<string, Layout>;   // how input data sits in memory (inputs name theirs)
    inputs: Param[];
    output?: { reg: string; type: string; note?: string };   // none: the function only writes memory
    changes: string[];                  // registers it may change, besides the output
    reads: string[];                    // memory it may read (input names)
    writes: string[];                   // memory it may write
    limits: string[];                   // the input ranges the levels must agree on
    levels: Record<Level, LevelInfo>;
    variants?: Record<string, Variant>;
    // set on a variant's unit (see units()):
    base?: string;                      // the function it is a variant of
    variant?: string;
    accuracy?: Accuracy;
    needs?: Need[];
}

const NO_LEVEL: LevelInfo = { file: '', symbol: '', scope: [], state: 'empty', note: 'no code at this level for this variant' };

/**
 * A declaration and its variants as units: "name", then "name.variant" for each.
 * A variant's unit is the function with the variant's own levels, data and
 * limits; its owner is its TS level.
 */
export function units(d: Declaration): Declaration[] {
    const out = [d];
    for (const [v, x] of Object.entries(d.variants ?? {})) {
        out.push({
            ...d, name: `${d.name}.${v}`, base: d.name, variant: v, summary: x.summary, owner: 'ts',
            layouts: x.layouts ?? d.layouts, inputs: x.inputs ?? d.inputs, changes: x.changes ?? d.changes, writes: x.writes ?? d.writes,
            limits: x.limits ?? d.limits, accuracy: x.accuracy, needs: x.needs, variants: undefined,
            levels: { ts: x.levels.ts ?? NO_LEVEL, c: x.levels.c ?? NO_LEVEL, asm: x.levels.asm ?? NO_LEVEL },
        });
    }
    return out;
}
