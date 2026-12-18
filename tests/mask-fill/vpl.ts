/*
 * VPL2: the line-list stream the 68000 player (vectorplayer/asm/vplay.s) reads.
 *
 *   header   'VPL2', word frames, word hold (vertical blanks per frame)
 *   frame    box: byte first word, byte last word, byte first row, byte last row
 *            (an empty frame: first row 1, last row 0); the player clears and fills only boxes
 *            word rings, then per ring: word vertices, vertices x (word x, word y)
 *
 * A ring is a closed outline: its edges join the vertices in order and the
 * last back to the first. y is the row inside the 320 x 180 slot (plane row
 * - 38). The mask-lines JSON keeps every edge as its own line; consecutive
 * lines of an outline share their end points, so the rings come back by
 * chaining them.
 */
import type { Line } from './mask';
import { RY0 } from './mask';

export const CODE = 0x060000;                   // vplay.bin
export const VCTL = 0x064000;                   // control block
export const DATA = 0x080000;                   // the stream (CPU only: slow RAM on an A500)
export const SLOTBASE = 0x030000, SLOTBYTES = 40 * 180, ROWS = 180;
export const MAX_EDGES = 1100;                  // per frame: the player's list buffers

/** control block offsets (vplay.s VC_*) */
export const VC = {
    MAGIC: 0, CMD: 4, STATE: 6, SLOTS: 8, CPUMAX: 10, ARG: 12, DATA: 14, PLAYING: 18, HOLD: 20, FRAMES: 22,
    SHOWN: 32, RENDERED: 36, DROPS: 40, PDROPS: 48, PASSES: 52, VB: 60, DONE: 68, LAST: 70, RPASSES: 88,
    SHOWF: 30, LPH: 144, TIMES: 512, SBUF: 280, SBOX: 284, ROWS: 288, PACKED: 300, DECL: 316, LDECS: 324, FUSED: 330,
} as const;

/** A frame's box-sized buffer (rows box-words wide, from the box's first row) as a region grid (as readGrid). */
export function readBox(chip: Uint8Array, buf: number, box: number, rw: number, rh: number): Uint8Array {
    const fw = (box >>> 24) & 255, lw = (box >>> 16) & 255, fr = (box >>> 8) & 255, lr = box & 255;
    const g = new Uint8Array(rw * rh);
    if (lr < fr) return g;
    const s = (lw - fw + 1) * 2;
    for (let y = fr; y <= lr; y++) for (let x = fw * 16; x < (lw + 1) * 16 && x < rw; x++) {
        const bx = x - fw * 16;
        g[y * rw + x] = (chip[buf + (y - fr) * s + (bx >> 3)] >> (7 - (bx & 7))) & 1;
    }
    return g;
}

export type Ring = [number, number][];

/** The closed outlines of one frame's line list (slot rows: y - 38). Throws if a line does not chain. */
export function rings(lines: Line[]): Ring[] {
    const out: Ring[] = [];
    let v: Ring = [];
    for (const l of lines) {
        const a: [number, number] = [l[0], l[1] - RY0], b: [number, number] = [l[2], l[3] - RY0];
        if (v.length === 0) v.push(a);
        else if (v[v.length - 1][0] !== a[0] || v[v.length - 1][1] !== a[1]) throw new Error('a line does not continue the outline before it');
        if (b[0] === v[0][0] && b[1] === v[0][1]) { if (v.length >= 2) out.push(v); v = []; }
        else v.push(b);
    }
    if (v.length) throw new Error('an outline is not closed');
    for (const r of out) for (const [x, y] of r) if (x < 0 || x > 319 || y < 0 || y >= ROWS) throw new Error('a vertex is outside the 320x180 frame');
    return out;
}

export interface Vpl { bytes: Uint8Array; frames: number; edges: number; maxEdges: number; rings: number; }

export function toVpl(frames: { lines: Line[] }[], hold: number): Vpl {
    const words: number[] = [0x5650, 0x4c32, frames.length, hold];
    let edges = 0, maxEdges = 0, nr = 0;
    frames.forEach((f, i) => {
        let rs: Ring[];
        try { rs = rings(f.lines); } catch (e) { throw new Error('frame ' + i + ': ' + (e as Error).message); }
        const n = rs.reduce((a, r) => a + r.length, 0);
        if (n > MAX_EDGES) throw new Error('frame ' + i + ': ' + n + ' edges, the player takes ' + MAX_EDGES);
        edges += n; maxEdges = Math.max(maxEdges, n); nr += rs.length;
        let x0 = 320, x1 = -1, y0 = ROWS, y1 = -1;
        for (const r of rs) for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        if (x1 < 0) words.push(0x0000, 0x0100);                       // empty: first row 1, last row 0
        else words.push(((x0 >> 4) << 8) | (x1 >> 4), (y0 << 8) | y1);
        words.push(rs.length);
        for (const r of rs) { words.push(r.length); for (const [x, y] of r) words.push(x, y); }
    });
    const bytes = new Uint8Array(words.length * 2);
    words.forEach((w, i) => { bytes[2 * i] = (w >> 8) & 255; bytes[2 * i + 1] = w & 255; });
    return { bytes, frames: frames.length, edges, maxEdges, rings: nr };
}

/** How the player splits a frame's edges for a CPUMAX setting (vplay.s prepass). */
export function classify(lines: Line[], cpumax: number): { blit: number; cpu: number; dots: number; cpuRows: number } {
    let blit = 0, cpu = 0, dots = 0, cpuRows = 0;
    for (const l of lines) {
        const dy = Math.abs(l[3] - l[1]), adx = Math.abs(l[2] - l[0]);
        if (dy === 0) continue;
        if (dy <= cpumax && dy === 1) dots++;
        else if (dy <= cpumax && adx < dy) { cpu++; cpuRows += dy; }
        else blit++;
    }
    return { blit, cpu, dots, cpuRows };
}
