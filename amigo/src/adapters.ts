/*
 * TS adapters: the TS level's binding to a declaration. The asm and C levels
 * read their inputs from memory (registers point at it); the TS twins take
 * plain values. An adapter reads the same memory, through the declared layout,
 * and calls the twin, so the compare checks the layout too.
 */
import { unpack, type Layout } from './layout';
import { tweenNumber, type EaseId, type IntKey } from './tween';

export type ReadWord = (i: number) => number;
/** One function's adapter: its inputs as the asm sees them (track = words in memory, t = number). */
export type Adapter = (layouts: Record<string, Layout>, track: ReadWord, t: number) => number;

export const ADAPTERS: Record<string, Adapter> = {
    /** tween_num: track from memory through the "track" layout; the ease tables are tween.ts's own (the same values the bench writes). */
    tween_num: (layouts, track, t) => {
        const keys: IntKey[] = unpack(layouts.track, track).map(k => ({ t: k.t, v: k.v, ease: k.ease as EaseId }));
        return tweenNumber(keys, t);
    },
};
