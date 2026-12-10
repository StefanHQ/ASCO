/*
 * Paint mode's state and actions: the document, the tool, colours, grid, view and
 * time, with undo. Plain TS outside React; panels subscribe (changed) and the
 * status bar follows the mouse through its own channel (moved).
 * Undo keeps whole-document snapshots that share the layers' pixel arrays: an
 * action that draws replaces the layer's array with a copy first (touch).
 */
import * as D from './pdoc';
import type { Doc, Layer, Colours } from './pdoc';
import { decodePicture, encodeIndexedPng, type Picture } from './png';
import * as F from './pfile';
import * as Pr from './project';
import { buildExport, buildKeys, exportLayer } from './pexport';

export type Tool = 'move' | 'rect' | 'lasso' | 'draw' | 'line' | 'eraser' | 'fill' | 'picker' | 'grab';
/** `gap`: a little space after it in the toolbar; `dash`: its icon is drawn dashed. */
export const TOOLS: { id: Tool; name: string; key: string; hint: string; d: string; gap?: boolean; dash?: boolean }[] = [
    { id: 'move', name: 'Move', key: 'V', hint: 'drag to move the layer, or the selected pixels · drag a handle to scale (Shift keeps the shape) · Enter applies, Esc cancels',
        d: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3' },
    { id: 'rect', name: 'Select rectangle', key: 'M', hint: 'drag to select · click to deselect · tools then only change the selection · Del clears it', d: 'M4 5h16v14H4z', dash: true },
    { id: 'lasso', name: 'Select lasso', key: 'Q', hint: 'drag around an area to select it · click to deselect', d: 'M5 11c0-4 3-6 7-6s8 2 8 6-4 6-8 6c-2 0-4-.6-5-1.6M7 15c-2 1-2 3 0 3s1-3-2-1l-1 4', gap: true },
    { id: 'draw', name: 'Draw', key: 'B', hint: 'drag to draw · left: foreground colour (a grabbed brush: its own colours), right: background colour', d: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3' },
    { id: 'line', name: 'Line', key: 'L', hint: 'drag from start to end · Shift: straight or 45°', d: 'M5 19L19 5' },
    { id: 'eraser', name: 'Eraser', key: 'E', hint: 'drag to clear pixels of the layer', d: 'M4 16l9-9 6 6-6 6H8zM9 11l6 6M8 19h12' },
    { id: 'fill', name: 'Fill', key: 'G', hint: 'click an area of the layer to fill it', d: 'M6 12l6-7 7 7-6 6a2 2 0 01-3 0zM5 12h14M19 16c1 1.5 1.5 2.5 1.5 3.2a1.5 1.5 0 01-3 0c0-.7.5-1.7 1.5-3.2' },
    { id: 'picker', name: 'Colour picker', key: 'I', hint: 'click a pixel to take its colour · left: foreground, right: background', d: 'M12 8l4 4-8 8H4v-4zM14 6l4 4M15 5l2-2 4 4-2 2', gap: true },
    { id: 'grab', name: 'Grab brush', key: 'R', hint: 'drag over part of the layer to pick it up as the brush · right button: cut it out · then draw with it', d: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z' },
];
/** The selection: a page rectangle with a mask (1 = selected); `poly` keeps a lasso's outline for drawing it. */
export interface Sel { x: number; y: number; w: number; h: number; mask: Uint8Array; poly?: number[]; }
export const FPS = 50;

export const st = {
    mode: 'demo' as 'demo' | 'paint',
    /** The document's name: its file is <name>.paint. */
    name: 'sketch',
    /** Its file in the project folder (proto/<name>.paint), once it has been saved or opened there. */
    file: null as string | null,
    /** Changed since it was last saved or opened. */
    dirty: false,
    /** Show the god export over the canvas, as god mode will get it. */
    preview: false,
    doc: D.newDoc(),
    layer: 1,                                         // id of the layer being painted
    tool: 'draw' as Tool,
    fg: 1, bg: 0, size: 1,
    grid: false, gridSize: 16 as 8 | 16, snap: false,
    sel: null as Sel | null,
    /** The selected pixels, lifted off the layer: moved and transformed, then put down (Enter) or dropped (Esc). */
    float: null as { xf: D.Xf; x: number; y: number } | null,
    /** A grabbed brush: the drawing tools stamp it in place of the square. */
    brush: null as D.Xf | null,
    lock: true,                                       // scaling keeps the shape
    /** Layers whose tracks are open in the timeline. */
    open: new Set<number>([1]),
    /** The sketch drawn over the demo (DEMO mode): only a picture on top, at the demo's time. */
    overlay: { on: false, alpha: 30, file: null as string | null },             // file: the linked paint document in proto/ (null: the one open in PAINT)
    zoom: 1,
    time: { t: 0, playing: false, loop: false },
    msg: '',
    /** A picture waiting for the import dialog. */
    pending: null as { pic: Picture; name: string; colours: number } | null,
};
/** Under the mouse (page pixel), for the status bar. */
export const mouse = { x: 0, y: 0, inside: false };

let version = 0, mver = 0;
const subs = new Set<() => void>(), msubs = new Set<() => void>();
export const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const getVersion = () => version;
export const subscribeMouse = (fn: () => void) => { msubs.add(fn); return () => { msubs.delete(fn); }; };
export const getMouseVersion = () => mver;
export function changed(): void { version++; for (const fn of subs) fn(); }
export function moved(x: number, y: number, inside: boolean): void {
    if (mouse.x === x && mouse.y === y && mouse.inside === inside) return;
    mouse.x = x; mouse.y = y; mouse.inside = inside; mver++;
    for (const fn of msubs) fn();
}

export const activeLayer = (): Layer | undefined => st.doc.layers.find(l => l.id === st.layer);

// --- undo ---
interface Snap { doc: Doc; layer: number; name: string; file: string | null; }
/** Counts changes to the document (the browser's copy is written when it moved). */
let docVer = 0;
function touchDoc(): void { st.dirty = true; docVer++; }
const undoStack: Snap[] = [], redoStack: Snap[] = [];
const snap = (): Snap => ({ doc: { ...st.doc, palette: st.doc.palette.slice(), layers: st.doc.layers.map(l => ({ ...l })) }, layer: st.layer, name: st.name, file: st.file });
/** Call before any change to the document: the state as it is becomes an undo step. */
export function checkpoint(): void { if (st.float) commitFloat(); touchDoc(); undoStack.push(snap()); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; }
/** Before drawing into a layer: its pixels become a copy, so the undo step keeps the old ones. */
export function touch(l: Layer): void { l.px = l.px.slice(); }
export const canUndo = () => undoStack.length > 0, canRedo = () => redoStack.length > 0;
function restore(from: Snap[], to: Snap[]): void {
    if (st.float) { cancelFloat(); return; }                         // undo while pixels are lifted: put them back
    const s = from.pop();
    if (!s) return;
    to.push(snap());
    st.doc = D.atTime(s.doc, Math.min(st.time.t, s.doc.length - 1)); st.name = s.name; st.file = s.file; st.sel = null; touchDoc();
    st.layer = s.doc.layers.some(l => l.id === s.layer) ? s.layer : s.doc.layers[s.doc.layers.length - 1].id;
    changed();
}
export const undo = () => restore(undoStack, redoStack), redo = () => restore(redoStack, undoStack);

// --- selection, lifted pixels, brush ---
/** The selection as a test on page pixels, for the drawing routines; undefined when nothing is selected. */
export function clip(): D.Clip {
    const s = st.sel;
    return s ? (x, y) => x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h && s.mask[(y - s.y) * s.w + x - s.x] === 1 : undefined;
}
const rectSel = (x: number, y: number, w: number, h: number): Sel => ({ x, y, w, h, mask: new Uint8Array(w * h).fill(1) });
export function select(s: Sel | null): void { commitFloat(); st.sel = s; changed(); }
export function selectRect(x: number, y: number, w: number, h: number): void { select(w > 0 && h > 0 ? rectSel(x, y, w, h) : null); }
export function selectAll(): void { selectRect(0, 0, D.DOC_W, D.DOC_H); }
/** Lifts the selected pixels off the layer (one undo step with whatever follows until they are put down). */
export function lift(): boolean {
    const l = activeLayer(), s = st.sel;
    if (st.float) return true;
    if (!l || !s) return false;
    checkpoint(); touch(l);
    st.float = { xf: D.xfOf(D.grab(l, s.x, s.y, s.w, s.h, s.mask, true)), x: s.x, y: s.y };
    changed();
    return true;
}
/** Puts the lifted pixels down where they are. The selection becomes their rectangle. */
export function commitFloat(): void {
    const f = st.float, l = activeLayer();
    if (!f) return;
    if (l) D.stamp(l, f.xf.piece, f.x, f.y, 'own');
    st.float = null; st.sel = rectSel(f.x, f.y, f.xf.w, f.xf.h);
    changed();
}
/** Drops the lifted pixels: the layer is as it was before the lift. */
export function cancelFloat(): void {
    if (!st.float) return;
    st.float = null;
    const s = undoStack.pop();
    if (s) st.doc = s.doc;
    changed();
}
export function moveFloat(x: number, y: number): void { if (st.float && (st.float.x !== x || st.float.y !== y)) { st.float = { ...st.float, x, y }; changed(); } }
/** Clears the selected pixels (or throws the lifted ones away). */
export function deleteSelection(): void {
    const l = activeLayer(), s = st.sel;
    if (st.float) { st.float = null; changed(); return; }
    if (!l || !s) return;
    checkpoint(); touch(l); D.grab(l, s.x, s.y, s.w, s.h, s.mask, true);
    changed();
}
export function setBrush(p: D.Piece | null): void { st.brush = p ? D.xfOf(p) : null; changed(); }
export function setLock(on: boolean): void { st.lock = on; changed(); }
/** What the transform controls act on: the lifted pixels (a selection is lifted first), else the grabbed brush. */
export function transformTarget(): 'float' | 'brush' | null { return st.float || st.sel ? 'float' : st.brush ? 'brush' : null; }
/** One transform, on the lifted selection or on the brush: the same code for both. */
export function transform(op: (t: D.Xf) => D.Xf): void {
    if ((st.float || st.sel) && lift()) { const f = st.float!; st.float = { ...f, xf: op(f.xf) }; changed(); }
    else if (st.brush) { st.brush = op(st.brush); changed(); }
}
export function resizeTarget(w: number, h: number): void { transform(t => D.xfResize(t, w, h)); }
/** Sets the lifted pixels' rectangle (dragging a handle). */
export function setFloatRect(x: number, y: number, w: number, h: number): void {
    const f = st.float;
    if (!f || (f.x === x && f.y === y && f.xf.w === w && f.xf.h === h)) return;
    st.float = { x, y, xf: D.xfResize(f.xf, w, h) };
    changed();
}
/** Moves a layer while it is dragged (the drag makes its own undo step first). */
export function placeLayer(id: number, x: number, y: number): void {
    const l = st.doc.layers.find(q => q.id === id);
    if (!l || (l.x === x && l.y === y)) return;
    writeProp(l, 'pos', [x, y]);
    changed();
}

// --- settings ---
export function setMode(m: 'demo' | 'paint'): void { st.mode = m; changed(); }
export function setTool(t: Tool): void { if (t !== 'move') commitFloat(); st.tool = t; changed(); }
export function setColour(which: 'fg' | 'bg', c: number): void { st[which] = Math.max(0, Math.min(st.doc.colours - 1, c)); changed(); }
export function swapColours(): void { const f = st.fg; st.fg = st.bg; st.bg = f; changed(); }
export function setSize(n: number): void { st.size = Math.max(1, Math.min(16, Math.round(n) || 1)); changed(); }
export function setGrid(on: boolean, size?: 8 | 16): void { st.grid = on; if (size) st.gridSize = size; changed(); }
export function setSnap(on: boolean): void { st.snap = on; changed(); }
export function setZoomShown(z: number): void { if (st.zoom !== z) { st.zoom = z; changed(); } }

// --- palette ---
export function setPaletteColour(i: number, c: number): void {
    if (st.doc.palette[i] === (c & 0xFFF)) return;
    touchDoc(); st.doc.palette = st.doc.palette.slice(); st.doc.palette[i] = c & 0xFFF;
    changed();
}
/** Changes the number of colours. Going down, pixels of the colours that go are mapped to the nearest colour kept. */
export function setColours(n: Colours): void {
    if (n === st.doc.colours) return;
    checkpoint();
    if (n < st.doc.colours) {
        const map = st.doc.palette.map((c, i) => i < n ? i : D.nearest(st.doc.palette, n, c));
        for (const l of st.doc.layers) { touch(l); for (let i = 0; i < l.px.length; i++) { const c = l.px[i]; if (c !== D.NONE && c >= n) l.px[i] = map[c]; } }
    }
    st.doc.colours = n; st.fg = Math.min(st.fg, n - 1); st.bg = Math.min(st.bg, n - 1);
    changed();
}

// --- layers (doc.layers[0] is the bottom) ---
export function selectLayer(id: number): void { commitFloat(); st.layer = id; changed(); }
export function addLayer(): void {
    checkpoint();
    const l = D.newLayer(st.doc, 'Layer ' + st.doc.nextId), at = st.doc.layers.findIndex(x => x.id === st.layer);
    st.doc.layers = st.doc.layers.slice(); st.doc.layers.splice(at + 1, 0, l); st.layer = l.id; st.open.add(l.id);
    changed();
}
export function duplicateLayer(): void {
    const src = activeLayer();
    if (!src) return;
    checkpoint();
    const l: Layer = { ...src, id: st.doc.nextId++, name: src.name + ' copy', px: src.px.slice() }, at = st.doc.layers.indexOf(src);
    st.doc.layers = st.doc.layers.slice(); st.doc.layers.splice(at + 1, 0, l); st.layer = l.id; st.open.add(l.id);
    changed();
}
export function deleteLayer(): void {
    if (st.doc.layers.length < 2) return;
    checkpoint();
    const at = st.doc.layers.findIndex(l => l.id === st.layer);
    st.doc.layers = st.doc.layers.filter(l => l.id !== st.layer);
    st.layer = st.doc.layers[Math.max(0, at - 1)].id;
    changed();
}
/** Moves a layer to stack position `to` (0 = bottom). */
export function moveLayer(id: number, to: number): void {
    const from = st.doc.layers.findIndex(l => l.id === id);
    to = Math.max(0, Math.min(st.doc.layers.length - 1, to));
    if (from < 0 || from === to) return;
    checkpoint();
    const ls = st.doc.layers.slice(), [l] = ls.splice(from, 1); ls.splice(to, 0, l); st.doc.layers = ls;
    changed();
}
export function renameLayer(id: number, name: string): void {
    const i = st.doc.layers.findIndex(l => l.id === id);
    if (i < 0) return;
    checkpoint();
    st.doc.layers = st.doc.layers.slice(); st.doc.layers[i] = { ...st.doc.layers[i], name };
    changed();
}

// --- layer placement over time: a plain value, or keys ---
function putLayer(l: Layer): void { st.doc.layers = st.doc.layers.map(x => x.id === l.id ? l : x); }
const layerOf = (id: number) => st.doc.layers.find(l => l.id === id);
/** Writes a property's values without an undo step: into the key at the current time when the property has keys, else as its plain value. */
function writeProp(l: Layer, p: D.Prop, v: number[]): void {
    const keys = l.tracks[p];
    putLayer(D.withValues(keys?.length ? { ...l, tracks: { ...l.tracks, [p]: D.keySet(p, keys, st.time.t, v) } } : l, p, v));
}
/** Sets a property (position, scale, turn, skew, visible). With keys on it, this sets the key at the current time. */
export function setProp(id: number, p: D.Prop, v: number[]): void {
    const l = layerOf(id);
    if (!l || D.valuesOf(l, p).every((x, i) => x === v[i])) return;
    checkpoint(); writeProp(layerOf(id)!, p, v);
    changed();
}
export const keyAt = (l: Layer, p: D.Prop, t: number) => l.tracks[p]?.find(k => k.t === t);
/** The diamond: removes the key at frame t, or sets one there with the value the property has at that time. */
export function toggleKey(id: number, p: D.Prop, t = st.time.t): void {
    const l = layerOf(id);
    if (!l) return;
    checkpoint();
    const keys = l.tracks[p] ?? [];
    const next = keys.some(k => k.t === t) ? keys.filter(k => k.t !== t) : D.keySet(p, keys, t, keys.length ? D.evalKeys(p, keys, t) : D.valuesOf(l, p));
    putLayer({ ...l, tracks: { ...l.tracks, [p]: next } });
    st.doc = D.atTime(st.doc, st.time.t);
    changed();
}
/** Retimes a key (dragging it). False when another key sits there. The drag makes its own undo step first. */
export function moveKey(id: number, p: D.Prop, from: number, to: number): boolean {
    const l = layerOf(id), keys = l?.tracks[p];
    to = Math.max(0, Math.min(st.doc.length - 1, to));
    if (!l || !keys || from === to || keys.some(k => k.t === to)) return false;
    putLayer({ ...l, tracks: { ...l.tracks, [p]: keys.map(k => k.t === from ? { ...k, t: to } : k).sort((a, b) => a.t - b.t) } });
    st.doc = D.atTime(st.doc, st.time.t);
    changed();
    return true;
}
export function setKeyEase(id: number, p: D.Prop, t: number, ease: D.Ease): void {
    const l = layerOf(id), keys = l?.tracks[p];
    if (!l || !keys) return;
    checkpoint();
    putLayer({ ...l, tracks: { ...l.tracks, [p]: keys.map(k => k.t === t ? { ...k, ease } : k) } });
    st.doc = D.atTime(st.doc, st.time.t);
    changed();
}
export function toggleOpen(id: number): void { if (st.open.has(id)) st.open.delete(id); else st.open.add(id); changed(); }
export function setOverlay(patch: Partial<typeof st.overlay>): void { Object.assign(st.overlay, patch); st.overlay.alpha = Math.max(5, Math.min(100, Math.round(st.overlay.alpha) || 30)); changed(); }

// --- time (the paint document's own) ---
export function seek(t: number): void { commitFloat(); st.time.t = Math.max(0, Math.min(st.doc.length - 1, Math.round(t))); st.doc = D.atTime(st.doc, st.time.t); changed(); }
export function play(on: boolean): void { if (on) commitFloat(); st.time.playing = on; if (on && st.time.t >= st.doc.length - 1) st.time.t = 0; changed(); }
export function setLoop(on: boolean): void { st.time.loop = on; changed(); }
export function setLength(seconds: number): void { touchDoc(); st.doc.length = Math.max(1, Math.min(60 * FPS, Math.round(seconds * FPS))); st.time.t = Math.min(st.time.t, st.doc.length - 1); changed(); }
let last = 0, acc = 0;
function tick(now: number): void {
    requestAnimationFrame(tick);
    const dt = Math.min(100, now - last); last = now;
    if (!st.time.playing) { acc = 0; return; }
    acc += dt;
    const step = Math.floor(acc / (1000 / FPS));
    if (!step) return;
    acc -= step * (1000 / FPS);
    let t = st.time.t + step;
    if (t >= st.doc.length) { if (st.time.loop) t %= st.doc.length; else { t = st.doc.length - 1; st.time.playing = false; } }
    st.time.t = t; st.doc = D.atTime(st.doc, t);
    changed();
}
if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);

// --- PNG ---
/** A picture file was chosen. It comes straight in when its colours are the document's, or nothing is drawn yet and they fit; else the import dialog asks. */
export async function importFile(file: File): Promise<void> {
    try {
        const pic = await decodePicture(file), seen = new Set<number>();
        for (let i = 0; i < pic.data.length && seen.size <= 256; i += 4) if (pic.data[i + 3] >= 128) seen.add(Math.round(pic.data[i] / 17) << 8 | Math.round(pic.data[i + 1] / 17) << 4 | Math.round(pic.data[i + 2] / 17));
        const name = file.name.replace(/\.[^.]*$/, '');
        const n = st.doc.colours, inDoc = [...seen].every(c => st.doc.palette.indexOf(c) >= 0 && st.doc.palette.indexOf(c) < n);
        const blank = st.doc.layers.every(l => l.px.every(v => v === D.NONE));
        if (inDoc) finishImport({ pic, name, colours: seen.size }, 'doc', false);                      // its colours are the document's
        else if (blank && seen.size <= n) finishImport({ pic, name, colours: seen.size }, 'image', false);   // nothing drawn yet: take its palette
        else { st.pending = { pic, name, colours: seen.size }; changed(); }
    } catch (e) { st.msg = 'import: ' + (e as Error).message; changed(); }
}
export function cancelImport(): void { st.pending = null; changed(); }
/**
 * Brings the picture in as a new layer of its own size. `palette`: 'image' takes the picture's colours as the
 * document's palette (its own palette order, or reduced to the document's colour count); 'doc' keeps the document's
 * palette and maps every pixel to its nearest colour.
 */
export function finishImport(p: { pic: Picture; name: string; colours: number }, palette: 'image' | 'doc', dither: boolean): void {
    const { pic } = p, n = st.doc.colours;
    checkpoint();
    if (palette === 'image') {
        let cols: number[];
        if (pic.plte && pic.plte.length <= n) cols = pic.plte;
        else {
            const counts = new Map<number, number>();
            for (let i = 0; i < pic.data.length; i += 4) if (pic.data[i + 3] >= 128) { const c = Math.round(pic.data[i] / 17) << 8 | Math.round(pic.data[i + 1] / 17) << 4 | Math.round(pic.data[i + 2] / 17); counts.set(c, (counts.get(c) ?? 0) + 1); }
            cols = counts.size <= n ? [...counts.keys()] : D.reduce(counts, n);
        }
        // the other layers keep their look: their pixels follow their colours into the new palette
        const old = st.doc.palette, pal = old.slice(); cols.forEach((c, i) => { pal[i] = c; });
        for (const l of st.doc.layers) { touch(l); for (let i = 0; i < l.px.length; i++) if (l.px[i] !== D.NONE) l.px[i] = D.nearest(pal, n, old[l.px[i]]); }
        st.doc.palette = pal;
    }
    const l = D.newLayer(st.doc, p.name, pic.w, pic.h);
    l.px = D.toIndexed(pic.data, pic.w, pic.h, st.doc.palette, n, dither);
    st.doc.layers = [...st.doc.layers, l]; st.layer = l.id; st.pending = null;
    st.msg = `imported ${p.name}: ${pic.w} × ${pic.h}, ${p.colours > 256 ? 'over 256' : p.colours} colours`;
    changed();
}
/** Downloads the page as an indexed PNG (the document's palette, in order). */
export async function exportPng(): Promise<void> {
    const px = new Uint8Array(D.DOC_W * D.DOC_H);
    for (let y = 0; y < D.DOC_H; y++) for (let x = 0; x < D.DOC_W; x++) px[y * D.DOC_W + x] = D.pick(st.doc, x, y);
    const blob = await encodeIndexedPng(D.DOC_W, D.DOC_H, px, st.doc.palette.slice(0, st.doc.colours));
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = st.name + '.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- the document as a file: in the project folder (proto/), or as downloads without one ---
function adopt(doc: Doc, name: string, file: string | null): void {
    st.float = null; st.sel = null; st.time.t = 0; st.time.playing = false;
    st.doc = D.atTime(doc, 0); st.name = name; st.file = file; st.dirty = false; docVer++;
    st.layer = doc.layers[doc.layers.length - 1].id; st.open = new Set([st.layer]);
    st.fg = Math.min(st.fg, doc.colours - 1); st.bg = Math.min(st.bg, doc.colours - 1);
}
const stem = (fileName: string) => fileName.replace(/\.[^.]*$/, '');
/** A new, empty document (an undo step: undo brings the old one back). In a project it gets a name not taken in proto/. */
export async function newDocument(): Promise<void> {
    const name = Pr.proj.dir ? stem(await Pr.freeName('proto', 'sketch', '.paint')) : 'sketch';
    checkpoint(); adopt(D.newDoc(), name, null); st.dirty = true;
    st.msg = 'new document ' + name; changed();
}
/** Renames the document. In a project the file is renamed when it is saved next. */
export function setDocName(name: string): void {
    const n = name.trim().replace(/[^A-Za-z0-9 _.-]/g, '').replace(/\.paint$/i, '');
    if (!n || n === st.name) return;
    st.name = n; touchDoc(); changed();
}
/** Saves the document: into the project as proto/<name>.paint (renaming its old file), or as a download without a project. */
export async function saveFile(): Promise<void> {
    commitFloat();
    if (!Pr.proj.dir) {
        const a = document.createElement('a'), url = URL.createObjectURL(new Blob([F.serialize(st.doc)], { type: 'application/json' }));
        a.href = url; a.download = st.name + '.paint'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        st.dirty = false; st.msg = 'downloaded ' + st.name + '.paint'; changed();
        return;
    }
    const path = 'proto/' + st.name + '.paint', old = st.file;
    try {
        if (path !== old && await Pr.exists(path)) { st.msg = path + ' is another document: rename this one first'; changed(); return; }
        await Pr.writeFile(path, F.serialize(st.doc));
        if (old && old !== path && old.startsWith('proto/') && await Pr.exists(old)) await Pr.removeFile(old);
        st.file = path; st.dirty = false; docVer++;
        st.msg = 'saved ' + path + (old && old !== path ? ' (was ' + old + ')' : '');
        const built = await writeExport(old);
        if (built) st.msg += ' · ' + built;
    } catch (e) { st.msg = 'save: ' + (e as Error).message; }
    changed();
}
/** demo/img/<name>.keys.json: the animation of a layer export, next to its picture. */
export const keysPath = (png: string): string => png.replace(/\.png$/, '.keys.json');
/** demo/img/<name>.png for a document file proto/<name>.paint. */
export const exportPath = (docFile: string): string => 'demo/img/' + docFile.slice(docFile.lastIndexOf('/') + 1).replace(/\.paint$/, '') + '.png';
/**
 * Rebuilds the document's god export into the project, when it is on. Renamed (`old`: its file before): the picture
 * made from the old name goes (it is derived: it would only be stale). Returns what it wrote, for the status bar.
 */
async function writeExport(old: string | null): Promise<string> {
    if (!st.file) return '';
    if (old && old !== st.file) for (const f of [exportPath(old), keysPath(exportPath(old))]) if (await Pr.exists(f)) await Pr.removeFile(f);
    if (!st.doc.god.on) return '';
    const e = buildExport(st.doc), path = exportPath(st.file), keys = keysPath(path), l = exportLayer(st.doc);
    await Pr.writeFile(path, await encodeIndexedPng(e.w, e.h, e.px, e.palette));
    // a layer export carries its animation next to it; a page export has none (an old keys file would be stale)
    if (l) await Pr.writeFile(keys, JSON.stringify(buildKeys(st.doc, l), null, 1));
    else if (await Pr.exists(keys)) await Pr.removeFile(keys);
    return `${path}${l ? ' + keys' : ''} (${e.w} × ${e.h}, ${e.planes} planes)`;
}
/** Changes the god export settings (an undo step). */
export function setExport(patch: Partial<D.ExportSettings>): void {
    checkpoint();
    const g = { ...st.doc.god, ...patch };
    if (patch.planes !== undefined) { const max = (1 << g.planes) - 1; g.to = Math.min(g.to, max); g.from = Math.min(g.from, g.to); if (patch.to === undefined && st.doc.god.to === (1 << st.doc.god.planes) - 1) g.to = max; }
    st.doc = { ...st.doc, god: g };
    changed();
}
export function setPreview(on: boolean): void { st.preview = on; changed(); }
/** Opens a .paint file in place of the document (an undo step). */
export async function openFile(file: File): Promise<void> {
    try {
        const doc = F.parse(await file.text());
        checkpoint(); adopt(doc, stem(file.name), null);
        st.msg = 'opened ' + file.name;
    } catch (e) { st.msg = 'open: ' + (e as Error).message; }
    changed();
}
/** Opens a paint document from the project folder (an undo step). */
export async function openProjectFile(path: string): Promise<void> {
    try {
        const doc = F.parse(await Pr.readText(path));
        checkpoint(); adopt(doc, stem(path.slice(path.lastIndexOf('/') + 1)), path);
        st.mode = 'paint'; st.msg = 'opened ' + path;
    } catch (e) { st.msg = 'open ' + path + ': ' + (e as Error).message; }
    changed();
}
// A document from another project (or a file gone meanwhile) is not that project's: its next save makes a new file.
Pr.whenOpened(() => { if (st.file && !Pr.proj.dir) { st.file = null; changed(); } else if (st.file) Pr.exists(st.file).then(ok => { if (!ok) { st.file = null; changed(); } }); });
// The browser keeps its own copy a moment after every change, and brings it back on the next visit.
if (typeof indexedDB !== 'undefined') {
    let timer = 0, ready = false, kept = -1;
    F.kept().then(k => { if (k) { adopt(k.doc, k.name, k.file); st.dirty = k.dirty; changed(); } }).catch(() => { /* nothing kept, or it can't be read: start empty */ })
        .finally(() => { ready = true; kept = docVer; });
    subscribe(() => {
        if (!ready || st.float || docVer === kept) return;
        clearTimeout(timer);
        timer = window.setTimeout(() => { kept = docVer; F.keep(st.name, st.file, st.dirty, st.doc).catch(() => { st.msg = 'the browser could not keep a copy of the sketch'; }); }, 800);
    });
}
