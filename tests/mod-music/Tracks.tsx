/*
 * Timeline tracks for the selected sprite: Position, its pair's three colours, img.
 * Below them, when a song is loaded: one read-only lane per MOD channel (a tick at
 * each note, its name when there is room before the channel's next note).
 * Keys are diamonds. Colour rows show the colour frame by frame, img rows a band
 * that changes shade at each new image, the position row only its keys.
 * Click a key: select. Drag: retime. Delete / Backspace: delete. Double-click: add a key.
 * Right-click a key: Delete, Easing (v2 editor menu).
 */
import { useEffect, useRef } from 'react';
import * as Eng from './engine';
import { useEngine } from './App';
import { valueAt, keyAt, type Track, type Ease } from './keys';
import { css12 } from './Picker';
import { openMenu, type MenuItem } from './ContextMenu';
import * as Song from './song';
import { noteName, visitAt } from '../../amigo/src/mod';

const ROW = 22, X0 = 4, KEY_HIT = 6;          // X0: half the scrubber thumb, so frames line up with it
const EASE_MENU: [Ease, string][] = [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inOut', 'Ease in-out']];
/** A sprite track (tr), the MOD root track (root: its bar moves the song), or a song lane (lane = MOD channel 0-3). */
interface Row { label: string; tr?: Track<unknown>; lane?: number; root?: boolean; }

function rowsFor(s: Eng.Sprite | null): Row[] {
    const rows: Row[] = [];
    if (s) {
        const cols = Eng.scene.pairColours[s.pair];
        rows.push({ label: 'Position', tr: s.pos as Track<unknown> },
            ...cols.map((tr, k) => ({ label: 'Col' + Eng.pairColourReg(s.pair, k), tr: tr as Track<unknown> })),
            { label: 'img', tr: s.img as Track<unknown> });
    }
    if (Song.song.render) {
        rows.push({ label: 'MOD ' + Song.song.name.replace(/\.[^.]*$/, ''), root: true });
        if (Eng.ui.songOpen) for (let c = 0; c < 4; c++) rows.push({ label: 'Ch' + (c + 1), lane: c });
    }
    return rows;
}

/** One MOD channel: a tick at each note start, its name when there is room before the channel's next note. */
function drawLane(ctx: CanvasRenderingContext2D, ch: number, cy: number, fx: (f: number) => number, ppf: number, end: number,
    C: { fg: string; note: string; mono: string }): void {
    const R = Song.song.render, mod = Song.song.mod;
    if (!R || !mod) return;
    ctx.font = '9px ' + C.mono; ctx.textBaseline = 'middle';
    const n = R.visitSec.length;
    for (let i = Math.max(0, visitAt(R, Song.secOf(0))); i < n; i++) {
        const f = Song.song.offset + R.visitSec[i] * Song.FPS;
        if (f > end) break;
        if (f < 0) continue;
        const x = fx(f);
        const cell = mod.patterns[mod.orders[R.visitOrder[i]]][R.visitRow[i] * 4 + ch];
        if (!cell.period) continue;
        ctx.fillStyle = C.note; ctx.fillRect(Math.round(x) - 1, cy - 6, 2, 12);
        // the name only when it fits before this channel's next note
        let j = i + 1;
        while (j < n && j < i + 64 && !mod.patterns[mod.orders[R.visitOrder[j]]][R.visitRow[j] * 4 + ch].period) j++;
        const gap = j < n ? (R.visitSec[j] - R.visitSec[i]) * Song.FPS * ppf : 1e9;
        if (gap >= 24) { ctx.fillStyle = C.fg; ctx.fillText(noteName(cell.period), x + 3, cy + 0.5); }
    }
}

/** The MOD root track: a bar for the whole song, dragged to move it on the timeline. */
function drawBar(ctx: CanvasRenderingContext2D, y0: number, fx: (f: number) => number, w: number): void {
    const R = Song.song.render;
    if (!R) return;
    const x0 = Math.max(0, fx(Song.song.offset)), x1 = Math.min(w, fx(Song.song.offset + R.seconds * Song.FPS));
    if (x1 > x0) { ctx.fillStyle = '#1a3250'; ctx.fillRect(Math.round(x0), y0 + 4, Math.round(x1 - x0), ROW - 9); }
}

/** A grey line through the MOD tracks at every pattern start, so it is easy to see where a pattern ends. */
function drawPatternStarts(ctx: CanvasRenderingContext2D, y0: number, y1: number, fx: (f: number) => number, end: number): void {
    const R = Song.song.render;
    if (!R) return;
    ctx.fillStyle = 'rgba(160,165,175,.4)';
    for (let i = Math.max(0, visitAt(R, Song.secOf(0))); i < R.visitSec.length; i++) {
        const f = Song.song.offset + R.visitSec[i] * Song.FPS;
        if (f > end) break;
        if (f >= 0 && R.visitRow[i] === 0) ctx.fillRect(Math.round(fx(f)), y0, 1, y1 - y0);
    }
}

const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export function Tracks() {
    const version = useEngine();
    const s = Eng.selectedSprite();
    const rows = rowsFor(s);
    const cv = useRef<HTMLCanvasElement>(null), wrap = useRef<HTMLDivElement>(null);
    const view = useRef({ w: 600, ppf: 1 });
    const rowsRef = useRef(rows); rowsRef.current = rows;

    // draw: on every change and whenever time moves
    useEffect(() => {
        const c = cv.current!, el = wrap.current!;
        let raf = 0, lastT = -1, lastV = -1, lastW = -1;
        const C = { panel: cssVar('--panel'), line: cssVar('--line'), key: cssVar('--key'), fg: cssVar('--fg'), play: '#1e88ff', band: '157,180,216', note: '#808080', mono: cssVar('--mono') };
        const draw = () => {
            raf = requestAnimationFrame(draw);
            const w = el.clientWidth, t = Eng.time.t, v = Eng.getVersion();
            if (t === lastT && v === lastV && w === lastW) return;
            lastT = t; lastV = v; lastW = w;
            const rs = rowsRef.current, h = Math.max(rs.length, 1) * ROW, d = window.devicePixelRatio || 1, end = Eng.time.end;
            if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.width = w + 'px'; c.style.height = h + 'px'; }
            const ctx = c.getContext('2d')!;
            ctx.setTransform(d, 0, 0, d, 0, 0);
            const ppf = (w - 2 * X0) / Math.max(1, end);
            view.current = { w, ppf };
            const fx = (f: number) => X0 + f * ppf;
            ctx.fillStyle = C.panel; ctx.fillRect(0, 0, w, h);
            rs.forEach((_, i) => { ctx.fillStyle = i % 2 ? '#171a21' : C.panel; ctx.fillRect(0, i * ROW, w, ROW); ctx.fillStyle = '#1d2029'; ctx.fillRect(0, i * ROW + ROW - 1, w, 1); });
            ctx.strokeStyle = 'rgba(255,255,255,.05)';                   // one line per second
            for (let f = 0; f <= end; f += Eng.FPS) { const x = Math.round(fx(f)) + .5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
            const stepF = Math.max(1, Math.ceil(1 / ppf));
            const diamond = (x: number, y: number, r: number, fill: string, stroke?: string) => {
                ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
                ctx.fillStyle = fill; ctx.fill();
                if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); ctx.lineWidth = 1; }
            };
            rs.forEach((r, i) => {
                const cy = i * ROW + ROW / 2;
                if (r.root) { drawBar(ctx, i * ROW, fx, w); return; }
                if (r.lane !== undefined) { drawLane(ctx, r.lane, cy, fx, ppf, end, C); return; }
                const tr = r.tr!;
                if (tr.keys.length && tr.kind === 'colour') {                 // the colour, frame by frame
                    for (let f = 0; f <= end; f += stepF) { ctx.fillStyle = css12(valueAt(tr as Track<number>, f)); ctx.fillRect(fx(f) - ppf * stepF / 2, cy - 4, ppf * stepF + .6, 8); }
                    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.strokeRect(fx(0) - ppf / 2 + .5, cy - 4.5, end * ppf + ppf, 9);
                } else if (tr.keys.length && tr.kind === 'img') {             // a band that changes shade at each new image
                    let prev: unknown, shade = 0;
                    for (let f = 0; f <= end; f += stepF) {
                        const val = valueAt(tr, f);
                        if (val !== prev) { shade ^= 1; prev = val; }
                        ctx.fillStyle = `rgba(${C.band},${shade ? .55 : .3})`; ctx.fillRect(fx(f) - ppf * stepF / 2, cy - 3, ppf * stepF + .6, 6);
                    }
                }
                for (const k of tr.keys) {
                    const sel = Eng.ui.key?.tr === tr && Eng.ui.key.t === k.t;
                    diamond(fx(k.t), cy, sel ? 6.5 : 5, sel ? C.fg : C.key, sel ? C.key : '#1d1503');
                }
            });
            const root = rs.findIndex(r => r.root);
            if (root >= 0) drawPatternStarts(ctx, root * ROW, rs.length * ROW, fx, end);
            const px = Math.round(fx(t)) + .5;                               // time cursor, in line with the scrubber
            ctx.strokeStyle = C.play; ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
        };
        raf = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(raf);
    }, []);
    void version;

    // Delete / Backspace deletes the selected key
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
            if ((e.key === 'Delete' || e.key === 'Backspace') && Eng.ui.key) { Eng.deleteSelectedKey(); e.preventDefault(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const local = (e: React.MouseEvent) => { const b = cv.current!.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const toFrame = (x: number) => Math.max(0, Math.min(Eng.time.end, Math.round((x - X0) / view.current.ppf)));
    const rowAt = (y: number): Row | undefined => rows[Math.floor(y / ROW)];
    const hitKey = (r: Row | undefined, x: number) => r?.tr?.keys.find(k => Math.abs(X0 + k.t * view.current.ppf - x) <= KEY_HIT);
    const drag = useRef<{ tr: Track<unknown>; t: number } | null>(null);
    const songDrag = useRef<{ x: number; offset: number } | null>(null);
    /** Is x on the MOD bar (the part of the song that shows on the timeline)? */
    const onBar = (r: Row | undefined, x: number): boolean => {
        const R = Song.song.render;
        if (!r?.root || !R) return false;
        const f = (x - X0) / view.current.ppf;
        return f >= Song.song.offset && f <= Song.song.offset + R.seconds * Song.FPS;
    };

    const onDown = (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        const { x, y } = local(e), r = rowAt(y), k = hitKey(r, x);
        if (onBar(r, x)) {                                   // drag the song on the timeline
            if (Eng.mode.asm) return;
            songDrag.current = { x, offset: Song.song.offset };
            cv.current!.style.cursor = 'grabbing';
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
        }
        if (!r?.tr || !k) { Eng.selectKey(null); return; }
        Eng.selectKey(r.tr, k.t);
        drag.current = { tr: r.tr, t: k.t };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    };
    const onMove = (e: React.PointerEvent) => {
        const sd = songDrag.current;
        if (sd) {                                            // whole frames, kept within reach of the timeline
            const R = Song.song.render!, { x } = local(e);
            const f = sd.offset + Math.round((x - sd.x) / view.current.ppf);
            Eng.setSongOffset(Math.max(1 - Math.round(R.seconds * Song.FPS), Math.min(Eng.time.end, f)) / Song.FPS);
            return;
        }
        const d = drag.current;
        if (!d) { const { x, y } = local(e); cv.current!.style.cursor = onBar(rowAt(y), x) && !Eng.mode.asm ? 'grab' : ''; return; }
        const to = toFrame(local(e).x);
        if (to !== d.t && Eng.retimeKey(d.tr, d.t, to)) d.t = to;
    };
    const onUp = () => { drag.current = null; if (songDrag.current) { songDrag.current = null; cv.current!.style.cursor = 'grab'; } };
    const onDbl = (e: React.MouseEvent) => {
        const { x, y } = local(e), r = rowAt(y);
        if (!r?.tr || hitKey(r, x)) return;
        Eng.addKeyAt(r.tr, toFrame(x));
    };
    const onMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        const { x, y } = local(e), r = rowAt(y), k = hitKey(r, x), tr = r?.tr;
        if (!tr || !k) return;
        Eng.selectKey(tr, k.t);
        const ease = keyAt(tr, k.t)?.ease ?? 'linear', isImg = tr.kind === 'img';
        const items: MenuItem[] = [
            { label: 'Delete', shortcut: 'Del', onSelect: () => Eng.deleteKeyAt(tr, k.t) },
            { label: '', separator: true },
            { label: 'Easing', disabled: isImg, submenu: [
                ...EASE_MENU.map(([v, l]): MenuItem => ({ label: l, checked: ease === v, onSelect: () => Eng.setEase(tr, k.t, v) })),
                { label: '', separator: true },
                { label: 'Hold', checked: ease === 'hold', onSelect: () => Eng.setEase(tr, k.t, 'hold') },
            ] },
        ];
        openMenu(e.clientX, e.clientY, items);
    };

    return (
        <div className="tracks">
            <div className="track-names">
                {rows.map(r => r.root
                    ? <div key="root" className="track-name root" title="Double-click to open or close" onDoubleClick={() => Eng.toggleSongOpen()}>
                        <span className="arrow" onClick={() => Eng.toggleSongOpen()}>{Eng.ui.songOpen ? '▼' : '▶'}</span>{r.label}</div>
                    : <div key={r.label} className="track-name">{r.label}</div>)}
                {!rows.length && <div className="hint">Select a sprite to see its tracks.</div>}
            </div>
            <div className="track-area" ref={wrap}>
                <canvas ref={cv} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
                    onDoubleClick={onDbl} onContextMenu={onMenu} style={{ visibility: rows.length ? 'visible' : 'hidden' }} />
            </div>
            <div className="track-end" />
        </div>
    );
}
