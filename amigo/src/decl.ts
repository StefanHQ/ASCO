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

export interface Param { name: string; reg: string; type: string; note?: string; }
export interface LevelInfo {
    file: string;           // from the repo root
    symbol: string;         // the function at this level
    scope: string[];        // the symbols shown as this function's scope (helpers first)
    state: LevelState;
    stale?: boolean;        // its source level changed since it was made (nothing sets this yet)
    note?: string;
}
export interface Declaration {
    name: string;
    summary: string;
    owner: Level;                       // the other levels are derived from this one
    path: 'fast' | 'logic';             // fast: TS -> asm; logic: TS -> C -> asm (gcc)
    inputs: Param[];
    output: { reg: string; type: string; note?: string };
    changes: string[];                  // registers it may change, besides the output
    reads: string[];                    // memory it may read (input names)
    writes: string[];                   // memory it may write
    limits: string[];                   // the input ranges the levels must agree on
    levels: Record<Level, LevelInfo>;
}
