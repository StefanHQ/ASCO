/*
 * TS adapters: the TS level's binding to a declaration. The asm and C levels
 * read their inputs from memory (registers point at it); the TS twins take
 * plain values. An adapter reads the same memory, through the declared layout,
 * and calls the twin, so the compare checks the layout too.
 */
import { pack, unpack, unpackHead, type Layout } from './layout';
import { layoutData, type BenchData } from './bench';
import { tweenNumber, tweenColour, type EaseId, type IntKey } from './tween';
import { tweenColourTable, tweenColourBaked, tweenColourNodiv, mulTableWords, bakeColour, stepKeys, BAKE_MAX, type StepKey } from './tween_var';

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
    'tween_col.table': (layouts, track, t) => tweenColourTable(keysOf(layouts, track), t),
    'tween_col.baked': (layouts, track, t) =>
        tweenColourBaked(unpackHead(layouts.track, track).t0, unpack(layouts.track, track).map(x => x.v), t),
    'tween_col.nodiv': (layouts, track, t) => tweenColourNodiv(unpack(layouts.track, track) as unknown as StepKey[], t),
};

/**
 * The converters: what the bench writes for a function. The exact functions
 * take the keys as declared; a variant may need other data (baked: a colour per
 * frame; nodiv: a step per key) or a table (table: the multiply table, right
 * behind the ease tables).
 */
export function benchData(name: string, layouts: Record<string, Layout>): BenchData {
    switch (name) {
        case 'tween_col.table': return { ...layoutData(layouts.track), extra: mulTableWords() };
        case 'tween_col.baked': return {
            fits: keys => keys[keys.length - 1].t - keys[0].t < BAKE_MAX,
            pack: keys => { const b = bakeColour(keys)!; return pack(layouts.track, b.values.map(v => ({ v })), { t0: b.t0 }); },
        };
        case 'tween_col.nodiv': return { pack: keys => pack(layouts.track, stepKeys(keys) as unknown as Record<string, number>[]) };
        default: return layoutData(layouts.track);
    }
}
