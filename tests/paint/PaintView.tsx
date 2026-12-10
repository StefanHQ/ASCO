/*
 * The paint canvas: the page (320 x 256) drawn with whole-number zoom, with the
 * grid, the line preview and the brush outline on top. Mouse: left paints with
 * the foreground colour, right with the background colour (as in DPaint); the
 * wheel zooms, middle-drag or Space-drag pans.
 * Tool keys (as in Aseprite): B draw, L line, E eraser, G fill, I picker;
 * X swaps the colours, [ and ] change the brush size, Ctrl+Z / Ctrl+Shift+Z undo and redo.
 */
import { useEffect, useRef } from 'react';
import * as P from './pstore';
import * as D from './pdoc';

export function PaintView() {
    const box = useRef<HTMLDivElement>(null), pic = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const el = box.current!, cv = pic.current!, ov = over.current!;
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
        let stroke: { c: number; x: number; y: number } | null = null;         // draw, eraser: the last point
        let rubber: { c: number; x0: number; y0: number; x1: number; y1: number } | null = null;   // line
        let picking = '' as '' | 'fg' | 'bg';
        const at = (e: PointerEvent | WheelEvent) => {
            const r = el.getBoundingClientRect(), fx = (e.clientX - r.left - v.ox) / v.zoom, fy = (e.clientY - r.top - v.oy) / v.zoom;
            const g = P.st.gridSize;
            return P.st.snap ? { x: Math.round(fx / g) * g, y: Math.round(fy / g) * g } : { x: Math.floor(fx), y: Math.floor(fy) };
        };
        const layer = () => { const l = P.activeLayer(); if (l && !l.visible) { P.st.msg = 'the layer is hidden'; P.changed(); return undefined; } return l; };
        const onDown = (e: PointerEvent) => {
            if (e.button === 1 || (e.button === 0 && space)) { pan = { x: e.clientX, y: e.clientY, ox: v.ox, oy: v.oy }; el.setPointerCapture(e.pointerId); el.classList.add('panning'); e.preventDefault(); return; }
            if (e.button !== 0 && e.button !== 2) return;
            const { x, y } = at(e), right = e.button === 2, tool = P.st.tool;
            el.setPointerCapture(e.pointerId);
            if (tool === 'picker') { picking = right ? 'bg' : 'fg'; P.setColour(picking, D.pick(P.st.doc, x, y)); return; }
            const l = layer();
            if (!l) return;
            const c = tool === 'eraser' ? D.NONE : right ? P.st.bg : P.st.fg;
            if (tool === 'line') { rubber = { c, x0: x, y0: y, x1: x, y1: y }; dirty = true; return; }
            P.checkpoint(); P.touch(l);
            if (tool === 'fill') D.flood(l, x, y, c);
            else { D.dab(l, x, y, c, P.st.size); stroke = { c, x, y }; }
            P.changed();
        };
        const onMove = (e: PointerEvent) => {
            if (pan) { v.ox = pan.ox + e.clientX - pan.x; v.oy = pan.oy + e.clientY - pan.y; v.fitted = false; place(); return; }
            const { x, y } = at(e);
            P.moved(x, y, x >= 0 && y >= 0 && x < D.DOC_W && y < D.DOC_H);
            dirty = true;
            if (picking) { P.setColour(picking, D.pick(P.st.doc, x, y)); return; }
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
                D.line(s.x, s.y, x, y, (px, py) => D.dab(l, px, py, s.c, P.st.size));
                s.x = x; s.y = y;
                P.changed();
            }
        };
        const onUp = () => {
            if (rubber) {
                const l = layer(), r = rubber;
                if (l) { P.checkpoint(); P.touch(l); D.line(r.x0, r.y0, r.x1, r.y1, (px, py) => D.dab(l, px, py, r.c, P.st.size)); P.changed(); }
            }
            pan = null; stroke = null; rubber = null; picking = ''; el.classList.remove('panning'); dirty = true;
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
                return;
            }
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
            if (l && (l.w !== D.DOC_W || l.h !== D.DOC_H || l.x || l.y)) {                                  // the layer's own bounds
                o.setLineDash([4, 4]); o.strokeStyle = 'rgba(122,184,255,.6)';
                o.strokeRect(ox + l.x * z + .5, oy + l.y * z + .5, l.w * z - 1, l.h * z - 1); o.setLineDash([]);
            }
            if (rubber) {                                                                                   // the line being pulled
                o.fillStyle = rubber.c === D.NONE ? '#fff' : D.css(P.st.doc.palette[rubber.c]);
                D.line(rubber.x0, rubber.y0, rubber.x1, rubber.y1, (px, py) => { const s = P.st.size, q = (s - 1) >> 1; o.fillRect(ox + (px - q) * z, oy + (py - q) * z, s * z, s * z); });
            }
            if (P.mouse.inside && !pan && P.st.tool !== 'picker' && P.st.tool !== 'fill') {                 // the brush's outline
                const s = P.st.size, q = (s - 1) >> 1;
                o.strokeStyle = 'rgba(0,0,0,.8)'; o.strokeRect(ox + (P.mouse.x - q) * z - .5, oy + (P.mouse.y - q) * z - .5, s * z + 1, s * z + 1);
                o.strokeStyle = 'rgba(255,255,255,.9)'; o.strokeRect(ox + (P.mouse.x - q) * z + .5, oy + (P.mouse.y - q) * z + .5, s * z - 1, s * z - 1);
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
        <div className="paintview" ref={box}>
            <canvas ref={pic} width={D.DOC_W} height={D.DOC_H} className="page" />
            <canvas ref={over} className="overlay" />
        </div>
    );
}
