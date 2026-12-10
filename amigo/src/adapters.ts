/*
 * TS adapters: the TS level's binding to a declaration. The asm and C levels
 * read their inputs from memory (registers point at it); the TS twins take
 * plain values. An adapter reads the same memory, through the declared layout,
 * and calls the twin, so the compare checks the layout too.
 */
import { unpack, type Layout } from './layout';
import { tweenNumber, tweenColour, type EaseId, type IntKey } from './tween';

export type ReadWord = (i: number) => number;
/** One function's adapter: its inputs as the asm sees them (track = words in memory, t = number). */
export type Adapter = (layouts: Record<string, Layout>, track: ReadWord, t: number) => number;

/** A track from memory through the declaration's "track" layout. */
const keysOf = (layouts: Record<string, Layout>, track: ReadWord): IntKey[] =>
    unpack(layouts.track, track).map(k => ({ t: k.t, v: k.v, ease: k.ease as EaseId }));

/** The ease tables are tween.ts's own (the same values the bench writes into memory). */
export const ADAPTERS: Record<string, Adapter> = {
    tween_num: (layouts, track, t) => tweenNumber(keysOf(layouts, track), t),
    tween_col: (layouts, track, t) => tweenColour(keysOf(layouts, track), t),
};
