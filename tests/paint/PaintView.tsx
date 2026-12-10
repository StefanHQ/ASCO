/*
 * The paint canvas: the page (320 x 256) drawn with whole-number zoom, with the
 * grid, the line preview and the brush outline on top. Mouse: left paints with
 * the foreground colour, right with the background colour (as in DPaint); the
 * wheel zooms, middle-drag or Space-drag pans.
 * Tool keys (as in Aseprite): V move, M select, Q lasso, B draw, L line, E eraser,
 * G fill, I picker, R grab brush; X swaps the colours, [ and ] change the brush size,
 * Ctrl+Z / Ctrl+Shift+Z undo and redo, Ctrl+A / Ctrl+D select all / none, Del clears
 * the selection, Enter / Esc put down / drop lifted pixels.
 * A selection limits what the drawing tools change. The move tool lifts the selected
 * pixels: they float over the page with a box and handles until they are put down.
 */
import { useEffect, useRef } from 'react';
import * as P from './pstore';
import * as D from './pdoc';
import { buildExport, buildKeys, exportLayer, animState, amigaView, type Exported } from './pexport';

/** A piece as a small canvas in the palette's colours, kept until the piece or the palette changes. */
const pieceCache = new WeakMap<D.Piece, { pal: number[]; cv: HTMLCanvasElement }>();
function pieceCanvas(p: D.Piece, pal: number[]): HTMLCanvasElement {
    const hit = pieceCache.get(p);
    if (hit && hit.pal === pal) return hit.cv;
    const cv = document.createElement('canvas'); cv.width = p.w; cv.height = p.h;
    const ctx = cv.getContext('2d')!, img = ctx.createImageData(p.w, p.h), out = new Uint32Array(img.data.buffer), rgb = pal.map(D.rgba);
    for (let i = 0; i < p.px.length; i++) out[i] = p.px[i] === D.NONE ? 0 : rgb[p.px[i]];
    ctx.putImageData(img, 0, 0);
    pieceCache.set(p, { pal, cv });
    return cv;
}

/** The god export as a canvas, made again only when the document changed. */
let expKey = '', expPic: Exported | null = null, expCv: HTMLCanvasElement | null = null;
/** A layer export shows the whole screen as the Amiga plays it at the frame shown: its converted keys, the rest still. */
function exportCanvas(): HTMLCanvasElement {
    const ver = P.getVersion(), l = exportLayer(P.st.doc), key = ver + ':' + (l ? P.st.time.t : '');
    if (expCv && expKey === key) return expCv;
    if (!expPic || !expKey.startsWith(ver + ':')) expPic = buildExport(P.st.doc);
    const e = expPic, px = l ? amigaView(e, animState(buildKeys(P.st.doc, l), P.st.time.t)) : e.px;
    const w = l ? D.DOC_W : e.w, h = l ? D.DOC_H : e.h, cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d')!, img = ctx.createImageData(w, h), out = new Uint32Array(img.data.buffer), rgb = e.palette.map(D.rgba);
    for (let i = 0; i < px.length; i++) out[i] = rgb[px[i]];
    ctx.putImageData(img, 0, 0);
    expKey = key; expCv = cv;
    return cv;
}

export function PaintView() {
    const host = useRef<HTMLDivElement>(null), pic = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const el = host.current!, cv = pic.current!, ov = over.current!;
        const ctx = cv.getContext('2d')!, img = ctx.createImageData(D.DOC_W, D.DOC_H), buf = new Uint32Array(img.data.buffer);
        const v = { zoom: 1, ox: 0, oy: 0, fitted: true };
        const fit = () => Math.max(1, Math.floor(Math.min((el.clientWidth - 16) / D.DOC_W, (el.clientHeight - 16) / D.DOC_H)));
        let dirty = true;
        const place = () => {
            // a page smaller than the view sits in the middle; a bigger one can be panned, but not out of sight
            const w = D.DOC_W * v.zoom, h = D.DOC_H * v.zoom, W = el.clientWidth, H = el.clientHeight;
            v.ox = w <= W ? (W - w) / 2 : Math.max(W - w - 40, Math.min(40, v.ox));
            v.oy = h <= H ? (H - h) / 2 : Math.max(H - h - 40, Math.min(40, v.oy));
            cv.style.transform = `translate(${Math.round(v.ox)}px, ${Math.round(v.oy)}px)`;
            cv.style.width = w + 'px'; cv.style.height = h + 'px';
            P.setZoomShown(v.zoom);
            dirty = true;
        };
        const zoomAt = (z: number, px: number, py: number) => {
            z = Math.max(1, Math.min(32, z));
            const ax = (px - v.ox) / v.zoom, ay = (py - v.oy) / v.zoom;       // the page pixel under the mouse stays put
            v.fitted = z === fit(); v.zoom = z; v.ox = px - ax * z; v.oy = py - ay * z;
            place();
        };
        v.zoom = fit(); place();
        const ro = new ResizeObserver(() => { if (v.fitted) v.zoom = fit(); place(); });
        ro.observe(el);

        // --- mouse ---
        let space = false;
        let pan: { x: number; y: number; ox: number; oy: number } | null = null;
        let stroke: { c: number | 'own'; x: number; y: number } | null = null;   // draw, eraser: the last point
        let rubber: { c: number | 'own'; x0: number; y0: number; x1: number; y1: number } | null = null;   // line
        let box: { x0: number; y0: number; x1: number; y1: number; cut: boolean } | null = null;            // select rectangle, grab brush
        let lasso: number[] | null = null;
        let moving: { kind: 'layer' | 'float'; id: number; dx: number; dy: number; started: boolean } | null = null;
        let sizing: { h: number; ax: number; ay: number; w: number; hgt: number } | null = null;           // a handle of the lifted pixels
        let picking = '' as '' | 'fg' | 'bg';
        /** The mouse as a page position: exact (fx, fy) and as the pixel the tools use (x, y; snapped to the grid when snap is on). */
        const at = (e: PointerEvent | WheelEvent) => {
            const r = el.getBoundingClientRect(), fx = (e.clientX - r.left - v.ox) / v.zoom, fy = (e.clientY - r.top - v.oy) / v.zoom;
            const g = P.st.gridSize;
            return P.st.snap ? { fx, fy, x: Math.round(fx / g) * g, y: Math.round(fy / g) * g } : { fx, fy, x: Math.floor(fx), y: Math.floor(fy) };
        };
        const layer = () => { const l = P.activeLayer(); if (l && !l.visible) { P.st.msg = 'the layer is hidden'; P.changed(); return undefined; } return l; };
        /** One touch of the brush on the layer: the grabbed brush (centred), else the square. */
        const touchDown = (l: D.Layer, x: number, y: number, c: number | 'own') => {
            const b = P.st.brush?.piece;
            if (b) D.stamp(l, b, x - (b.w >> 1), y - (b.h >> 1), c, P.clip());
            else D.dab(l, x, y, c as number, P.st.size, P.clip());
        };
        /** The 8 handles of the lifted pixels' box, as page positions (corner or edge middle), in a fixed order. */
        const handles = () => {
            const f = P.st.float;
            if (!f) return [];
            const { x, y } = f, w = f.xf.w, h = f.xf.h;
            return [[x, y], [x + w / 2, y], [x + w, y], [x + w, y + h / 2], [x + w, y + h], [x + w / 2, y + h], [x, y + h], [x, y + h / 2]];
        };
        const onDown = (e: PointerEvent) => {
            if (e.button === 1 || (e.button === 0 && space)) { pan = { x: e.clientX, y: e.clientY, ox: v.ox, oy: v.oy }; el.setPointerCapture(e.pointerId); el.classList.add('panning'); e.preventDefault(); return; }
            if (e.button !== 0 && e.button !== 2) return;
            const { x, y, fx, fy } = at(e), right = e.button === 2, tool = P.st.tool;
            el.setPointerCapture(e.pointerId);
            if (tool === 'picker') { picking = right ? 'bg' : 'fg'; P.setColour(picking, D.pick(P.st.doc, x, y)); return; }
            if (tool === 'rect' || tool === 'grab') { box = { x0: x, y0: y, x1: x, y1: y, cut: right }; dirty = true; return; }
            if (tool === 'lasso') { lasso = [x, y]; dirty = true; return; }
            const l = layer();
            if (!l) return;
            // painting and lifting work on the layer's own pixels: they need it 1:1 on the page
            const bent = !D.plain(l);
            if (bent && (tool !== 'move' || P.st.float || P.st.sel)) { P.st.msg = 'the layer is scaled, turned or skewed at this time: paint where it is plain'; P.changed(); return; }
            if (tool === 'move') {
                const f = P.st.float, hs = handles(), hi = hs.findIndex(([hx, hy]) => Math.abs(hx - fx) * v.zoom <= 6 && Math.abs(hy - fy) * v.zoom <= 6);
                if (f && hi >= 0) { const o = hs[(hi + 4) % 8]; sizing = { h: hi, ax: o[0], ay: o[1], w: f.xf.w, hgt: f.xf.h }; return; }
                const inside = (r: { x: number; y: number; w: number; h: number }) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
                if (f && !inside({ x: f.x, y: f.y, w: f.xf.w, h: f.xf.h })) { P.commitFloat(); return; }          // a click outside puts them down
                if (f || (P.st.sel && inside(P.st.sel))) {
                    if (!P.lift()) return;
                    const g = P.st.float!; moving = { kind: 'float', id: 0, dx: x - g.x, dy: y - g.y, started: true };
                } else moving = { kind: 'layer', id: l.id, dx: x - l.x, dy: y - l.y, started: false };
                return;
            }
            const c = tool === 'eraser' ? D.NONE : right ? P.st.bg : P.st.brush ? 'own' : P.st.fg;
            if (tool === 'line') { rubber = { c, x0: x, y0: y, x1: x, y1: y }; dirty = true; return; }
            P.checkpoint(); P.touch(l);
            if (tool === 'fill') D.flood(l, x, y, c as number, P.clip());
            else { touchDown(l, x, y, c); stroke = { c, x, y }; }
            P.changed();
        };
        const onMove = (e: PointerEvent) => {
            if (pan) { v.ox = pan.ox + e.clientX - pan.x; v.oy = pan.oy + e.clientY - pan.y; v.fitted = false; place(); return; }
            const { x, y, fx, fy } = at(e);
            P.moved(x, y, x >= 0 && y >= 0 && x < D.DOC_W && y < D.DOC_H);
            dirty = true;
            if (picking) { P.setColour(picking, D.pick(P.st.doc, x, y)); return; }
            if (box) { box.x1 = x; box.y1 = y; return; }
            if (lasso) { if (lasso[lasso.length - 2] !== x || lasso[lasso.length - 1] !== y) lasso.push(x, y); return; }
            if (sizing && P.st.float) {
                // the handle's opposite side stays; corners keep the shape when locked or with Shift
                const s = sizing, corner = s.h % 2 === 0, horiz = s.h === 3 || s.h === 7;
                let w = corner || horiz ? Math.max(1, Math.round(Math.abs(fx - s.ax))) : s.w, h = corner || !horiz ? Math.max(1, Math.round(Math.abs(fy - s.ay))) : s.hgt;
                if (corner && (P.st.lock || e.shiftKey)) { const k = Math.max(w / s.w, h / s.hgt); w = Math.max(1, Math.round(s.w * k)); h = Math.max(1, Math.round(s.hgt * k)); }
                const left = corner || horiz ? (fx < s.ax ? s.ax - w : s.ax) : P.st.float.x, top = corner || !horiz ? (fy < s.ay ? s.ay - h : s.ay) : P.st.float.y;
                P.setFloatRect(Math.round(left), Math.round(top), w, h);
                return;
            }
            if (moving) {
                if (moving.kind === 'float') P.moveFloat(x - moving.dx, y - moving.dy);
                else { if (!moving.started) { P.checkpoint(); moving.started = true; } P.placeLayer(moving.id, x - moving.dx, y - moving.dy); }
                return;
            }
            if (rubber) {
                rubber.x1 = x; rubber.y1 = y;
                if (e.shiftKey) {                                               // straight or 45 degrees
                    const dx = x - rubber.x0, dy = y - rubber.y0, ax = Math.abs(dx), ay = Math.abs(dy);
                    if (ax > 2 * ay) rubber.y1 = rubber.y0; else if (ay > 2 * ax) rubber.x1 = rubber.x0;
                    else { const m = Math.max(ax, ay); rubber.x1 = rubber.x0 + Math.sign(dx) * m; rubber.y1 = rubber.y0 + Math.sign(dy) * m; }
                }
                return;
            }
            const l = stroke && P.activeLayer();
            if (stroke && l && (x !== stroke.x || y !== stroke.y)) {
                const s = stroke;
                D.line(s.x, s.y, x, y, (px, py) => touchDown(l, px, py, s.c));
                s.x = x; s.y = y;
                P.changed();
            }
        };
        const onUp = () => {
            if (rubber) {
                const l = layer(), r = rubber;
                if (l && D.plain(l)) { P.checkpoint(); P.touch(l); D.line(r.x0, r.y0, r.x1, r.y1, (px, py) => touchDown(l, px, py, r.c)); P.changed(); }
            }
            if (box) {
                const x = Math.max(0, Math.min(box.x0, box.x1)), y = Math.max(0, Math.min(box.y0, box.y1));
                const w = Math.min(D.DOC_W, Math.max(box.x0, box.x1) + (P.st.snap ? 0 : 1)) - x, h = Math.min(D.DOC_H, Math.max(box.y0, box.y1) + (P.st.snap ? 0 : 1)) - y;
                const dragged = box.x0 !== box.x1 || box.y0 !== box.y1;
                if (P.st.tool === 'rect') P.selectRect(x, y, dragged ? w : 0, dragged ? h : 0);
                else if (dragged && w > 0 && h > 0) {                           // grab brush: copy (right button: cut), then draw with it
                    const l = layer();
                    if (l && D.plain(l)) {
                        if (box.cut) { P.checkpoint(); P.touch(l); }
                        const piece = D.grab(l, x, y, w, h, undefined, box.cut);
                        if (piece.px.some(c => c !== D.NONE)) { P.setBrush(piece); P.setTool('draw'); } else { P.st.msg = 'nothing there to grab on this layer'; P.changed(); }
                    }
                }
            }
            if (lasso) { const m = lasso.length >= 6 ? D.polygonMask(lasso) : null; P.select(m ? { ...m, poly: lasso } : null); }
            pan = null; stroke = null; rubber = null; box = null; lasso = null; moving = null; sizing = null; picking = '';
            el.classList.remove('panning'); dirty = true;
        };
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const r = el.getBoundingClientRect();
            zoomAt(v.zoom + (e.deltaY < 0 ? 1 : -1), e.clientX - r.left, e.clientY - r.top);
        };
        const onLeave = () => { P.moved(P.mouse.x, P.mouse.y, false); dirty = true; };
        const noMenu = (e: Event) => e.preventDefault();
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || e.altKey) return;
            if (e.code === 'Space') { space = e.type === 'keydown'; el.classList.toggle('canpan', space); e.preventDefault(); return; }
            if (e.type !== 'keydown') return;
            const k = e.key.toLowerCase();
            if (e.ctrlKey || e.metaKey) {
                if (k === 'z') { if (e.shiftKey) P.redo(); else P.undo(); e.preventDefault(); }
                else if (k === 'y') { P.redo(); e.preventDefault(); }
                else if (k === 's') { void P.saveFile(); e.preventDefault(); }
                else if (k === 'a') { P.selectAll(); e.preventDefault(); }
                else if (k === 'd') { P.select(null); e.preventDefault(); }
                return;
            }
            // (preventDefault: Enter must not also press the button that was clicked last)
            if (k === 'enter') { P.commitFloat(); e.preventDefault(); return; }
            if (k === 'escape') { if (P.st.float) P.cancelFloat(); else P.select(null); e.preventDefault(); return; }
            if (k === 'delete' || k === 'backspace') { P.deleteSelection(); e.preventDefault(); return; }
            const tool = P.TOOLS.find(x => x.key.toLowerCase() === k);
            if (tool) P.setTool(tool.id);
            else if (k === 'x') P.swapColours();
            else if (k === '[') P.setSize(P.st.size - 1);
            else if (k === ']') P.setSize(P.st.size + 1);
            else if (k === 'f') { v.fitted = true; v.zoom = fit(); place(); }
        };
        el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp); el.addEventListener('pointercancel', onUp); el.addEventListener('pointerleave', onLeave);
        el.addEventListener('wheel', onWheel, { passive: false }); el.addEventListener('contextmenu', noMenu);
        window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey);

        // --- drawing: the page when the document changed, the overlay when anything on it moved ---
        let raf = 0, lastV = -1;
        const draw = () => {
            raf = requestAnimationFrame(draw);
            const ver = P.getVersion();
            if (ver !== lastV) { lastV = ver; D.composite(P.st.doc, buf); ctx.putImageData(img, 0, 0); dirty = true; }
            if (!dirty) return;
            dirty = false;
            const d = window.devicePixelRatio || 1, W = el.clientWidth, H = el.clientHeight;
            if (ov.width !== Math.round(W * d) || ov.height !== Math.round(H * d)) { ov.width = Math.round(W * d); ov.height = Math.round(H * d); }
            const o = ov.getContext('2d')!, z = v.zoom, ox = Math.round(v.ox), oy = Math.round(v.oy);
            o.setTransform(d, 0, 0, d, 0, 0); o.clearRect(0, 0, W, H);
            o.strokeStyle = '#2d3240'; o.strokeRect(ox - .5, oy - .5, D.DOC_W * z + 1, D.DOC_H * z + 1);     // the page's edge
            if (P.st.grid && P.st.gridSize * z >= 6) {
                o.fillStyle = 'rgba(255,255,255,.16)';
                for (let x = P.st.gridSize; x < D.DOC_W; x += P.st.gridSize) o.fillRect(ox + x * z, oy, 1, D.DOC_H * z);
                for (let y = P.st.gridSize; y < D.DOC_H; y += P.st.gridSize) o.fillRect(ox, oy + y * z, D.DOC_W * z, 1);
            }
            const l = P.activeLayer();
            if (l && D.plain(l) && (l.w !== D.DOC_W || l.h !== D.DOC_H || l.x || l.y)) {                    // the layer's own bounds
                o.setLineDash([4, 4]); o.strokeStyle = 'rgba(122,184,255,.6)';
                o.strokeRect(ox + l.x * z + .5, oy + l.y * z + .5, l.w * z - 1, l.h * z - 1); o.setLineDash([]);
            }
            const brush = P.st.brush?.piece, pal = P.st.doc.palette;
            const paintPiece = (p: D.Piece, x: number, y: number, alpha: number) => {                        // a piece's pixels, over the page
                const pc = pieceCanvas(p, pal);
                o.imageSmoothingEnabled = false; o.globalAlpha = alpha;
                o.drawImage(pc, ox + x * z, oy + y * z, p.w * z, p.h * z); o.globalAlpha = 1;
            };
            const dashed = (path: () => void) => {
                o.setLineDash([4, 4]); o.lineDashOffset = 0; o.strokeStyle = '#000'; path(); o.stroke();
                o.lineDashOffset = 4; o.strokeStyle = '#fff'; path(); o.stroke(); o.setLineDash([]);
            };
            if (P.st.preview && P.st.doc.god.on) {                                                          // the god export, as god mode gets it
                const e = exportCanvas();
                o.fillStyle = 'rgba(11,13,18,.85)'; o.fillRect(ox, oy, D.DOC_W * z, D.DOC_H * z);
                o.imageSmoothingEnabled = false; o.drawImage(e, ox, oy, e.width * z, e.height * z);
                o.strokeStyle = '#e2894b'; o.strokeRect(ox - .5, oy - .5, e.width * z + 1, e.height * z + 1);
            }
            const sel = P.st.sel, f = P.st.float;
            if (f) {                                                                                        // lifted pixels, their box and handles
                paintPiece(f.xf.piece, f.x, f.y, 1);
                dashed(() => { o.beginPath(); o.rect(ox + f.x * z + .5, oy + f.y * z + .5, f.xf.w * z - 1, f.xf.h * z - 1); });
                for (const [hx, hy] of handles()) { o.fillStyle = '#fff'; o.fillRect(ox + hx * z - 3.5, oy + hy * z - 3.5, 7, 7); o.strokeStyle = '#1e6fd9'; o.strokeRect(ox + hx * z - 3, oy + hy * z - 3, 6, 6); }
            } else if (sel) {
                dashed(() => {
                    o.beginPath();
                    if (sel.poly) { for (let i = 0; i < sel.poly.length; i += 2) o.lineTo(ox + (sel.poly[i] + .5) * z, oy + (sel.poly[i + 1] + .5) * z); o.closePath(); }
                    else o.rect(ox + sel.x * z + .5, oy + sel.y * z + .5, sel.w * z - 1, sel.h * z - 1);
                });
            }
            if (box) {
                const bx = Math.min(box.x0, box.x1), by = Math.min(box.y0, box.y1), e1 = P.st.snap ? 0 : 1;
                dashed(() => { o.beginPath(); o.rect(ox + bx * z + .5, oy + by * z + .5, (Math.abs(box!.x1 - box!.x0) + e1) * z - 1, (Math.abs(box!.y1 - box!.y0) + e1) * z - 1); });
            }
            if (lasso) dashed(() => { o.beginPath(); for (let i = 0; i < lasso!.length; i += 2) o.lineTo(ox + (lasso![i] + .5) * z, oy + (lasso![i + 1] + .5) * z); });
            const drawing = P.st.tool === 'draw' || P.st.tool === 'line' || P.st.tool === 'eraser';
            if (rubber) {                                                                                   // the line being pulled
                o.fillStyle = typeof rubber.c !== 'number' || rubber.c === D.NONE ? '#fff' : D.css(pal[rubber.c]);
                D.line(rubber.x0, rubber.y0, rubber.x1, rubber.y1, (px, py) => { const s = brush ? 1 : P.st.size, q = (s - 1) >> 1; o.fillRect(ox + (px - q) * z, oy + (py - q) * z, s * z, s * z); });
            }
            if (P.mouse.inside && !pan && drawing) {                                                        // the brush under the mouse
                if (brush) paintPiece(brush, P.mouse.x - (brush.w >> 1), P.mouse.y - (brush.h >> 1), .6);
                else {
                    const s = P.st.size, q = (s - 1) >> 1;
                    o.strokeStyle = 'rgba(0,0,0,.8)'; o.strokeRect(ox + (P.mouse.x - q) * z - .5, oy + (P.mouse.y - q) * z - .5, s * z + 1, s * z + 1);
                    o.strokeStyle = 'rgba(255,255,255,.9)'; o.strokeRect(ox + (P.mouse.x - q) * z + .5, oy + (P.mouse.y - q) * z + .5, s * z - 1, s * z - 1);
                }
            }
        };
        raf = requestAnimationFrame(draw);
        return () => {
            cancelAnimationFrame(raf); ro.disconnect();
            el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove);
            el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp); el.removeEventListener('pointerleave', onLeave);
            el.removeEventListener('wheel', onWheel); el.removeEventListener('contextmenu', noMenu);
            window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey);
        };
    }, []);
    return (
        <div className="paintview" ref={host}>
            <canvas ref={pic} width={D.DOC_W} height={D.DOC_H} className="page" />
            <canvas ref={over} className="overlay" />
        </div>
    );
}
