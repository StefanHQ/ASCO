/*
 * Data layouts: how a function's input data sits in memory, field by field,
 * as its declaration describes it (amigo/decl/<name>.json, "layouts"). Every
 * level reads the same bytes: the bench packs with pack(), the TS adapter reads
 * the packed words back with unpack(), the asm and C read them on the Amiga.
 */
export type FieldType = 'u16' | 's16';
export interface Field { name: string; type: FieldType; note?: string; }
/** A list: optional head fields, a count word, then count items of fixed fields (all words). */
export interface Layout { head?: Field[]; count: FieldType; item: Field[]; }

const word = (v: number) => v & 0xFFFF;
const typed = (w: number, t: FieldType) => t === 's16' ? (w << 16) >> 16 : w & 0xFFFF;

/** The words of a list: head fields, count, then each item's fields in order. */
export function pack(layout: Layout, items: readonly Record<string, number>[], head: Record<string, number> = {}): number[] {
    const out = (layout.head ?? []).map(f => word(head[f.name]));
    out.push(word(items.length));
    for (const it of items) for (const f of layout.item) out.push(word(it[f.name]));
    return out;
}

/** Reads a list back from words (from memory): read(i) gives the word at index i from the list's start. */
export function unpack(layout: Layout, read: (i: number) => number): Record<string, number>[] {
    const h = layout.head?.length ?? 0;
    const n = typed(read(h), layout.count);
    const items: Record<string, number>[] = [];
    for (let k = 0, i = h + 1; k < n; k++) {
        const it: Record<string, number> = {};
        for (const f of layout.item) it[f.name] = typed(read(i++), f.type);
        items.push(it);
    }
    return items;
}

/** The head fields of a list in memory. */
export function unpackHead(layout: Layout, read: (i: number) => number): Record<string, number> {
    const out: Record<string, number> = {};
    (layout.head ?? []).forEach((f, i) => { out[f.name] = typed(read(i), f.type); });
    return out;
}

/** One line for people: "count u16, then t u16, v s16, ease u16". */
export const describe = (l: Layout) => (l.head?.length ? l.head.map(f => `${f.name} ${f.type}`).join(', ') + ', then ' : '')
    + `count ${l.count}, then per item ${l.item.map(f => `${f.name} ${f.type}`).join(', ')}`;
