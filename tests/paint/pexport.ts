/*
 * The god export of a paint document: the picture god mode uses, derived from the
 * document by its export settings (pdoc.ExportSettings) and written to
 * demo/img/<name>.png as an indexed PNG whose palette has 2^planes entries.
 * Two kinds:
 *   the page     flattened at the export frame, resized: a still picture
 *   one layer    at its own size, with its animation in demo/img/<name>.keys.json:
 *                the keys of the properties the Amiga can play (position, visible,
 *                Y scale, skew), as chosen per property. The rest stays as it is
 *                at the export frame, and is listed as dropped where it moves.
 * Colours: reduced to the slot range, dithered, indices moved into the slots.
 * Slots outside the range keep the document's colours, unused by the picture.
 */
import * as D from './pdoc';
import type { Doc, ExportSettings, Layer, PKey } from './pdoc';
import { lineSource, scrollLayout, scrollFrame, SCROLL_END, SCROLL_BASE, type ScrollState, type ScrollLayout } from '../../amigo/src/scroller';

export interface Exported { w: number; h: number; px: Uint8Array; palette: number[]; planes: number; colours: number; }

/** The export's size in pixels (at least 1 x 1, at most 1024 x 1024). A layer export is the layer's own size. */
export function exportSize(g: ExportSettings, doc?: Doc): { w: number; h: number } {
    const l = g.unit && doc ? doc.layers.find(x => x.id === g.unit) : undefined;
    if (l) return { w: l.w, h: l.h };
    const w = g.sizeBy === 'percent' ? Math.round(D.DOC_W * g.percent / 100) : g.w, h = g.sizeBy === 'percent' ? Math.round(D.DOC_H * g.percent / 100) : g.h;
    return { w: Math.max(1, Math.min(1024, w)), h: Math.max(1, Math.min(1024, h)) };
}
/** Bytes of chip RAM the picture takes: planes x rows of whole 16-bit words. */
export const chipBytes = (w: number, h: number, planes: number): number => planes * Math.ceil(w / 16) * 2 * h;
/** The slot range made valid for the plane count. */
export function slots(g: ExportSettings): { from: number; to: number } {
    const max = (1 << g.planes) - 1, from = Math.max(0, Math.min(max, Math.round(g.from)));
    return { from, to: Math.max(from, Math.min(max, Math.round(g.to))) };
}
/** The layer a layer export takes (undefined: the page, or the layer is gone). */
export const exportLayer = (doc: Doc): Layer | undefined => doc.god.unit ? doc.layers.find(l => l.id === doc.god.unit) : undefined;

/**
 * 8-bit RGBA pixels to the export's palette: reduced to the slots, dithered, moved into the slot range.
 * `clear` (a layer export): pixels with alpha 0 become colour 0, the playfield's background around the picture,
 * which keeps the document's colour 0; the picture's colours then start at slot 1 at the earliest.
 */
function toSlots(doc: Doc, rgba: Uint8ClampedArray, w: number, h: number, clear = false): Exported {
    const g = doc.god, s = slots(g), from = clear ? Math.max(1, s.from) : s.from, to = Math.max(from, s.to), n = to - from + 1;
    const counts = new Map<number, number>();
    for (let i = 0; i < rgba.length; i += 4) { if (clear && rgba[i + 3] === 0) continue; const c = Math.round(rgba[i] / 17) << 8 | Math.round(rgba[i + 1] / 17) << 4 | Math.round(rgba[i + 2] / 17); counts.set(c, (counts.get(c) ?? 0) + 1); }
    let cols = counts.size <= n ? [...counts.keys()] : D.reduce(counts, n);
    // colours of the document's palette keep its order where they can
    cols = cols.slice().sort((a, b) => { const ia = doc.palette.indexOf(a), ib = doc.palette.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    const idx = D.toIndexed(rgba, w, h, cols, cols.length, g.dither === 'ordered' ? 'ordered' : g.dither === 'fs');
    const px = new Uint8Array(w * h);
    for (let i = 0; i < px.length; i++) px[i] = clear && rgba[i * 4 + 3] === 0 ? 0 : from + idx[i];
    const palette = Array.from({ length: 1 << g.planes }, (_, i) => i >= from && i <= to && i - from < cols.length ? cols[i - from] : doc.palette[i] ?? 0);
    return { w, h, px, palette, planes: g.planes, colours: cols.length };
}

export function buildExport(doc: Doc): Exported {
    const l = exportLayer(doc);
    if (l) {
        // the layer's own pixels; undrawn ones become colour 0, the playfield's background
        const pal = doc.palette.map(D.rgba), rgba = new Uint32Array(l.w * l.h);
        for (let i = 0; i < rgba.length; i++) rgba[i] = l.px[i] === D.NONE ? 0 : pal[l.px[i]];
        return toSlots(doc, new Uint8ClampedArray(rgba.buffer), l.w, l.h, true);
    }
    const g = doc.god, { w, h } = exportSize(g);
    // the page at the export frame, in 8-bit RGB
    const page = new Uint32Array(D.DOC_W * D.DOC_H);
    D.composite(D.atTime(doc, Math.max(0, Math.min(doc.length - 1, g.frame))), page);
    const src = new Uint8ClampedArray(page.buffer), rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (g.resample === 'nearest') {
            const s = (Math.min(D.DOC_H - 1, Math.floor((y + .5) * D.DOC_H / h)) * D.DOC_W + Math.min(D.DOC_W - 1, Math.floor((x + .5) * D.DOC_W / w))) * 4;
            rgba[o] = src[s]; rgba[o + 1] = src[s + 1]; rgba[o + 2] = src[s + 2];
        } else {
            // every page pixel the target pixel covers, weighted by how much of it is covered
            const x0 = x * D.DOC_W / w, x1 = (x + 1) * D.DOC_W / w, y0 = y * D.DOC_H / h, y1 = (y + 1) * D.DOC_H / h;
            let r = 0, gg = 0, b = 0, t = 0;
            for (let sy = Math.floor(y0); sy < Math.min(D.DOC_H, Math.ceil(y1)); sy++) {
                const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
                for (let sx = Math.floor(x0); sx < Math.min(D.DOC_W, Math.ceil(x1)); sx++) {
                    const k = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * wy, s = (sy * D.DOC_W + sx) * 4;
                    r += src[s] * k; gg += src[s + 1] * k; b += src[s + 2] * k; t += k;
                }
            }
            rgba[o] = r / t; rgba[o + 1] = gg / t; rgba[o + 2] = b / t;
        }
        rgba[o + 3] = 255;
    }
    return toSlots(doc, rgba, w, h);
}

// --- a layer's animation ---
/** The keys file: what the demo plays. Values: position in screen pixels, Y scale in %, skew in degrees, visible 0 / 1. */
export interface KeysFile {
    format: 'asco-keys'; version: 1; length: number; w: number; h: number;
    base: { x: number; y: number; sy: number; skew: number; vis: number };
    keys: { pos?: PKey[]; vis?: PKey[]; sy?: PKey[]; skew?: PKey[] };
    dropped: string[];
}
/** What a layer's animation becomes, property by property: converted (and how), kept still, or dropped. */
export function animPlan(doc: Doc, l: Layer): { prop: string; keyed: boolean; how: string; level: keyof D.AnimLevels | null; warn: boolean }[] {
    const lv = doc.god.levels, k = l.tracks;
    const sxMoves = !!k.scale?.some(q => q.v[0] !== 100) || l.sx !== 100, rotMoves = !!k.rot?.some(q => q.v[0] !== 0) || l.rot !== 0;
    return [
        { prop: 'Pos XY', keyed: !!k.pos?.length, level: 'pos', warn: false, how: lv.pos === 'scroll' ? 'hardware scroll' : 'still' },
        { prop: 'Visible', keyed: !!k.vis?.length, level: 'vis', warn: false, how: lv.vis === 'switch' ? 'planes on / off' : 'still' },
        { prop: 'Scale Y', keyed: !!k.scale?.length, level: 'sy', warn: false, how: lv.sy === 'copper' ? 'copper: rows per line' : 'still' },
        { prop: 'Skew', keyed: !!k.skew?.length, level: 'skew', warn: false, how: lv.skew === 'copper' ? 'copper: scroll per line' : 'still' },
        { prop: 'Scale X', keyed: !!k.scale?.length, level: null, warn: sxMoves, how: sxMoves ? 'dropped: no hardware for it' : 'none' },
        { prop: 'Rotation', keyed: !!k.rot?.length, level: null, warn: rotMoves, how: rotMoves ? 'dropped: no hardware for it' : 'none' },
    ];
}
export function buildKeys(doc: Doc, l: Layer): KeysFile {
    const g = doc.god, lv = g.levels, at = D.atTime(doc, Math.max(0, Math.min(doc.length - 1, g.frame))).layers.find(x => x.id === l.id) ?? l;
    const k = l.tracks, keys: KeysFile['keys'] = {};
    if (lv.pos === 'scroll' && k.pos?.length) keys.pos = k.pos;
    if (lv.vis === 'switch' && k.vis?.length) keys.vis = k.vis;
    if (lv.sy === 'copper' && k.scale?.length) keys.sy = k.scale.map(q => ({ t: q.t, v: [q.v[1]], ease: q.ease }));
    if (lv.skew === 'copper' && k.skew?.length) keys.skew = k.skew;
    return {
        format: 'asco-keys', version: 1, length: doc.length, w: l.w, h: l.h,
        base: { x: at.x, y: at.y, sy: at.sy, skew: at.skew, vis: at.visible ? 1 : 0 },
        keys, dropped: animPlan(doc, l).filter(p => p.warn).map(p => p.prop),
    };
}

/** The layer's state at frame t, as the demo plays the keys file (keys hold their last value past the end). */
export function animState(k: KeysFile, t: number): ScrollState {
    const at = (p: 'pos' | 'vis' | 'skew', keys: PKey[] | undefined) => keys?.length ? D.evalKeys(p, keys, t) : null;
    const pos = at('pos', k.keys.pos), vis = at('vis', k.keys.vis), sy = at('skew', k.keys.sy), skew = at('skew', k.keys.skew);
    return { x: pos ? pos[0] : k.base.x, y: pos ? pos[1] : k.base.y, sy: sy ? sy[0] : k.base.sy, skew: skew ? skew[0] : k.base.skew, vis: (vis ? vis[0] : k.base.vis) !== 0 };
}
/** The 320 x 256 screen the Amiga shows for a layer export in state s: colour indices, 0 where the picture is not. */
export function amigaView(e: Exported, s: ScrollState): Uint8Array {
    const out = new Uint8Array(D.DOC_W * D.DOC_H);
    for (let L = 0; L < D.DOC_H; L++) {
        const src = lineSource(s, e.w, e.h, L);
        if (src.row < 0) continue;
        for (let x = 0; x < D.DOC_W; x++) { const c = src.col + x; if (c >= 0 && c < e.w) out[L * D.DOC_W + x] = e.px[src.row * e.w + c]; }
    }
    return out;
}

/** Copper instructions of one frame's playfield writes (a wait per line that has writes, the moves, the wait past line 255). */
export function copperCount(f: ReturnType<typeof scrollFrame>): number {
    return f.top.length + f.lines.reduce((n, l) => n + 1 + l.moves.length, 0) + (f.lines.some(l => l.y + 0x2C > 255) ? 1 : 0);
}
/**
 * The buffer a layer export needs over its whole animation (every line's fetch inside it), and the copper cost:
 * the busiest frame and the average. fits: the buffer fits the chip RAM the playfield may use.
 */
export interface AnimCost { lay: ScrollLayout; fits: boolean; copperMax: number; copperAvg: number; cpuMax: number; }
export function animCost(e: Exported, k: KeysFile): AnimCost {
    let colMin = 0, colMax = 0;
    for (let t = 0; t < k.length; t++) {
        const s = animState(k, t);
        for (let L = 0; L < D.DOC_H; L++) { const src = lineSource(s, e.w, e.h, L); if (src.row >= 0) { colMin = Math.min(colMin, src.col); colMax = Math.max(colMax, src.col); } }
    }
    const lay = scrollLayout(e.w, e.h, e.planes, colMin, colMax), fits = lay.bytes <= SCROLL_END - SCROLL_BASE;
    let max = 0, sum = 0;
    for (let t = 0; t < k.length; t++) { const n = copperCount(scrollFrame(lay, SCROLL_BASE, animState(k, t))); max = Math.max(max, n); sum += n; }
    // about 0.35 % of the CPU's frame per 100 copper instructions (measured on an A500, amiga-coder)
    return { lay, fits, copperMax: max, copperAvg: sum / Math.max(1, k.length), cpuMax: max * 0.0035 };
}
