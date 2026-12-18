/*
 * VPK1 / VPK2: the packed line-list stream (vectorplayer/tools/pack.mjs). The
 * formats are described there; this decoder is the page's twin of the tool's own.
 * Out: per frame the closed outlines' edges as lines in plane coordinates.
 */
import type { Line } from './mask';
import { RY0 } from './mask';

export interface Vpk { frames: { lines: Line[]; ref: [] }[]; hold: number; bytes: number; vertices: number; rings: number; grid: number; mid: boolean; }

export function unpackVpk(b: Uint8Array): Vpk {
    if (b[0] !== 0x56 || b[1] !== 0x50 || b[2] !== 0x4b || (b[3] !== 0x31 && b[3] !== 0x32)) throw new Error('not a VPK1/VPK2 file');
    const v2 = b[3] === 0x32, g = v2 ? b[8] : 1, mid = v2 && (b[9] & 1) === 1, hasBox = v2 && (b[9] & 2) === 2;
    let p = v2 ? 10 : 8, vertices = 0, rings = 0;
    const rw = (): number => { const v = (b[p] << 8) | b[p + 1]; p += 2; return v; };
    const sb = (x: number): number => (x << 24) >> 24, sw = (x: number): number => (x << 16) >> 16;
    const n = (b[4] << 8) | b[5], hold = (b[6] << 8) | b[7], frames: Vpk['frames'] = [];
    for (let f = 0; f < n; f++) {
        const len = rw(), end = p + len;
        if (hasBox) p += 4;                             // the frame's box (the player uses it)
        const nr = b[p++], lines: Line[] = [];
        for (let r = 0; r < nr; r++) {
            let nv = b[p++];
            if (nv & 0x80) nv = ((nv & 0x7f) << 8) | b[p++];
            const x0 = rw(), y0 = b[p++];
            let x = x0, y = y0;
            const X = (v: number): number => v * g, Y = (v: number): number => v * g + RY0;
            for (let i = 1; i < nv; i++) {
                const c = b[p++], px = x, py = y;
                if (mid && c < 16) { const v = (c << 8) | b[p++]; x += (v >> 6) - 32; y += (v & 63) - 32; }
                else if (c !== 0x88) { x += (c >> 4) - 8; y += (c & 15) - 8; }
                else if (b[p] !== 0x80) { x += sb(b[p]); y += sb(b[p + 1]); p += 2; }
                else { p++; x += sw(rw()); y += sw(rw()); }
                lines.push([X(px), Y(py), X(x), Y(y)]);
            }
            lines.push([X(x), Y(y), X(x0), Y(y0)]);           // the ring closes back to its first vertex
            vertices += nv; rings++;
        }
        if (p !== end) throw new Error('frame ' + f + ': length mismatch');
        frames.push({ lines, ref: [] });
    }
    return { frames, hold, bytes: b.length, vertices, rings, grid: g, mid };
}
