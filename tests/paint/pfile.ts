/*
 * The paint document as a file (.paint: JSON, pixels as base64) and as the
 * browser's own copy (IndexedDB), so a reload does not lose the sketch.
 * The file is the document only: palette, layers with their pixels and keys.
 */
import * as D from './pdoc';
import type { Doc, Layer } from './pdoc';

const b64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string): Uint8Array => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

export function serialize(doc: Doc): string {
    return JSON.stringify({
        format: 'asco-paint', version: 1, width: D.DOC_W, height: D.DOC_H, colours: doc.colours, length: doc.length, nextId: doc.nextId,
        palette: doc.palette.map(c => c.toString(16).padStart(3, '0')),
        layers: doc.layers.map(l => ({ ...l, px: b64(l.px) })),
        god: doc.god,
    });
}
/** Reads a .paint file. Throws with a plain reason when it is not one, or is damaged. */
export function parse(text: string): Doc {
    let j: Record<string, unknown>;
    try { j = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error('not a paint file'); }
    if (j.format !== 'asco-paint' || !Array.isArray(j.layers) || !Array.isArray(j.palette)) throw new Error('not a paint file');
    if (j.version !== 1) throw new Error('made by a newer version (' + String(j.version) + ')');
    const colours = [2, 4, 8, 16, 32].includes(j.colours as number) ? j.colours as D.Colours : 16;
    const palette = D.newDoc().palette.map((c, i) => { const v = parseInt(String((j.palette as unknown[])[i] ?? ''), 16); return isFinite(v) ? v & 0xFFF : c; });
    const num = (v: unknown, d: number) => typeof v === 'number' && isFinite(v) ? v : d;
    const layers = (j.layers as Record<string, unknown>[]).map((r, i): Layer => {
        const w = num(r.w, 0), h = num(r.h, 0), px = unb64(String(r.px ?? ''));
        if (w < 1 || h < 1 || px.length !== w * h) throw new Error('layer ' + (i + 1) + ' is damaged');
        for (let k = 0; k < px.length; k++) if (px[k] !== D.NONE && px[k] >= colours) px[k] = D.NONE;
        return { id: num(r.id, i + 1), name: String(r.name ?? 'Layer ' + (i + 1)), visible: r.visible !== false, x: num(r.x, 0), y: num(r.y, 0), w, h, px,
            sx: num(r.sx, 100), sy: num(r.sy, 100), rot: num(r.rot, 0), skew: num(r.skew, 0), tracks: (r.tracks && typeof r.tracks === 'object' ? r.tracks : {}) as Layer['tracks'] };
    });
    if (!layers.length) throw new Error('it has no layers');
    const g = (j.god && typeof j.god === 'object' ? j.god : {}) as Partial<D.ExportSettings>, dg = D.defaultExport();
    const pick = <T>(v: unknown, ok: readonly T[], d: T): T => ok.includes(v as T) ? v as T : d;
    const god: D.ExportSettings = {
        on: g.on === true, sizeBy: pick(g.sizeBy, ['percent', 'pixels'] as const, dg.sizeBy), percent: num(g.percent, dg.percent), w: num(g.w, dg.w), h: num(g.h, dg.h),
        resample: pick(g.resample, ['nearest', 'smooth'] as const, dg.resample), planes: pick(g.planes, [1, 2, 3, 4, 5] as const, dg.planes),
        from: num(g.from, dg.from), to: num(g.to, dg.to), dither: pick(g.dither, ['none', 'ordered', 'fs'] as const, dg.dither), frame: num(g.frame, 0),
        unit: num(g.unit, 0), levels: (() => {
            const l = (g.levels && typeof g.levels === 'object' ? g.levels : {}) as Partial<D.AnimLevels>, d = D.defaultLevels();
            return { pos: pick(l.pos, ['scroll', 'off'] as const, d.pos), vis: pick(l.vis, ['switch', 'off'] as const, d.vis), sy: pick(l.sy, ['copper', 'off'] as const, d.sy), skew: pick(l.skew, ['copper', 'off'] as const, d.skew) };
        })(),
    };
    return { colours, palette, layers, length: Math.max(1, Math.min(3000, num(j.length, 250))), nextId: Math.max(num(j.nextId, 1), ...layers.map(l => l.id + 1)), god };
}

// --- the browser's own store (IndexedDB): the kept document, the remembered project folder ---
function db(): Promise<IDBDatabase> {
    return new Promise((ok, fail) => {
        const r = indexedDB.open('asco-paint', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('docs');
        r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
    });
}
export async function kvSet(key: string, value: unknown): Promise<void> {
    const d = await db();
    await new Promise<void>((ok, fail) => { const t = d.transaction('docs', 'readwrite'); if (value === undefined) t.objectStore('docs').delete(key); else t.objectStore('docs').put(value, key); t.oncomplete = () => ok(); t.onerror = () => fail(t.error); });
    d.close();
}
export async function kvGet<T>(key: string): Promise<T | undefined> {
    const d = await db();
    const v = await new Promise<T | undefined>((ok, fail) => { const r = d.transaction('docs').objectStore('docs').get(key); r.onsuccess = () => ok(r.result as T | undefined); r.onerror = () => fail(r.error); });
    d.close();
    return v;
}
/** `file`: the document's path in the project folder, if it came from one. */
export async function keep(name: string, file: string | null, dirty: boolean, doc: Doc): Promise<void> { await kvSet('current', { name, file, dirty, text: serialize(doc) }); }
export async function kept(): Promise<{ name: string; file: string | null; dirty: boolean; doc: Doc } | null> {
    const v = await kvGet<{ name: string; file?: string | null; dirty?: boolean; text: string }>('current');
    return v ? { name: v.name, file: v.file ?? null, dirty: v.dirty ?? true, doc: parse(v.text) } : null;
}
