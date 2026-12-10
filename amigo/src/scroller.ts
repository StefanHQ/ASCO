/*
 * A scrolling, Y-scaled and skewed playfield (js.* level: the TS twin of a 68000
 * routine still to write). The picture is a bitmap of any size; per frame it gets
 * a position (x, y: its top left on the screen), a Y scale (%), a skew (degrees:
 * each line shifted sideways, about the picture's centre) and on / off. The
 * hardware does all of it with no CPU drawing:
 *   position   the plane pointers (whole words and lines) + BPLCON1 (0-15 pixels)
 *   Y scale    the modulo per line: the next line skips or repeats bitmap rows
 *   skew       BPLCON1 and the modulo per line: each line starts at its own column
 *   on / off   BPLCON0's plane count
 * The copper does the per-line work, and writes only what changes from the line
 * before (a still picture costs a few writes a frame).
 * Fetch: DDFSTRT $30 (one word before the display window, for the fine scroll),
 * 21 words a line. That fetch slot is the one sprite 7 would use: no sprite 7.
 * Buffer: the bitmap with blank columns either side (so every line's 21 words lie
 * inside it) and one blank row above and below it (lines off the picture show
 * that); the planes one after the other.
 * The same per-line maths as the paint document's drawing (pdoc.composite):
 * screen line L shows bitmap row floor((L + .5 - cy) / sy + h / 2) from column
 * floor(.5 - x - tan(skew) * (L + .5 - cy)), cy = y + h / 2.
 */
import { REG, PIC_H } from './amigo';

export const SCROLL_BASE = 0x010000, SCROLL_END = 0x030000;   // PF1 + PF2: 128 KB of chip RAM
export const FETCH_WORDS = 21, FETCH_BYTES = FETCH_WORDS * 2;
export const DDFSTRT_SCROLL = 0x0030, DDFSTRT_PLAIN = 0x0038;

export interface ScrollState { x: number; y: number; sy: number; skew: number; vis: boolean; }
export interface ScrollLayout {
    w: number; h: number; planes: number;
    padL: number;            // blank columns left of the bitmap (a multiple of 16)
    rowBytes: number;        // bytes per buffer row
    rows: number;            // buffer rows: a blank one, the bitmap's h, a blank one
    planeBytes: number;
    bytes: number;           // all planes
}

/** The bitmap row and the first bitmap column shown on screen line L, or row -1 when the line is off the picture. */
export function lineSource(s: ScrollState, w: number, h: number, L: number): { row: number; col: number } {
    if (!s.vis || s.sy <= 0) return { row: -1, col: 0 };
    const k = Math.tan(Math.max(-85, Math.min(85, s.skew)) * Math.PI / 180), dy = L + .5 - (s.y + h / 2);
    const row = Math.floor(dy / (s.sy / 100) + h / 2);
    if (row < 0 || row >= h) return { row: -1, col: 0 };
    return { row, col: Math.floor(.5 - s.x - k * dy) };
}

/** The buffer for a bitmap whose lines start between columns colMin and colMax (from lineSource, over the whole animation). */
export function scrollLayout(w: number, h: number, planes: number, colMin: number, colMax: number): ScrollLayout {
    const padL = Math.ceil(Math.max(0, 1 - colMin) / 16) * 16;                   // every line's first word inside the buffer
    const lastWord = ((colMax + padL + 15) >> 4) - 1 + FETCH_WORDS;              // and its last
    const words = Math.max(lastWord, (padL + w + 15) >> 4);
    const rowBytes = words * 2, rows = h + 2, planeBytes = rowBytes * rows;
    return { w, h, planes, padL, rowBytes, rows, planeBytes, bytes: planeBytes * planes };
}

/** The buffer's pixels: the bitmap (one colour index per pixel) in its place, blank around it; feed to c2p as rows x rowBytes * 8. */
export function scrollChunky(lay: ScrollLayout, px: Uint8Array): Uint8Array {
    const W = lay.rowBytes * 8, out = new Uint8Array(W * lay.rows);
    for (let y = 0; y < lay.h; y++) out.set(px.subarray(y * lay.w, y * lay.w + lay.w), (y + 1) * W + lay.padL);
    return out;
}

/**
 * One frame: the writes at the top of the frame (plane pointers, fetch start, BPLCON0, the first line's scroll and
 * modulo) and the writes at the start of each later line where the scroll or modulo changes.
 */
export function scrollFrame(lay: ScrollLayout, base: number, s: ScrollState): { top: [number, number][]; lines: { y: number; moves: [number, number][] }[] } {
    // per line: the buffer offset its fetch starts at, and its fine scroll
    const at: number[] = [], fine: number[] = [];
    for (let L = 0; L < PIC_H; L++) {
        const src = lineSource(s, lay.w, lay.h, L), row = src.row < 0 ? (L < s.y + lay.h / 2 ? 0 : lay.rows - 1) : src.row + 1;
        const X = src.row < 0 ? lay.padL : src.col + lay.padL;                  // the buffer column at the screen's left edge
        const word = ((X + 15) >> 4) - 1;                                        // the first word fetched: one before the window
        at.push(row * lay.rowBytes + word * 2);
        fine.push((16 - (X & 15)) & 15);
    }
    const ptr = (p: number) => base + p * lay.planeBytes;
    const top: [number, number][] = [[REG.DDFSTRT, DDFSTRT_SCROLL], [REG.BPLCON0, ((s.vis && s.sy > 0 ? lay.planes : 0) << 12) | 0x200]];
    for (let p = 0; p < lay.planes; p++) top.push([REG.BPL1PTH + p * 4, (ptr(p) + at[0]) >>> 16], [REG.BPL1PTH + p * 4 + 2, (ptr(p) + at[0]) & 0xFFFF]);
    const mod = (L: number) => at[L + 1] - at[L] - FETCH_BYTES;
    const lines: { y: number; moves: [number, number][] }[] = [];
    let curFine = -1, curMod = NaN;
    for (let L = 0; L < PIC_H; L++) {
        const moves: [number, number][] = [];
        const f = fine[L] | (fine[L] << 4);
        if (f !== curFine) { moves.push([REG.BPLCON1, f]); curFine = f; }
        if (L < PIC_H - 1) {
            const m = mod(L);
            if (m < -32768 || m > 32767) {
                // a jump the 16-bit modulo can't make: point the planes at the next line directly (at its start, before its fetch)
                const n = at[L + 1];
                lines.push({ y: L + 1, moves: Array.from({ length: lay.planes }, (_, p) => [[REG.BPL1PTH + p * 4, (ptr(p) + n) >>> 16], [REG.BPL1PTH + p * 4 + 2, (ptr(p) + n) & 0xFFFF]] as [number, number][]).flat() });
            } else if (m !== curMod) { moves.push([REG.BPL1MOD, m & 0xFFFF], [REG.BPL2MOD, m & 0xFFFF]); curMod = m; }
        }
        if (moves.length) { if (L === 0) top.push(...moves); else lines.push({ y: L, moves }); }
    }
    // lines in order, the moves of one line together
    lines.sort((a, b) => a.y - b.y);
    const merged: { y: number; moves: [number, number][] }[] = [];
    for (const l of lines) { const last = merged[merged.length - 1]; if (last && last.y === l.y) last.moves.push(...l.moves); else merged.push({ y: l.y, moves: [...l.moves] }); }
    return { top, lines: merged };
}
