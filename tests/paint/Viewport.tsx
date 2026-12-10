import { useEffect, useRef, type RefObject } from 'react';
import * as Amigo from '../../amigo/src/amigo';
import * as Eng from './engine';
import { SPRITE_SIZE } from './images';
import { useEngine } from './App';
import * as P from './pstore';
import { sketchAt } from './overlay';

const PW = Amigo.PIC_W, PH = Amigo.PIC_H, MAX_ZOOM = 16;

/*
 * The canvas: the emulator's own picture, read from its memory each frame
 * and drawn here 1 Amiga pixel = zoom x zoom screen pixels (pixelated).
 * The emulator page runs underneath, covered.
 * Wheel zooms in (never below fit), right-drag pans, F fits.
 */
export function Viewport({ iframe }: { iframe: RefObject<HTMLIFrameElement | null> }) {
    useEngine();
    const box = useRef<HTMLDivElement>(null);
    const pic = useRef<HTMLCanvasElement>(null);
    const over = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const el = box.current!, cv = pic.current!, ov = over.current!;
        const ctx = cv.getContext('2d')!, octx = ov.getContext('2d')!;
        const img = ctx.createImageData(PW, PH);
        const img32 = new Uint32Array(img.data.buffer);
        // view: zoom and the screen position of Amiga pixel 0,0, in CSS pixels
        const v = { zoom: 1, ox: 0, oy: 0, fitted: true };
        const fit = () => Math.min(el.clientWidth / PW, el.clientHeight / PH);
        const doFit = () => {
            v.zoom = fit(); v.fitted = true;
            v.ox = (el.clientWidth - PW * v.zoom) / 2; v.oy = (el.clientHeight - PH * v.zoom) / 2;
        };
        const place = () => {
            cv.style.width = PW * v.zoom + 'px'; cv.style.height = PH * v.zoom + 'px';
            cv.style.transform = `translate(${v.ox}px, ${v.oy}px)`;
        };
        const zoomAt = (z: number, px: number, py: number) => {
            const f = fit();
            z = Math.max(f, Math.min(MAX_ZOOM, z));
            const ax = (px - v.ox) / v.zoom, ay = (py - v.oy) / v.zoom;     // Amiga pixel under the cursor stays put
            v.zoom = z; v.fitted = z <= f;
            if (v.fitted) doFit(); else { v.ox = px - ax * z; v.oy = py - ay * z; }
            place();
        };
        doFit(); place();

        const ro = new ResizeObserver(() => { if (v.fitted) doFit(); else v.zoom = Math.max(v.zoom, fit()); place(); });
        ro.observe(el);

        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const r = el.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
            // zoom steps: whole numbers above fit, so pixels stay square and sharp
            const z = e.deltaY < 0 ? Math.floor(v.zoom) + 1 : Math.ceil(v.zoom) - 1;
            zoomAt(z, px, py);
        };
        let pan: { x: number; y: number; ox: number; oy: number } | null = null;
        // picking: the top sprite under the cursor (lowest hardware number is drawn in front);
        // clicking again on the same spot (within 2 px) cycles to the one below
        let lastClick: { x: number; y: number; i: number } | null = null;
        let drag: { s: Eng.Sprite; dx: number; dy: number; x: number; y: number; moved: boolean } | null = null;
        const amiga = (e: PointerEvent) => {
            const r = el.getBoundingClientRect();
            return { ax: (e.clientX - r.left - v.ox) / v.zoom, ay: (e.clientY - r.top - v.oy) / v.zoom };
        };
        const hits = (ax: number, ay: number): Eng.Sprite[] => Eng.scene.sprites
            .filter(s => { const p = Eng.shown(s.pos); return ax >= p.x && ax < p.x + SPRITE_SIZE && ay >= p.y && ay < p.y + SPRITE_SIZE; })
            .sort((a, b) => Eng.channelOf(a) - Eng.channelOf(b));
        const onDown = (e: PointerEvent) => {
            if (e.button === 2) {
                pan = { x: e.clientX, y: e.clientY, ox: v.ox, oy: v.oy };
                el.setPointerCapture(e.pointerId); el.classList.add('panning');
                return;
            }
            if (e.button !== 0 || !Eng.ui.running) return;
            const { ax, ay } = amiga(e), list = hits(ax, ay);
            if (!list.length) { lastClick = null; Eng.select(null); return; }
            const again = lastClick && Math.abs(e.clientX - lastClick.x) <= 2 && Math.abs(e.clientY - lastClick.y) <= 2;
            const i = again ? (lastClick!.i + 1) % list.length : 0;
            lastClick = { x: e.clientX, y: e.clientY, i };
            const s = list[i], p = Eng.shown(s.pos);
            Eng.select(s.id);
            drag = { s, dx: ax - p.x, dy: ay - p.y, x: e.clientX, y: e.clientY, moved: false };
            el.setPointerCapture(e.pointerId);
        };
        const onMove = (e: PointerEvent) => {
            if (pan) { v.ox = pan.ox + e.clientX - pan.x; v.oy = pan.oy + e.clientY - pan.y; v.fitted = false; place(); return; }
            if (!drag) return;
            if (!drag.moved && Math.abs(e.clientX - drag.x) <= 2 && Math.abs(e.clientY - drag.y) <= 2) return;
            drag.moved = true;
            const { ax, ay } = amiga(e);
            let x = Math.round(ax - drag.dx), y = Math.round(ay - drag.dy);
            if (e.shiftKey) { x = Math.round(x / 8) * 8; y = Math.round(y / 8) * 8; }   // snap to the 8 px grid
            const p = Eng.shown(drag.s.pos);
            if (p.x !== x || p.y !== y) Eng.edit(drag.s.pos, { x, y });
        };
        const onUp = () => {
            if (drag?.moved) lastClick = null;
            pan = null; drag = null; el.classList.remove('panning');
        };
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === 'f' || e.key === 'F') { doFit(); place(); }
        };
        const noMenu = (e: Event) => e.preventDefault();
        el.addEventListener('wheel', onWheel, { passive: false });
        el.addEventListener('pointerdown', onDown);
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onUp);
        el.addEventListener('contextmenu', noMenu);
        window.addEventListener('keydown', onKey);

        let raf = 0;
        const loop = () => {
            raf = requestAnimationFrame(loop);
            if (Eng.readPicture(img32)) ctx.putImageData(img, 0, 0);
            // overlay: selection box, in screen pixels
            const dpr = window.devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight;
            if (ov.width !== Math.round(w * dpr) || ov.height !== Math.round(h * dpr)) { ov.width = Math.round(w * dpr); ov.height = Math.round(h * dpr); }
            octx.setTransform(dpr, 0, 0, dpr, 0, 0);
            octx.clearRect(0, 0, w, h);
            if (P.st.overlay.on) {                                               // the sketch, over the picture: follows zoom and pan
                const sk = sketchAt(Eng.time.t);
                if (sk) {
                    octx.globalAlpha = P.st.overlay.alpha / 100; octx.imageSmoothingEnabled = false;
                    octx.drawImage(sk, v.ox, v.oy, PW * v.zoom, PH * v.zoom);
                    octx.globalAlpha = 1;
                }
            }
            const s = Eng.selectedSprite();
            if (s) {
                octx.strokeStyle = getComputedStyle(el).getPropertyValue('--sel') || '#7ab8ff';
                octx.lineWidth = 1;
                const p = Eng.shown(s.pos);
                octx.strokeRect(Math.round(v.ox + p.x * v.zoom) + 0.5, Math.round(v.oy + p.y * v.zoom) + 0.5,
                    Math.round(SPRITE_SIZE * v.zoom) - 1, Math.round(SPRITE_SIZE * v.zoom) - 1);
            }
        };
        raf = requestAnimationFrame(loop);
        return () => {
            cancelAnimationFrame(raf); ro.disconnect();
            el.removeEventListener('wheel', onWheel);
            el.removeEventListener('pointerdown', onDown);
            el.removeEventListener('pointermove', onMove);
            el.removeEventListener('pointerup', onUp);
            el.removeEventListener('pointercancel', onUp);
            el.removeEventListener('contextmenu', noMenu);
            window.removeEventListener('keydown', onKey);
        };
    }, []);

    return (
        <div className={'viewport' + (Eng.mode.asm ? ' asm' : Eng.time.autokey ? ' autokey' : '')} ref={box}>
            <iframe ref={iframe} title="vAmigaHook" />
            <div className="cover" />
            <canvas ref={pic} width={PW} height={PH} className="picture" />
            <canvas ref={over} className="overlay" />
        </div>
    );
}
