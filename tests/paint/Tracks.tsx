/*
 * Timeline tracks for the selected sprite: Position, its pair's three colours, img.
 * Below them, when a song is loaded: the MOD root track (its bar moves the song) and
 * one lane per MOD channel (a tick at each note, its name when there is room before
 * the channel's next note). Tall mode makes the MOD tracks four rows high: notes on
 * top, the channel's waveform with its volume curve in the middle, effects below.
 * Collapsed and tall, the root track shows the whole mix.
 * The volume curve is drawn by dragging in a tall channel (paused, god mode): every row
 * the mouse passes gets a volume command (Cxx) at the mouse's height. A row that holds
 * another effect is locked (grey mark) and keeps it. Right-click a point: remove it.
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
import { noteName, visitAt, type Cell } from '../../amigo/src/mod';

const ROW = 22, TALL = ROW * 4, X0 = 4, KEY_HIT = 6;   // X0: half the scrubber thumb, so frames line up with it
const NOTES_H = 14, FX_H = 13;                         // tall lane: the note strip on top, the effect strip at the bottom
const WAVE = '#46607f', VOL = '#f3c34f';
/** Effect colours by what they act on: volume, pitch, the sample, the song's flow. */
const FX_VOL = '#f3c34f', FX_PITCH = '#7ab8ff', FX_SMP = '#4fbf7f', FX_FLOW = '#e2894b';
function fxColour(effect: number, param: number): string {
    switch (effect) {
        case 0xC: case 0xA: case 5: case 6: case 7: return FX_VOL;
        case 0: case 1: case 2: case 3: case 4: return FX_PITCH;
        case 9: return FX_SMP;
        case 0xB: case 0xD: case 0xF: return FX_FLOW;
    }
    switch (param >> 4) {                            // Exy
        case 0xA: case 0xB: case 0xC: return FX_VOL;
        case 9: case 0xD: return FX_SMP;
        case 6: case 0xE: return FX_FLOW;
        default: return FX_PITCH;
    }
}
const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');
const EASE_MENU: [Ease, string][] = [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inOut', 'Ease in-out']];
/** A sprite track (tr), the MOD root track (root: its bar moves the song), or a song lane (lane = MOD channel 0-3). */
interface Row { label: string; h: number; tr?: Track<unknown>; lane?: number; root?: boolean; }

function rowsFor(s: Eng.Sprite | null): Row[] {
    const rows: Row[] = [];
    if (s) {
        const cols = Eng.scene.pairColours[s.pair];
        rows.push({ label: 'Position', h: ROW, tr: s.pos as Track<unknown> },
            ...cols.map((tr, k) => ({ label: 'Col' + Eng.pairColourReg(s.pair, k), h: ROW, tr: tr as Track<unknown> })),
            { label: 'img', h: ROW, tr: s.img as Track<unknown> });
    }
    if (Song.song.render) {
        const open = Eng.ui.songOpen, tall = Eng.ui.songTall;
        rows.push({ label: 'MOD ' + Song.song.name.replace(/\.[^.]*$/, ''), h: tall && !open ? TALL : ROW, root: true });
        if (open) for (let c = 0; c < 4; c++) rows.push({ label: 'Ch' + (c + 1), h: tall ? TALL : ROW, lane: c });
    }
    return rows;
}
/** Top of every row, and the total height as the last entry. */
function topsOf(rows: Row[]): number[] { const ys = [0]; for (const r of rows) ys.push(ys[ys.length - 1] + r.h); return ys; }

type Fx = (f: number) => number;
interface Look { fg: string; muted: string; note: string; mono: string; }

/** One MOD channel's notes: a tick at each note start, its name when there is room before the channel's next note. */
function drawNotes(ctx: CanvasRenderingContext2D, ch: number, cy: number, tickH: number, fx: Fx, ppf: number, end: number, C: Look): void {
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
        ctx.fillStyle = C.note; ctx.fillRect(Math.round(x) - 1, cy - tickH / 2, 2, tickH);
        // the name only when it fits before this channel's next note
        let j = i + 1;
        while (j < n && j < i + 64 && !mod.patterns[mod.orders[R.visitOrder[j]]][R.visitRow[j] * 4 + ch].period) j++;
        const gap = j < n ? (R.visitSec[j] - R.visitSec[i]) * Song.FPS * ppf : 1e9;
        if (gap >= 24) { ctx.fillStyle = C.fg; ctx.fillText(noteName(cell.period), x + 3, cy + 0.5); }
    }
}

/** One MOD channel's effects: a coloured mark at each row that has one, its code (as in the pattern) when it fits before the next one. */
function drawEffects(ctx: CanvasRenderingContext2D, ch: number, cy: number, fx: Fx, end: number, C: Look): void {
    const R = Song.song.render, mod = Song.song.mod;
    if (!R || !mod) return;
    ctx.font = '8px ' + C.mono; ctx.textBaseline = 'middle';
    const need = ctx.measureText('C40').width + 4;
    const marks: { x: number; cell: Cell }[] = [];
    for (let i = Math.max(0, visitAt(R, Song.secOf(0))); i < R.visitSec.length; i++) {
        const f = Song.song.offset + R.visitSec[i] * Song.FPS;
        if (f > end) break;
        if (f < 0) continue;
        const cell = mod.patterns[mod.orders[R.visitOrder[i]]][R.visitRow[i] * 4 + ch];
        if (cell.effect || cell.param) marks.push({ x: Math.round(fx(f)), cell });
    }
    marks.forEach((m, i) => {
        ctx.fillStyle = fxColour(m.cell.effect, m.cell.param);
        ctx.fillRect(m.x, cy - 4, 1, 8);
        if (i + 1 === marks.length || marks[i + 1].x - m.x >= need) ctx.fillText(hex(m.cell.effect, 1) + hex(m.cell.param, 2), m.x + 2.5, cy + 0.5);
    });
}

/**
 * A waveform with a volume curve over it, between y0 and y1: one bar per device pixel from the scope's peaks
 * (lo, hi: -128..127), and the volume (0..64, bottom to top) as a stepped line.
 */
function drawScope(ctx: CanvasRenderingContext2D, lo: Int8Array, hi: Int8Array, vol: (b0: number, b1: number) => number,
    y0: number, y1: number, fx: Fx, ppf: number, w: number): void {
    const R = Song.song.render;
    if (!R) return;
    const sc = R.scope, d = window.devicePixelRatio || 1, mid = (y0 + y1) / 2, amp = (y1 - y0) / 2 / 128;
    const xa = Math.max(0, fx(Song.song.offset)), xb = Math.min(w, fx(Song.song.offset + R.seconds * Song.FPS));
    if (xb <= xa) return;
    const bucketAt = (x: number) => Math.floor(((x - X0) / ppf - Song.song.offset) / Song.FPS * R.rate / sc.per);
    ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(xa, Math.round(mid), xb - xa, 1);
    ctx.fillStyle = WAVE;
    const px = 1 / d, line: number[] = [];
    for (let x = Math.ceil(xa * d) / d; x < xb; x += px) {
        const b0 = Math.max(0, bucketAt(x)), b1 = Math.min(sc.n, Math.max(b0 + 1, bucketAt(x + px)));
        if (b0 >= sc.n) break;
        let mn = 0, mx = 0;
        for (let b = b0; b < b1; b++) { if (lo[b] < mn) mn = lo[b]; if (hi[b] > mx) mx = hi[b]; }
        if (mn !== 0 || mx !== 0) ctx.fillRect(x, mid - mx * amp, px, Math.max(px, (mx - mn) * amp));
        line.push(x, y1 - vol(b0, b1) / 64 * (y1 - y0));
    }
    ctx.strokeStyle = VOL; ctx.lineWidth = 1.25; ctx.lineJoin = 'round'; ctx.beginPath();
    for (let i = 0; i < line.length; i += 2) {
        if (i === 0) ctx.moveTo(line[0], line[1]);
        else { if (line[i + 1] !== line[i - 1]) ctx.lineTo(line[i], line[i - 1]); ctx.lineTo(line[i], line[i + 1]); }
    }
    if (line.length) ctx.lineTo(xb, line[line.length - 1]);
    ctx.stroke(); ctx.lineWidth = 1;
}

/** Where a tall lane's waveform and volume curve are drawn (volume 0 at y1, 64 at y0). */
const bodyOf = (top: number) => ({ y0: top + NOTES_H + 2, y1: top + TALL - FX_H - 2 });

/**
 * The volume curve's points: a yellow dot at each row with a volume command, a grey mark on the curve at each row
 * that holds another effect (locked: it can't take a volume command). Left out where rows are too close to tell apart.
 */
function drawVolumePoints(ctx: CanvasRenderingContext2D, ch: number, y0: number, y1: number, fx: Fx, end: number): void {
    const R = Song.song.render, mod = Song.song.mod;
    if (!R || !mod) return;
    const n = R.visitSec.length, vol = R.scope.vol[ch];
    for (let i = Math.max(0, visitAt(R, Song.secOf(0))); i < n; i++) {
        const f = Song.song.offset + R.visitSec[i] * Song.FPS;
        if (f > end) break;
        if (f < 0) continue;
        const x = fx(f), gap = i + 1 < n ? fx(Song.song.offset + R.visitSec[i + 1] * Song.FPS) - x : 99;
        const cell = mod.patterns[mod.orders[R.visitOrder[i]]][R.visitRow[i] * 4 + ch];
        if (cell.effect === 0xC) {
            if (gap < 4.5) continue;
            const y = y1 - Math.min(64, cell.param) / 64 * (y1 - y0);
            ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fillStyle = VOL; ctx.fill();
            ctx.strokeStyle = '#1d1503'; ctx.lineWidth = 1; ctx.stroke();
        } else if ((cell.effect || cell.param) && gap >= 6) {
            const b = Math.min(R.scope.n - 1, Math.floor(R.visitSec[i] * R.rate / R.scope.per) + 1);
            const y = y1 - vol[b] / 64 * (y1 - y0);
            ctx.fillStyle = '#191c24'; ctx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 4, 4);
            ctx.strokeStyle = '#8c93a6'; ctx.lineWidth = 1; ctx.strokeRect(Math.round(x) - 1.5, Math.round(y) - 1.5, 3, 3);
        }
    }
}

/** A tall MOD channel: notes on top, the waveform and its volume curve in the middle, effects at the bottom. */
function drawTallLane(ctx: CanvasRenderingContext2D, ch: number, y0: number, fx: Fx, ppf: number, end: number, w: number, C: Look): void {
    const R = Song.song.render;
    if (!R) return;
    const v = R.scope.vol[ch];
    const body = bodyOf(y0);
    drawScope(ctx, R.scope.min[ch], R.scope.max[ch], b0 => v[b0], body.y0, body.y1, fx, ppf, w);
    drawVolumePoints(ctx, ch, body.y0, body.y1, fx, end);
    drawNotes(ctx, ch, y0 + NOTES_H / 2 + 1, 8, fx, ppf, end, C);
    drawEffects(ctx, ch, y0 + TALL - FX_H / 2 - 1, fx, end, C);
}

/** The MOD root track: a bar for the whole song, dragged to move it on the timeline. Tall (and collapsed): the mix on it. */
function drawBar(ctx: CanvasRenderingContext2D, y0: number, h: number, fx: Fx, ppf: number, w: number): void {
    const R = Song.song.render;
    if (!R) return;
    const x0 = Math.max(0, fx(Song.song.offset)), x1 = Math.min(w, fx(Song.song.offset + R.seconds * Song.FPS));
    if (x1 <= x0) return;
    ctx.fillStyle = h > ROW ? '#152438' : '#1a3250'; ctx.fillRect(Math.round(x0), y0 + 4, Math.round(x1 - x0), h - 9);
    if (h <= ROW) return;
    // overall volume: the loudest channel that sounds
    const sc = R.scope;
    const loudest = (b0: number, b1: number) => {
        let m = 0;
        for (let b = b0; b < b1; b++) for (let k = 0; k < 4; k++) if ((sc.min[k][b] || sc.max[k][b]) && sc.vol[k][b] > m) m = sc.vol[k][b];
        return m;
    };
    drawScope(ctx, sc.mixMin, sc.mixMax, loudest, y0 + 8, y0 + h - 9, fx, ppf, w);
}

/** A grey line through the MOD tracks at every pattern start, so it is easy to see where a pattern ends. */
function drawPatternStarts(ctx: CanvasRenderingContext2D, y0: number, y1: number, fx: Fx, end: number): void {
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
    /** While the volume curve is drawn: the value at the mouse (redraw: draw again though nothing else changed). */
    const tip = useRef<{ x: number; y: number; text: string; redraw: boolean } | null>(null);
    const rowsRef = useRef(rows); rowsRef.current = rows;

    // draw: the tracks into a hidden canvas on every change (they do not depend on time), then that picture
    // plus the time cursor whenever time moves
    useEffect(() => {
        const c = cv.current!, el = wrap.current!, still = document.createElement('canvas');
        let raf = 0, lastT = -1, lastV = -1, lastW = -1, lastD = -1;
        const C = { panel: cssVar('--panel'), line: cssVar('--line'), key: cssVar('--key'), fg: cssVar('--fg'), muted: cssVar('--muted'),
            play: '#1e88ff', band: '157,180,216', note: '#808080', mono: cssVar('--mono') };
        const drawStill = (w: number, h: number, d: number) => {
            const rs = rowsRef.current, ys = topsOf(rs), end = Eng.time.end;
            still.width = Math.round(w * d); still.height = Math.round(h * d);
            const ctx = still.getContext('2d')!;
            ctx.setTransform(d, 0, 0, d, 0, 0);
            const ppf = (w - 2 * X0) / Math.max(1, end);
            view.current = { w, ppf };
            const fx = (f: number) => X0 + f * ppf;
            ctx.fillStyle = C.panel; ctx.fillRect(0, 0, w, h);
            rs.forEach((r, i) => { ctx.fillStyle = i % 2 ? '#171a21' : C.panel; ctx.fillRect(0, ys[i], w, r.h); ctx.fillStyle = '#1d2029'; ctx.fillRect(0, ys[i] + r.h - 1, w, 1); });
            ctx.strokeStyle = 'rgba(255,255,255,.05)';                   // one line per second
            for (let f = 0; f <= end; f += Eng.FPS) { const x = Math.round(fx(f)) + .5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
            const stepF = Math.max(1, Math.ceil(1 / ppf));
            const diamond = (x: number, y: number, r: number, fill: string, stroke?: string) => {
                ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
                ctx.fillStyle = fill; ctx.fill();
                if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); ctx.lineWidth = 1; }
            };
            rs.forEach((r, i) => {
                const cy = ys[i] + r.h / 2;
                if (r.root) { drawBar(ctx, ys[i], r.h, fx, ppf, w); return; }
                if (r.lane !== undefined) {
                    if (r.h > ROW) drawTallLane(ctx, r.lane, ys[i], fx, ppf, end, w, C);
                    else drawNotes(ctx, r.lane, cy, 12, fx, ppf, end, C);
                    return;
                }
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
            if (root >= 0) drawPatternStarts(ctx, ys[root], h, fx, end);
        };
        const draw = () => {
            raf = requestAnimationFrame(draw);
            const w = el.clientWidth, t = Eng.time.t, v = Eng.getVersion(), d = window.devicePixelRatio || 1;
            if (t === lastT && v === lastV && w === lastW && d === lastD && !tip.current?.redraw) return;
            if (tip.current) tip.current.redraw = false;
            const rs = rowsRef.current, h = Math.max(topsOf(rs)[rs.length], ROW);
            if (v !== lastV || w !== lastW || d !== lastD) drawStill(w, h, d);
            lastT = t; lastV = v; lastW = w; lastD = d;
            if (c.width !== still.width || c.height !== still.height) { c.width = still.width; c.height = still.height; c.style.width = w + 'px'; c.style.height = h + 'px'; }
            const ctx = c.getContext('2d')!;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(still, 0, 0);
            ctx.setTransform(d, 0, 0, d, 0, 0);
            const px = Math.round(X0 + t * view.current.ppf) + .5;          // time cursor, in line with the scrubber
            ctx.strokeStyle = C.play; ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
            const tp = tip.current;
            if (tp) {                                                        // the value at the mouse
                ctx.font = '10px ' + C.mono; ctx.textBaseline = 'middle';
                const tw = ctx.measureText(tp.text).width + 8, tx = Math.min(w - tw - 2, tp.x + 10), ty = Math.max(9, tp.y - 14);
                ctx.fillStyle = 'rgba(11,13,18,.92)'; ctx.fillRect(tx, ty - 8, tw, 16);
                ctx.fillStyle = C.fg; ctx.fillText(tp.text, tx + 4, ty + 0.5);
            }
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
    const tops = topsOf(rows);
    const rowAt = (y: number): Row | undefined => rows.find((_, i) => y >= tops[i] && y < tops[i + 1]);
    const hitKey = (r: Row | undefined, x: number) => r?.tr?.keys.find(k => Math.abs(X0 + k.t * view.current.ppf - x) <= KEY_HIT);
    const drag = useRef<{ tr: Track<unknown>; t: number } | null>(null);
    const songDrag = useRef<{ x: number; offset: number } | null>(null);
    const volDrag = useRef<{ ch: number; top: number; visit: number; vol: number } | null>(null);
    /** A point in a tall channel's body: the channel, the row (visit) under x and the volume at y. */
    const volAt = (x: number, y: number, into?: { ch: number; top: number }) => {
        const R = Song.song.render;
        if (!R) return null;
        let ch = into?.ch ?? -1, top = into?.top ?? 0;
        if (!into) {
            const i = rows.findIndex((_, k) => y >= tops[k] && y < tops[k + 1]), r = rows[i];
            if (!r || r.lane === undefined || r.h <= ROW) return null;
            ch = r.lane; top = tops[i];
        }
        const b = bodyOf(top);
        if (!into && (y < b.y0 - 3 || y > b.y1 + 3)) return null;
        const visit = visitAt(R, Song.secOf((x - X0) / view.current.ppf));
        if (visit < 0 || Song.secOf((x - X0) / view.current.ppf) >= R.seconds) return null;
        return { ch, top, visit, vol: Math.max(0, Math.min(64, Math.round((b.y1 - y) / (b.y1 - b.y0) * 64))) };
    };
    const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
    /** Writes the stroke from its last point to this one (every row in between, so a fast drag leaves no gaps). */
    const strokeTo = (x: number, y: number) => {
        const d = volDrag.current!, p = volAt(x, y, d);
        if (!p) return;
        Eng.strokeVolume(d.ch, d.visit, d.vol, p.visit, p.vol);
        d.visit = p.visit; d.vol = p.vol;
        const c = Eng.cellOfVisit(p.visit, d.ch)?.cell;
        tip.current = { x, y, text: c && !Eng.volumeFree(c) ? 'locked: row has ' + c.effect.toString(16).toUpperCase() + hex2(c.param) : 'C' + hex2(p.vol) + ' · ' + p.vol, redraw: true };
    };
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
        const vp = volAt(x, y);
        if (vp && Eng.canEditSong()) {                       // draw the volume curve
            Eng.selectKey(null);
            Eng.beginStroke();
            volDrag.current = { ...vp };
            strokeTo(x, y);
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
        }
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
        if (volDrag.current) { const { x, y } = local(e); strokeTo(x, y); return; }
        const sd = songDrag.current;
        if (sd) {                                            // whole frames, kept within reach of the timeline
            const R = Song.song.render!, { x } = local(e);
            const f = sd.offset + Math.round((x - sd.x) / view.current.ppf);
            Eng.setSongOffset(Math.max(1 - Math.round(R.seconds * Song.FPS), Math.min(Eng.time.end, f)) / Song.FPS);
            return;
        }
        const d = drag.current;
        if (!d) {
            const { x, y } = local(e), vp = Eng.canEditSong() ? volAt(x, y) : null, c = vp && Eng.cellOfVisit(vp.visit, vp.ch)?.cell;
            cv.current!.style.cursor = vp ? (c && !Eng.volumeFree(c) ? 'not-allowed' : 'crosshair') : onBar(rowAt(y), x) && !Eng.mode.asm ? 'grab' : '';
            return;
        }
        const to = toFrame(local(e).x);
        if (to !== d.t && Eng.retimeKey(d.tr, d.t, to)) d.t = to;
    };
    const onUp = () => {
        drag.current = null;
        if (volDrag.current) { volDrag.current = null; Eng.endStroke(); tip.current = null; Eng.changed(); }
        if (songDrag.current) { songDrag.current = null; cv.current!.style.cursor = 'grab'; }
    };
    const onDbl = (e: React.MouseEvent) => {
        const { x, y } = local(e), r = rowAt(y);
        if (!r?.tr || hitKey(r, x)) return;
        Eng.addKeyAt(r.tr, toFrame(x));
    };
    const onMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        const { x, y } = local(e), r = rowAt(y), k = hitKey(r, x), tr = r?.tr;
        const vp = Eng.canEditSong() ? volAt(x, y) : null, vc = vp && Eng.cellOfVisit(vp.visit, vp.ch)?.cell;
        if (vp && vc && vc.effect === 0xC) {                 // a volume point
            openMenu(e.clientX, e.clientY, [{ label: `Remove volume point (C${hex2(vc.param)})`, onSelect: () => Eng.clearRowVolume(vp.visit, vp.ch) }]);
            return;
        }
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
        <div className={'tracks' + (Eng.ui.songTall && Eng.ui.songOpen && Song.song.render ? ' tall' : '')}>
            <div className="track-names">
                {rows.map(r => r.root
                    ? <div key="root" className="track-name root" style={{ height: r.h }}>
                        <span className="arrow" onClick={() => Eng.toggleSongOpen()}>{Eng.ui.songOpen ? '▼' : '▶'}</span>
                        <span className="name" title="Double-click to open or close" onDoubleClick={() => Eng.toggleSongOpen()}>{r.label}</span>
                        <button className={'tall-btn' + (Eng.ui.songTall ? ' on' : '')} onClick={() => Eng.toggleSongTall()}
                            title="Tall tracks: the waveform, the volume curve (yellow) and the effects (yellow: volume, blue: pitch, green: sample, orange: song flow). Paused: drag in a channel to draw its volume, right-click a point to remove it.">
                            <svg viewBox="0 0 16 12" width="16" height="12"><path d="M1 6h1.5M4 3v6M6.5 1v10M9 4v4M11.5 2v8M14 5v2" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" /></svg>
                        </button></div>
                    : <div key={r.label} className="track-name" style={{ height: r.h }}>{r.label}</div>)}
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
