/*
 * A scrolling, Y-scaled and skewed playfield (the TS level of asm.scroll_frame, the 68000
 * routine in amigo/asm/scroller.s). The picture is a bitmap of any size; per frame it gets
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
 * The per-line maths is 16.16 fixed point (see fixed()), the same numbers as the 68000 routine
 * (asm.scroll_frame in amigo/asm/scroller.s): close to the paint drawing (pdoc.composite), which
 * uses floats: a line may differ by one row or column there.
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

// --- fixed point: the numbers the 68000 uses (asm.scroll_frame), and so the truth ---
/** The ranges the state is clamped to: they keep every product inside 32 bits. */
export const LIMITS = { x: 1024, y: 512, syMin: 10, syMax: 1000, skew: 85, h: 512 } as const;
/** tan of -85..85 degrees in 16.16 (data: the asm gets the same table). */
export const TAN_TABLE: readonly number[] = Array.from({ length: 2 * LIMITS.skew + 1 }, (_, i) => Math.round(Math.tan((i - LIMITS.skew) * Math.PI / 180) * 65536));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
/**
 * A frame's per-line steppers, as the asm computes them once per frame:
 *   inv   = floor(100 * 65536 / sy)          bitmap rows per screen line, 16.16
 *   k     = tan(skew), 16.16 (table)        columns per line
 *   n     = 1 - 2y - h                      twice the first line's distance from the centre, + 1
 *   row0  = floor(n * inv / 2) + h * 32768  the bitmap row of line 0, 16.16
 *   col0  = 32768 - floor(n * k / 2)        its first column + x, 16.16 (plus .5 for rounding)
 * line L: row = floor((row0 + L inv) / 65536), col = floor((col0 - L k) / 65536) - x.
 * null: invisible (sy is clamped to its limits, so a squashed picture still shows).
 */
export interface Fixed { x: number; inv: number; k: number; row0: number; col0: number; }
export function fixed(s: ScrollState, h: number): Fixed | null {
    if (!s.vis || s.sy <= 0) return null;
    const x = clamp(s.x, -LIMITS.x, LIMITS.x), y = clamp(s.y, -LIMITS.y, LIMITS.y), sy = clamp(s.sy, LIMITS.syMin, LIMITS.syMax);
    const inv = Math.floor(6553600 / sy), k = TAN_TABLE[clamp(s.skew, -LIMITS.skew, LIMITS.skew) + LIMITS.skew], n = 1 - 2 * y - h;
    return { x, inv, k, row0: Math.floor(n * inv / 2) + h * 32768, col0: 32768 - Math.floor(n * k / 2) };
}
/** The bitmap row and the first bitmap column shown on each screen line (row -1 / -2: the line is above / below the picture, or it is off). */
export function lineSources(s: ScrollState, w: number, h: number): { row: number; col: number }[] {
    const f = fixed(s, h), out: { row: number; col: number }[] = [];
    for (let L = 0; L < PIC_H; L++) {
        if (!f) { out.push({ row: -1, col: 0 }); continue; }
        const row = Math.floor((f.row0 + L * f.inv) / 65536);
        out.push(row < 0 || row >= h ? { row: row < 0 ? -1 : -2, col: 0 } : { row, col: Math.floor((f.col0 - L * f.k) / 65536) - f.x });
    }
    return out;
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
    if (!fixed(s, lay.h)) return { top: [[REG.DDFSTRT, DDFSTRT_SCROLL], [REG.BPLCON0, 0x200]], lines: [] };     // off: no planes, nothing to point at
    // per line: the buffer offset its fetch starts at, and its fine scroll
    const at: number[] = [], fine: number[] = [];
    for (const src of lineSources(s, lay.w, lay.h)) {
        const row = src.row === -1 ? 0 : src.row === -2 ? lay.rows - 1 : src.row + 1;
        const X = src.row < 0 ? lay.padL : src.col + lay.padL;                  // the buffer column at the screen's left edge
        const word = ((X + 15) >> 4) - 1;                                        // the first word fetched: one before the window
        at.push(row * lay.rowBytes + word * 2);
        fine.push((16 - (X & 15)) & 15);
    }
    const ptr = (p: number) => base + p * lay.planeBytes;
    const top: [number, number][] = [[REG.DDFSTRT, DDFSTRT_SCROLL], [REG.BPLCON0, (lay.planes << 12) | 0x200]];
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

/** The frame's copper words, as asm.scroll_frame writes them (and writeSpriteFrame adds them): top moves, then per line a wait and its moves. */
export function scrollWords(f: ReturnType<typeof scrollFrame>): number[] {
    const w: number[] = [];
    for (const [r, v] of f.top) w.push(r & 0x1FE, v & 0xFFFF);
    let wrapped = false;
    for (const l of f.lines) {
        const line = 0x2C + l.y;
        if (line > 255 && !wrapped) { w.push(0xFFDF, 0xFFFE); wrapped = true; }
        w.push(((line & 0xFF) << 8) | 0x07, 0xFFFE);
        for (const [r, v] of l.moves) w.push(r & 0x1FE, v & 0xFFFF);
    }
    return w;
}
/**
 * Data for asm.scroll_frame: per buffer row, its offset - 2 (the fetch starts one word before the line's first
 * word; the asm adds that word's bytes). It looks rows up instead of multiplying.
 */
export const rowOffsets = (lay: ScrollLayout): number[] => Array.from({ length: lay.rows }, (_, r) => r * lay.rowBytes - 2);
