/*
 * TVQ1: the tile stream (vectorplayer/tools/tilevq.mjs, the format is described
 * there). This is the page's decoder and player: it keeps what each of the two
 * bitplanes holds, and per frame builds one blit per tile that differs between
 * the back plane and the frame to show. The tiles come from the codebooks in
 * chip RAM (god mode: all of them, one 64 KB page each, written at load).
 *   16x16: A -> D copy, 3 writes a tile (APTL, DPTL, BLTSIZE).
 *   8x8:   cookie cut D = A.B + !A.C with A = a constant byte mask (BLTADAT),
 *          B = the tile (shifted by 8 for odd columns), 4 writes a tile.
 */
import type { Blit, VAmigaHook } from '../../amigo/src/amigo';
import { REG } from '../../amigo/src/amigo';

const R = {
    BPTH: 0x04C, BPTL: 0x04E, CPTH: 0x048, CPTL: 0x04A, APTH: 0x050, APTL: 0x052, DPTH: 0x054, DPTL: 0x056,
    CMOD: 0x060, BMOD: 0x062, AMOD: 0x064, DMOD: 0x066, ADAT: 0x074,
} as const;
const STRIDE = 40;

export interface Tvq {
    frames: number; hold: number; tile: number; cols: number; rows: number; top: number; book: number; chunk: number;
    books: Uint16Array[];                 // per chunk: the codebook as blitter words (16x16: 16 a tile; 8x8: 8, pixels in the high byte)
    changes: Int32Array[];                // per frame: pairs (tile position, codebook index)
    bytes: number; bookBytes: number; changedAvg: number; changedMax: number;
}

export function unpackTvq(b: Uint8Array): Tvq {
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'TVQ1') throw new Error('not a TVQ1 file');
    let p = 4;
    const rw = (): number => { const v = (b[p] << 8) | b[p + 1]; p += 2; return v; };
    const frames = rw(), hold = rw(), tile = b[p], cols = b[p + 1], rows = b[p + 2]; p += 4;
    const top = rw(), book = rw(), chunk = rw();
    const nt = cols * rows, wpt = tile === 16 ? 16 : 8, books: Uint16Array[] = [], changes: Int32Array[] = [];
    let bookBytes = 0, sum = 0, max = 0;
    for (let f = 0; f < frames; f++) {
        if (f % chunk === 0) {
            const at = p, bk = new Uint16Array(book * wpt);
            for (let i = 0; i < book * wpt; i++) bk[i] = tile === 16 ? rw() : b[p++] << 8;
            books.push(bk); bookBytes += p - at;
        }
        const len = rw(), end = p + len, bits = b.subarray(p, p + ((nt + 7) >> 3));
        p += (nt + 7) >> 3;
        const ch: number[] = [];
        for (let i = 0; i < nt; i++) if (bits[i >> 3] & (0x80 >> (i & 7))) ch.push(i, book <= 256 ? b[p++] : rw());
        if (p !== end) throw new Error('frame ' + f + ': length mismatch');
        changes.push(Int32Array.from(ch));
        sum += ch.length / 2; max = Math.max(max, ch.length / 2);
    }
    return { frames, hold, tile, cols, rows, top, book, chunk, books, changes, bytes: b.length, bookBytes, changedAvg: sum / frames, changedMax: max };
}

export function tvqBudget(name: string, v: Tvq): string {
    const secs = v.frames * v.hold / 50, nt = v.cols * v.rows;
    return [name + ' (tiles TVQ1)', 'frames      ' + v.frames + ' @ ' + (50 / v.hold).toFixed(1) + ' fps (' + secs.toFixed(1) + ' s)',
        'tiles       ' + v.tile + 'x' + v.tile + ', ' + v.cols + ' x ' + v.rows + ' = ' + nt,
        'codebook    ' + v.book + ' tiles per ' + v.chunk + ' frames (' + v.books.length + ' x ' + (v.book * v.tile * v.tile / 8 / 1024).toFixed(1) + ' KB)',
        'changed     avg ' + v.changedAvg.toFixed(0) + '  max ' + v.changedMax + ' tiles a frame',
        'size        ' + (v.bytes / 1024).toFixed(1) + ' KB (codebooks ' + (v.bookBytes / 1024).toFixed(1) + ' KB)',
        'per second  ' + (v.bytes / secs / 1024).toFixed(1) + ' KB/s'].join('\n');
}

/** Playback state: the tiles of the frame being shown, and what each bitplane holds. */
export class TvqPlayer {
    private want: Int32Array;             // per tile: chunk * book + index (-1 = empty)
    private plane: Int32Array[];          // per bitplane, the same for what it holds
    private at = -1;                      // frame decoded into want
    constructor(public v: Tvq, private bookBase: number, private planes: readonly number[]) {
        if (v.books.length > 20) throw new Error('more than 20 codebooks: too long for this page');
        const nt = v.cols * v.rows;
        this.want = new Int32Array(nt).fill(-1);
        this.plane = planes.map(() => new Int32Array(nt).fill(-1));
    }
    /** planes were cleared (the page's setup): forget what they hold */
    reset(): void { for (const p of this.plane) p.fill(-1); this.at = -1; this.want.fill(-1); }
    private patternSame(a: number, b: number): boolean {
        if (a === b) return true;
        const w = this.v.tile === 16 ? 16 : 8, pa = this.word(a), pb = this.word(b);
        if (!pa || !pb) {                                   // -1: an all-zero tile
            const q = pa ?? pb; if (!q) return true;
            for (let i = 0; i < w; i++) if (q[0][q[1] + i]) return false;
            return true;
        }
        for (let i = 0; i < w; i++) if (pa[0][pa[1] + i] !== pb[0][pb[1] + i]) return false;
        return true;
    }
    private word(k: number): [Uint16Array, number] | null {
        if (k < 0) return null;
        const w = this.v.tile === 16 ? 16 : 8;
        return [this.v.books[Math.floor(k / this.v.book)], (k % this.v.book) * w];
    }
    /** god mode: every codebook into chip RAM, one 64 KB page each, with a zero tile after it */
    upload(E: VAmigaHook): void {
        const w = this.v.tile === 16 ? 16 : 8;
        this.v.books.forEach((bk, c) => E.writeWords(this.bookBase + c * 0x10000, [...bk, ...new Array(w).fill(0)]));
    }
    /** decode up to frame f (sequential; a jump back restarts from frame 0) */
    seek(f: number): void {
        if (f < this.at) { this.at = -1; this.want.fill(-1); }
        while (this.at < f) {
            this.at++;
            const c = Math.floor(this.at / this.v.chunk);
            const ch = this.v.changes[this.at];
            for (let i = 0; i < ch.length; i += 2) this.want[ch[i]] = c * this.v.book + ch[i + 1];
        }
    }
    /** blits that turn bitplane `pi` into the decoded frame (and the model of that plane is updated) */
    blits(pi: number, max: number): { blits: Blit[]; tiles: number; cut: boolean } {
        const v = this.v, P = this.plane[pi], base = this.planes[pi], nt = v.cols * v.rows, w = v.tile === 16 ? 16 : 8;
        const todo: number[] = [];
        for (let i = 0; i < nt; i++) if (!this.patternSame(P[i], this.want[i])) todo.push(i);
        const cut = todo.length > max;
        if (cut) todo.length = max;
        const out: Blit[] = [];
        if (!todo.length) return { blits: out, tiles: 0, cut };
        const curChunk = Math.max(0, Math.floor(this.at / v.chunk));
        const page = (i: number): number => { const k = this.want[i]; return k < 0 ? curChunk : Math.floor(k / v.book); };
        const src = (i: number): number => {                // a tile's address; empty = the zero tile after the codebook
            const k = this.want[i], c = page(i);
            return this.bookBase + c * 0x10000 + (k < 0 ? v.book : k % v.book) * w * 2;
        };
        const dst = (i: number): number => base + (v.top + Math.floor(i / v.cols) * v.tile) * STRIDE + (i % v.cols) * (v.tile >> 3);
        const hiOf = (a: number): number => a >>> 16;
        todo.sort((a, b) => page(a) - page(b));             // one source page (codebook) after the other
        if (v.tile === 16) {
            out.push([[REG.BLTCON0, 0x09F0], [REG.BLTCON1, 0], [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
                [R.AMOD, 0], [R.DMOD, STRIDE - 2], [R.DPTH, hiOf(base)]]);
            let pg = -1;
            for (const i of todo) {
                const a = src(i), d = dst(i);
                if (page(i) !== pg) { pg = page(i); out.push([[R.APTH, hiOf(a)]]); }
                out.push([[R.APTL, a & 0xFFFF], [R.DPTL, d & 0xFFFF], [REG.BLTSIZE, (16 << 6) | 1]]);
            }
        } else {
            // even columns: high byte of the word, A mask $FF00; odd: B shifted right by 8, A mask $00FF
            for (const odd of [0, 1]) {
                const list = todo.filter((i) => (i % v.cols) % 2 === odd);
                if (!list.length) continue;
                out.push([[REG.BLTCON0, 0x07CA], [REG.BLTCON1, odd ? 0x8000 : 0], [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
                    [R.ADAT, odd ? 0x00FF : 0xFF00], [R.BMOD, 0], [R.CMOD, STRIDE - 2], [R.DMOD, STRIDE - 2],
                    [R.CPTH, hiOf(base)], [R.DPTH, hiOf(base)]]);
                let pg = -1;
                for (const i of list) {
                    const a = src(i), d = dst(i) & ~1;
                    if (page(i) !== pg) { pg = page(i); out.push([[R.BPTH, hiOf(a)]]); }
                    out.push([[R.BPTL, a & 0xFFFF], [R.CPTL, d & 0xFFFF], [R.DPTL, d & 0xFFFF], [REG.BLTSIZE, (8 << 6) | 1]]);
                }
            }
        }
        for (const i of todo) P[i] = this.want[i];
        return { blits: out, tiles: todo.length, cut };
    }
    /** what bitplane `pi` should show, as 320 x 256 bits (for the check) */
    expected(pi: number): Uint8Array {
        const v = this.v, P = this.plane[pi], g = new Uint8Array(320 * 256);
        for (let i = 0; i < v.cols * v.rows; i++) {
            const pw = this.word(P[i]); if (!pw) continue;
            const x0 = (i % v.cols) * v.tile, y0 = v.top + Math.floor(i / v.cols) * v.tile;
            for (let y = 0; y < v.tile; y++) {
                const word = pw[0][pw[1] + y];
                for (let x = 0; x < v.tile; x++) g[(y0 + y) * 320 + x0 + x] = (word >> (15 - x)) & 1;
            }
        }
        return g;
    }
}
