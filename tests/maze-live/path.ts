/*
 * Maze live (test 10): a preset camera path, baked and packed for the 68000 to play back.
 *
 * Rays are two thirds of a frame's work and the source of its spikes, but they only depend on the pose. On a
 * path known ahead, the editor bakes each frame's span list with the integer twin (fixed.ts: exactly what
 * the asm would cast) and the 68000 only expands it: 1/z at the span ends is recomputed from the wall.
 *
 * Unpacked stream (big-endian, word aligned):
 *   header   frames.w, spacing.w, start px.w, py.w, angle.w          (10 bytes)
 *   frame    dpx.b, dpy.b, dangle.b (signed, from the last frame; 0 for frame 0), n.b,
 *            n spans: x0 << 7 | side << 6 | step << 5 | plane.w     (4 + 2n bytes)
 * A span ends where the next starts; the last ends at column 319.
 *
 * Packers: none; LZ4 (the standard block format: fast to unpack); LZG (our own bit-packed LZ in the style of
 * ZX0: a literal or a match per block, the match either from the last offset or a new one, lengths and the
 * offset's high byte as interlaced Elias gamma codes; smaller, a little slower to unpack; not file-compatible
 * with the zx0 tool). The 68000 unpackers are in fxtests/asm/mazeray.s.
 */
import { setMap, solid, walk, newStats, type Pose } from './maze';
import { mapBytes, quantise, buildSpansI, ANG, type QPose, type Tables } from './fixed';

export type Packer = 'none' | 'lz4' | 'lzg';
export const PACKERS: Packer[] = ['none', 'lz4', 'lzg'];

/** A walk at the page's speeds: forward 0.04 cells a frame, turning 0.035 rad a frame where a wall is
 *  ahead, and now and then for a look around. Deterministic (fixed seed per map). Uses the current map. */
export function walkPath(frames: number, mapIndex: number): QPose[] {
    const starts: Pose[] = [{ x: 1.5, y: 1.5, yaw: 0 }, { x: 7.5, y: 7.5, yaw: 0.4 }];
    let p = starts[mapIndex] ?? starts[0], turning = 0, seed = 5 + mapIndex;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
    const out: QPose[] = [];
    for (let f = 0; f < frames; f++) {
        const ahead = (d: number, a: number): boolean => !solid(Math.floor(p.x + Math.cos(p.yaw + a) * d), Math.floor(p.y + Math.sin(p.yaw + a) * d));
        if (turning === 0 && !ahead(0.7, 0)) turning = ahead(1.0, Math.PI / 2) ? 1 : -1;
        if (turning !== 0 && ahead(1.2, 0)) turning = 0;
        if (turning === 0 && rnd() < 0.01) turning = rnd() < 0.5 ? 1 : -1;
        p = walk(p, turning === 0 ? 0.04 : 0.01, 0, turning * 0.035);
        out.push(quantise(p));
    }
    return out;
}

export interface Bake { poses: QPose[]; spacing: number; bytes: Uint8Array; rawBytes: number; spans: number }

/** The unpacked stream for a list of poses, and the size of the full span records it replaces
 *  (2 + 12 bytes a span, the asm's record) for comparison. */
export function bakePath(poses: QPose[], spacing: number, T: Tables, map: Uint8Array): Bake {
    const b: number[] = [];
    const w16 = (v: number): void => { b.push((v >> 8) & 255, v & 255); };
    w16(poses.length); w16(spacing); w16(poses[0].px); w16(poses[0].py); w16(poses[0].a);
    let prev = poses[0], raw = 0, spans = 0;
    for (const q of poses) {
        const dx = q.px - prev.px, dy = q.py - prev.py, da = ((q.a - prev.a + ANG / 2) & (ANG - 1)) - ANG / 2;
        if ([dx, dy, da].some((d) => d < -128 || d > 127)) throw new Error('path step too big for a byte');
        const recs = buildSpansI(q, spacing, T, map, newStats());
        if (recs.length > 255) throw new Error('more than 255 spans in a frame');
        b.push(dx & 255, dy & 255, da & 255, recs.length);
        for (const r of recs) w16((r.x0 << 7) | (r.side << 6) | ((r.step > 0 ? 1 : 0) << 5) | (r.plane & 31));
        raw += 2 + 12 * recs.length;
        spans += recs.length;
        prev = q;
    }
    return { poses, spacing, bytes: Uint8Array.from(b), rawBytes: raw, spans };
}

/** Bakes the built-in walk on map `mapIndex` (sets the map). */
export function bakeWalk(mapIndex: number, frames: number, spacing: number, T: Tables): Bake {
    setMap(mapIndex);
    return bakePath(walkPath(frames, mapIndex), spacing, T, mapBytes());
}

// --- LZ4, the standard block format -----------------------------------------------------------------------
const MINMATCH = 4;

/** LZ4 block: greedy, hash of 4 bytes with a chain over the whole input (it is small). */
export function lz4Pack(src: Uint8Array): Uint8Array {
    const n = src.length, out: number[] = [];
    const head = new Map<number, number[]>();
    const key = (i: number): number => src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24);
    const len = (v: number): void => { while (v >= 255) { out.push(255); v -= 255; } out.push(v); };
    let anchor = 0, i = 0;
    const lastMatchStart = n - 12, matchEnd = n - 5;      // the format's end rules
    while (i < lastMatchStart) {
        let best = 0, bestOff = 0;
        const chain = head.get(key(i));
        if (chain) {
            for (let k = chain.length - 1; k >= 0 && chain.length - k <= 64; k--) {
                const j = chain[k], off = i - j;
                if (off > 0xFFFF) break;
                let l = 0;
                while (i + l < matchEnd && src[j + l] === src[i + l]) l++;
                if (l > best) { best = l; bestOff = off; }
            }
        }
        (chain ?? head.set(key(i), []).get(key(i))!).push(i);
        if (best < MINMATCH) { i++; continue; }
        const lit = i - anchor, ml = best - MINMATCH;
        out.push((Math.min(lit, 15) << 4) | Math.min(ml, 15));
        if (lit >= 15) len(lit - 15);
        for (let k = anchor; k < i; k++) out.push(src[k]);
        out.push(bestOff & 255, bestOff >> 8);
        if (ml >= 15) len(ml - 15);
        for (let k = 1; k < best && i + k < lastMatchStart; k++) {    // let the chain see inside the match
            const c = head.get(key(i + k)); if (c) c.push(i + k); else head.set(key(i + k), [i + k]);
        }
        i += best;
        anchor = i;
    }
    const lit = n - anchor;                               // the last sequence: literals only
    out.push(Math.min(lit, 15) << 4);
    if (lit >= 15) len(lit - 15);
    for (let k = anchor; k < n; k++) out.push(src[k]);
    return Uint8Array.from(out);
}

/** LZ4 block decoder (the same steps as the 68000's unlz4). */
export function lz4Unpack(src: Uint8Array, size: number): Uint8Array {
    const out = new Uint8Array(size);
    let i = 0, o = 0;
    for (;;) {
        const tok = src[i++];
        let lit = tok >> 4;
        if (lit === 15) { let b; do { b = src[i++]; lit += b; } while (b === 255); }
        for (let k = 0; k < lit; k++) out[o++] = src[i++];
        if (i >= src.length) break;
        const off = src[i] | (src[i + 1] << 8); i += 2;
        let ml = tok & 15;
        if (ml === 15) { let b; do { b = src[i++]; ml += b; } while (b === 255); }
        ml += MINMATCH;
        for (let k = 0; k < ml; k++, o++) out[o] = out[o - off];
    }
    return out;
}

// --- LZG: bit-packed LZ in the style of ZX0 (our own format) -------------------------------------------------
/*
 * Bits are read most significant first from bit bytes that sit in the byte stream where the decoder first
 * needs them (literal bytes and offset low bytes go between). Blocks:
 *   literal              (first block: no flag)  Elias(n), n bytes
 *   match, last offset   flag 0 (only after a literal)  Elias(n)
 *   match, new offset    flag 1  Elias(hi + 1), lo byte, Elias(n - 1)      offset - 1 = hi * 256 + lo
 *   after a match        flag 0 = literal, 1 = match with a new offset
 *   end                  flag 1, Elias(256)
 * Elias(v), v >= 1, interlaced: for each bit after the leading 1, a 0 then the bit; then a 1.
 */
class BitWriter {
    out: number[] = [];
    private at = -1;
    private mask = 0;
    bit(b: number): void {
        if (this.mask === 0) { this.at = this.out.length; this.out.push(0); this.mask = 0x80; }
        if (b) this.out[this.at] |= this.mask;
        this.mask >>= 1;
    }
    byte(v: number): void { this.out.push(v & 255); }
    elias(v: number): void {
        const bits = v.toString(2);
        for (let k = 1; k < bits.length; k++) { this.bit(0); this.bit(bits.charCodeAt(k) - 48); }
        this.bit(1);
    }
}
const eliasBits = (v: number): number => 2 * Math.floor(Math.log2(v)) + 1;

export function lzgPack(src: Uint8Array): Uint8Array {
    const n = src.length, w = new BitWriter();
    const head = new Map<number, number[]>();
    const key = (i: number): number => src[i] | (src[i + 1] << 8);
    const seen = (i: number): void => { if (i + 1 < n) { const k = key(i), c = head.get(k); if (c) c.push(i); else head.set(k, [i]); } };
    const matchLen = (i: number, off: number): number => { let l = 0; while (i + l < n && src[i + l - off] === src[i + l]) l++; return l; };
    let i = 0, lastOff = 0, litStart = 0, first = true;
    const flushLiterals = (end: number): void => {       // pending literals as one block
        if (end <= litStart) return;
        if (!first) w.bit(0);                           // after a match: 0 = literal (the first block has no flag)
        first = false;
        w.elias(end - litStart);
        for (let k = litStart; k < end; k++) w.byte(src[k]);
    };
    while (i < n) {
        // the last offset is only reachable right after a literal block: with literals pending here
        const repLen = lastOff > 0 && i > litStart ? matchLen(i, lastOff) : 0;
        let best = 0, bestOff = 0;
        const chain = i + 1 < n ? head.get(key(i)) : undefined;
        if (chain) {
            for (let k = chain.length - 1; k >= 0 && chain.length - k <= 128; k--) {
                const off = i - chain[k];
                if (off > 65280) break;                 // (hi + 1 = 256 is the end mark)
                const l = matchLen(i, off);
                if (l > best || (l === best && off < bestOff)) { best = l; bestOff = off; }
            }
        }
        // bits saved against sending the bytes as literals
        const repGain = repLen > 0 ? repLen * 8 - (1 + eliasBits(repLen)) : -1;
        const newGain = best >= 2 ? best * 8 - (1 + eliasBits(Math.floor((bestOff - 1) / 256) + 1) + 8 + eliasBits(best - 1)) : -1;
        if (i === 0 || (repGain <= 0 && newGain <= 0)) { seen(i); i++; continue; }   // a literal byte
        const useRep = repGain >= newGain;
        const len = useRep ? repLen : best;
        flushLiterals(i);
        if (useRep) {
            w.bit(0);                                   // after a literal: 0 = the last offset
            w.elias(len);
        } else {
            w.bit(1);                                   // 1 = a new offset (after a literal or a match)
            w.elias(Math.floor((bestOff - 1) / 256) + 1);
            w.byte((bestOff - 1) & 255);
            w.elias(len - 1);
            lastOff = bestOff;
        }
        for (let k = 0; k < len; k++) seen(i + k);
        i += len;
        litStart = i;
    }
    flushLiterals(n);
    w.bit(1);
    w.elias(256);                                       // the end
    return Uint8Array.from(w.out);
}

/** LZG decoder (the same steps as the 68000's unlzg). */
export function lzgUnpack(src: Uint8Array, size: number): Uint8Array {
    const out = new Uint8Array(size);
    let i = 0, o = 0, cur = 0, mask = 0, lastOff = 0;
    const bit = (): number => { if (mask === 0) { cur = src[i++]; mask = 0x80; } const b = cur & mask ? 1 : 0; mask >>= 1; return b; };
    const elias = (): number => { let v = 1; while (!bit()) v = (v << 1) | bit(); return v; };
    const copy = (n: number, off: number): void => { for (let k = 0; k < n; k++, o++) out[o] = out[o - off]; };
    let state: 'lit' | 'afterLit' | 'afterMatch' = 'lit';
    for (;;) {
        if (state === 'lit') {
            const n = elias();
            for (let k = 0; k < n; k++) out[o++] = src[i++];
            state = 'afterLit';
            continue;
        }
        const f = bit();
        if (f === 0) {
            if (state === 'afterMatch') { state = 'lit'; continue; }
            copy(elias(), lastOff);                       // after a literal: the last offset
            state = 'afterMatch';
            continue;
        }
        const hi = elias();
        if (hi === 256) break;
        lastOff = (hi - 1) * 256 + src[i++] + 1;
        copy(elias() + 1, lastOff);
        state = 'afterMatch';
    }
    return out;
}

export function pack(p: Packer, src: Uint8Array): Uint8Array {
    return p === 'lz4' ? lz4Pack(src) : p === 'lzg' ? lzgPack(src) : src.slice();
}
export function unpack(p: Packer, src: Uint8Array, size: number): Uint8Array {
    return p === 'lz4' ? lz4Unpack(src, size) : p === 'lzg' ? lzgUnpack(src, size) : src.slice(0, size);
}
