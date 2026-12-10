/*
 * The paint document: indexed-colour layers over a fixed 320 x 256 page, with a
 * palette of 12-bit Amiga colours. Pure data and pixel routines, no UI.
 * A layer has its own bounds (x, y, w, h: it may be bigger than the page) and one
 * byte per pixel: a palette index, or NONE (transparent). Colour 0 is the page's
 * background, as on the Amiga.
 */
export const DOC_W = 320, DOC_H = 256, NONE = 255;
export type Colours = 2 | 4 | 8 | 16 | 32;

export interface Layer { id: number; name: string; visible: boolean; x: number; y: number; w: number; h: number; px: Uint8Array; }
export interface Doc { colours: Colours; palette: number[]; layers: Layer[]; length: number; nextId: number; }

/** A 32-colour start palette ($RGB): a dark-to-light ramp family that reads well on an Amiga. */
const START = [0x000, 0xFFF, 0x113, 0x225, 0x436, 0x748, 0xA47, 0xD55, 0xF84, 0xFB4, 0xFE8, 0x254, 0x385, 0x6B6, 0x889, 0xCCD,
    0x400, 0x800, 0xC00, 0xF44, 0x040, 0x080, 0x0C0, 0x4F4, 0x004, 0x008, 0x00C, 0x44F, 0x444, 0x666, 0x999, 0xBBB];

export function newLayer(doc: Doc, name: string, w = DOC_W, h = DOC_H, x = 0, y = 0): Layer {
    const l: Layer = { id: doc.nextId++, name, visible: true, x, y, w, h, px: new Uint8Array(w * h).fill(NONE) };
    return l;
}
export function newDoc(): Doc {
    const doc: Doc = { colours: 16, palette: START.slice(), layers: [], length: 250, nextId: 1 };
    doc.layers.push(newLayer(doc, 'Layer 1'));
    return doc;
}

/** $RGB to a canvas pixel (0xAABBGGRR, little-endian RGBA). */
export const rgba = (c: number): number => 0xFF000000 | ((c & 15) * 17) << 16 | (((c >> 4) & 15) * 17) << 8 | ((c >> 8) & 15) * 17;
export const css = (c: number): string => '#' + [c >> 8, (c >> 4) & 15, c & 15].map(v => (v * 17).toString(16).padStart(2, '0')).join('');
export const hex3 = (c: number): string => '$' + c.toString(16).toUpperCase().padStart(3, '0');

/** Draws the page: colour 0, then the visible layers from the bottom up. `out` holds DOC_W x DOC_H pixels. */
export function composite(doc: Doc, out: Uint32Array): void {
    const pal = doc.palette.map(rgba);
    out.fill(pal[0]);
    for (const l of doc.layers) {
        if (!l.visible) continue;
        const x0 = Math.max(0, l.x), y0 = Math.max(0, l.y), x1 = Math.min(DOC_W, l.x + l.w), y1 = Math.min(DOC_H, l.y + l.h);
        for (let y = y0; y < y1; y++) {
            let s = (y - l.y) * l.w + (x0 - l.x), d = y * DOC_W + x0;
            for (let x = x0; x < x1; x++, s++, d++) { const c = l.px[s]; if (c !== NONE) out[d] = pal[c]; }
        }
    }
}

/** May this page pixel be changed? (The selection, when there is one.) */
export type Clip = ((x: number, y: number) => boolean) | undefined;
/** Sets one pixel of a layer, given in page coordinates. Outside the layer or the clip: nothing. */
export function plot(l: Layer, x: number, y: number, c: number, clip?: Clip): void {
    const lx = x - l.x, ly = y - l.y;
    if (lx >= 0 && ly >= 0 && lx < l.w && ly < l.h && (!clip || clip(x, y))) l.px[ly * l.w + lx] = c;
}
/** A square brush of `size` pixels, centred on x, y. */
export function dab(l: Layer, x: number, y: number, c: number, size: number, clip?: Clip): void {
    const o = (size - 1) >> 1;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) plot(l, x - o + i, y - o + j, c, clip);
}

// --- pieces: a block of pixels cut or copied from a layer (a grabbed brush, a lifted selection) ---
export interface Piece { w: number; h: number; px: Uint8Array; }
/**
 * A piece with its transform, shared by the brush and the lifted selection: `base` holds the pixels after
 * turns and flips, at their original size; `piece` is base scaled to w x h (nearest pixel), which is what shows.
 */
export interface Xf { base: Piece; w: number; h: number; piece: Piece; }
export const xfOf = (p: Piece): Xf => ({ base: p, w: p.w, h: p.h, piece: p });
function resample(p: Piece, w: number, h: number): Piece {
    if (w === p.w && h === p.h) return p;
    const px = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) { const sy = Math.min(p.h - 1, Math.floor((y + .5) * p.h / h)); for (let x = 0; x < w; x++) px[y * w + x] = p.px[sy * p.w + Math.min(p.w - 1, Math.floor((x + .5) * p.w / w))]; }
    return { w, h, px };
}
export function xfResize(t: Xf, w: number, h: number): Xf {
    w = Math.max(1, Math.min(1024, Math.round(w))); h = Math.max(1, Math.min(1024, Math.round(h)));
    return { base: t.base, w, h, piece: resample(t.base, w, h) };
}
export function xfFlip(t: Xf, axis: 'x' | 'y'): Xf {
    const b = t.base, px = new Uint8Array(b.px.length);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) px[y * b.w + x] = b.px[axis === 'x' ? y * b.w + (b.w - 1 - x) : (b.h - 1 - y) * b.w + x];
    return xfResize({ ...t, base: { w: b.w, h: b.h, px } }, t.w, t.h);
}
/** A quarter turn clockwise. */
export function xfTurn(t: Xf): Xf {
    const b = t.base, px = new Uint8Array(b.px.length);
    for (let y = 0; y < b.w; y++) for (let x = 0; x < b.h; x++) px[y * b.h + x] = b.px[(b.h - 1 - x) * b.w + y];
    return xfResize({ ...t, base: { w: b.h, h: b.w, px } }, t.h, t.w);
}
/** Copies a page rectangle out of a layer. `mask` (page-rect sized, 1 = take) limits it; `cut` clears what was taken. */
export function grab(l: Layer, x: number, y: number, w: number, h: number, mask?: Uint8Array, cut = false): Piece {
    const px = new Uint8Array(w * h).fill(NONE);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        if (mask && !mask[j * w + i]) continue;
        const lx = x + i - l.x, ly = y + j - l.y;
        if (lx < 0 || ly < 0 || lx >= l.w || ly >= l.h) continue;
        px[j * w + i] = l.px[ly * l.w + lx];
        if (cut) l.px[ly * l.w + lx] = NONE;
    }
    return { w, h, px };
}
/** Puts a piece on a layer with its top left at page x, y. `as`: the piece's own colours, or one colour (NONE erases) for every set pixel. */
export function stamp(l: Layer, p: Piece, x: number, y: number, as: 'own' | number, clip?: Clip): void {
    for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) { const c = p.px[j * p.w + i]; if (c !== NONE) plot(l, x + i, y + j, as === 'own' ? c : as, clip); }
}
/** The inside of a closed polygon (page points x0, y0, x1, y1, ...) as a mask with its bounds; even-odd rule. */
export function polygonMask(pts: number[]): { x: number; y: number; w: number; h: number; mask: Uint8Array } | null {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(DOC_W - 1, x1); y1 = Math.min(DOC_H - 1, y1);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (pts.length < 6 || w < 1 || h < 1) return null;
    const mask = new Uint8Array(w * h), n = pts.length / 2;
    for (let y = 0; y < h; y++) {
        const yc = y0 + y + .5, xs: number[] = [];
        for (let i = 0, j = n - 1; i < n; j = i++) {
            const ay = pts[i * 2 + 1], by = pts[j * 2 + 1];
            if ((ay > yc) !== (by > yc)) xs.push(pts[i * 2] + (yc - ay) / (by - ay) * (pts[j * 2] - pts[i * 2]));
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(x0, Math.round(xs[k])); x < Math.min(x1 + 1, Math.round(xs[k + 1])); x++) mask[y * w + x - x0] = 1;
    }
    return mask.some(v => v) ? { x: x0, y: y0, w, h, mask } : null;
}
/** Every pixel on the line from x0,y0 to x1,y1 (Bresenham). */
export function line(x0: number, y0: number, x1: number, y1: number, each: (x: number, y: number) => void): void {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    for (let e = dx + dy; ;) {
        each(x0, y0);
        if (x0 === x1 && y0 === y1) return;
        const e2 = 2 * e;
        if (e2 >= dy) { e += dy; x0 += sx; }
        if (e2 <= dx) { e += dx; y0 += sy; }
    }
}
/** Flood fill inside one layer, from page position x, y: the connected area of the colour found there. */
export function flood(l: Layer, x: number, y: number, c: number, clip?: Clip): void {
    const sx = x - l.x, sy = y - l.y;
    if (sx < 0 || sy < 0 || sx >= l.w || sy >= l.h || (clip && !clip(x, y))) return;
    const from = l.px[sy * l.w + sx];
    if (from === c) return;
    const ok = (i: number, j: number) => l.px[j * l.w + i] === from && (!clip || clip(i + l.x, j + l.y));
    const stack = [sx, sy];
    while (stack.length) {
        const py = stack.pop()!, px = stack.pop()!;
        let a = px, b = px;
        if (!ok(px, py)) continue;
        while (a > 0 && ok(a - 1, py)) a--;
        while (b < l.w - 1 && ok(b + 1, py)) b++;
        for (let i = a; i <= b; i++) {
            l.px[py * l.w + i] = c;
            if (py > 0 && ok(i, py - 1)) stack.push(i, py - 1);
            if (py < l.h - 1 && ok(i, py + 1)) stack.push(i, py + 1);
        }
    }
}
/** The colour index shown at a page position (top visible layer first); 0 where nothing is drawn. */
export function pick(doc: Doc, x: number, y: number): number {
    for (let i = doc.layers.length - 1; i >= 0; i--) {
        const l = doc.layers[i], lx = x - l.x, ly = y - l.y;
        if (!l.visible || lx < 0 || ly < 0 || lx >= l.w || ly >= l.h) continue;
        const c = l.px[ly * l.w + lx];
        if (c !== NONE) return c;
    }
    return 0;
}

// --- colours ---
const dist = (a: number, b: number): number => {
    const r = (a >> 8) - (b >> 8), g = ((a >> 4) & 15) - ((b >> 4) & 15), bl = (a & 15) - (b & 15);
    return 2 * r * r + 4 * g * g + 3 * bl * bl;                   // rough eye weights
};
/** Index of the palette colour (among the first n) nearest to a $RGB colour. */
export function nearest(palette: number[], n: number, c: number): number {
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = dist(palette[i], c); if (d < bd) { bd = d; best = i; } }
    return best;
}
/** Median cut: at most n colours for a set of $RGB pixels (count per colour). */
export function reduce(counts: Map<number, number>, n: number): number[] {
    type Box = { cols: number[]; };
    const boxes: Box[] = [{ cols: [...counts.keys()] }];
    const ch = (c: number, k: number) => (c >> (8 - 4 * k)) & 15;
    while (boxes.length < n) {
        let bi = -1, bk = 0, br = 0;                               // the box with the widest channel
        boxes.forEach((b, i) => { for (let k = 0; k < 3; k++) { let lo = 15, hi = 0; for (const c of b.cols) { const v = ch(c, k); if (v < lo) lo = v; if (v > hi) hi = v; }
            if (b.cols.length > 1 && hi - lo > br) { br = hi - lo; bi = i; bk = k; } } });
        if (bi < 0) break;
        const b = boxes[bi]; b.cols.sort((p, q) => ch(p, bk) - ch(q, bk));
        let total = 0; for (const c of b.cols) total += counts.get(c)!;
        let acc = 0, cut = 1;
        for (let i = 0; i < b.cols.length - 1; i++) { acc += counts.get(b.cols[i])!; if (acc >= total / 2) { cut = i + 1; break; } cut = i + 1; }
        boxes.push({ cols: b.cols.splice(cut) });
    }
    return boxes.map(b => {
        let r = 0, g = 0, bl = 0, t = 0;
        for (const c of b.cols) { const w = counts.get(c)!; r += (c >> 8) * w; g += ((c >> 4) & 15) * w; bl += (c & 15) * w; t += w; }
        return Math.round(r / t) << 8 | Math.round(g / t) << 4 | Math.round(bl / t);
    });
}
/**
 * True-colour pixels (RGBA bytes) to palette indices. Transparent pixels (alpha under 128) become NONE.
 * `dither`: Floyd-Steinberg error diffusion, in 8-bit colour.
 */
export function toIndexed(data: Uint8ClampedArray, w: number, h: number, palette: number[], n: number, dither: boolean): Uint8Array {
    const out = new Uint8Array(w * h), err = dither ? new Float32Array((w + 2) * 2 * 3) : null;
    const cache = new Map<number, number>();
    for (let y = 0; y < h; y++) {
        if (err) { err.copyWithin(0, (w + 2) * 3); err.fill(0, (w + 2) * 3); }
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            if (data[i + 3] < 128) { out[y * w + x] = NONE; continue; }
            let r = data[i], g = data[i + 1], b = data[i + 2];
            if (err) { const e = (x + 1) * 3; r = Math.max(0, Math.min(255, r + err[e])); g = Math.max(0, Math.min(255, g + err[e + 1])); b = Math.max(0, Math.min(255, b + err[e + 2])); }
            const c12 = Math.round(r / 17) << 8 | Math.round(g / 17) << 4 | Math.round(b / 17);
            let k = cache.get(c12);
            if (k === undefined) { k = nearest(palette, n, c12); cache.set(c12, k); }
            out[y * w + x] = k;
            if (err) {
                const p = palette[k], er = r - (p >> 8) * 17, eg = g - ((p >> 4) & 15) * 17, eb = b - (p & 15) * 17, W = (w + 2) * 3, e = (x + 1) * 3;
                const put = (o: number, f: number) => { err[o] += er * f; err[o + 1] += eg * f; err[o + 2] += eb * f; };
                put(e + 3, 7 / 16); put(W + e - 3, 3 / 16); put(W + e, 5 / 16); put(W + e + 3, 1 / 16);
            }
        }
    }
    return out;
}
