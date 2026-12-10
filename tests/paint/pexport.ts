/*
 * The god export of a paint document: the picture god mode uses, derived from the
 * document by its export settings (pdoc.ExportSettings) and written to
 * demo/img/<name>.png as an indexed PNG whose palette has 2^planes entries.
 * Steps: the page at the export frame -> resized (nearest pixel, or smooth: the
 * average of the pixels it covers) -> its colours reduced to the slot range ->
 * each pixel takes its colour (with dither) -> indices moved into the slots.
 * Slots outside the range keep the document's colours, unused by the picture.
 */
import * as D from './pdoc';
import type { Doc, ExportSettings } from './pdoc';

export interface Exported { w: number; h: number; px: Uint8Array; palette: number[]; planes: number; colours: number; }

/** The export's size in pixels (at least 1 x 1, at most 1024 x 1024). */
export function exportSize(g: ExportSettings): { w: number; h: number } {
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

export function buildExport(doc: Doc): Exported {
    const g = doc.god, { w, h } = exportSize(g), { from, to } = slots(g), n = to - from + 1;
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
    // the colours: the picture's own when they fit the slots, else reduced to them
    const counts = new Map<number, number>();
    for (let i = 0; i < rgba.length; i += 4) { const c = Math.round(rgba[i] / 17) << 8 | Math.round(rgba[i + 1] / 17) << 4 | Math.round(rgba[i + 2] / 17); counts.set(c, (counts.get(c) ?? 0) + 1); }
    let cols = counts.size <= n ? [...counts.keys()] : D.reduce(counts, n);
    // a picture with its colours in the document's palette keeps the document's order where it can
    cols = cols.slice().sort((a, b) => { const ia = doc.palette.indexOf(a), ib = doc.palette.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
    const idx = D.toIndexed(rgba, w, h, cols, cols.length, g.dither === 'ordered' ? 'ordered' : g.dither === 'fs');
    const px = new Uint8Array(w * h);
    for (let i = 0; i < px.length; i++) px[i] = from + idx[i];
    const palette = Array.from({ length: 1 << g.planes }, (_, i) => i >= from && i <= to && i - from < cols.length ? cols[i - from] : doc.palette[i] ?? 0);
    return { w, h, px, palette, planes: g.planes, colours: cols.length };
}
