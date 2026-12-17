/*
 * VPK1: the packed line-list stream (vectorplayer/tools/pack.mjs). The format
 * is described there; this decoder is the page's twin of the tool's own.
 * Out: per frame the closed outlines' edges as lines in plane coordinates.
 */
import type { Line } from './mask';
import { RY0 } from './mask';

export interface Vpk { frames: { lines: Line[]; ref: [] }[]; hold: number; bytes: number; vertices: number; rings: number; }

export function unpackVpk(b: Uint8Array): Vpk {
    if (b[0] !== 0x56 || b[1] !== 0x50 || b[2] !== 0x4b || b[3] !== 0x31) throw new Error('not a VPK1 file');
    let p = 8, vertices = 0, rings = 0;
    const rw = (): number => { const v = (b[p] << 8) | b[p + 1]; p += 2; return v; };
    const sb = (x: number): number => (x << 24) >> 24, sw = (x: number): number => (x << 16) >> 16;
    const n = (b[4] << 8) | b[5], hold = (b[6] << 8) | b[7], frames: Vpk['frames'] = [];
    for (let f = 0; f < n; f++) {
        const len = rw(), end = p + len, nr = b[p++], lines: Line[] = [];
        for (let r = 0; r < nr; r++) {
            let nv = b[p++];
            if (nv & 0x80) nv = ((nv & 0x7f) << 8) | b[p++];
            const x0 = rw(), y0 = b[p++] + RY0;
            let x = x0, y = y0;
            for (let i = 1; i < nv; i++) {
                const c = b[p++], px = x, py = y;
                if (c !== 0x88) { x += (c >> 4) - 8; y += (c & 15) - 8; }
                else if (b[p] !== 0x80) { x += sb(b[p]); y += sb(b[p + 1]); p += 2; }
                else { p++; x += sw(rw()); y += sw(rw()); }
                lines.push([px, py, x, y]);
            }
            lines.push([x, y, x0, y0]);                     // the ring closes back to its first vertex
            vertices += nv; rings++;
        }
        if (p !== end) throw new Error('frame ' + f + ': length mismatch');
        frames.push({ lines, ref: [] });
    }
    return { frames, hold, bytes: b.length, vertices, rings };
}
