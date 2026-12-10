/*
 * MOD (ProTracker, 4 channels, 31 samples): parser and offline renderer.
 * Pure code, no browser needed, so Amigo stays usable headless.
 *
 * God mode plays a song by rendering it once to PCM (Paula model: nearest
 * sample, no interpolation, channels 0+3 left, 1+2 right) and keeping a
 * table of every row it played and when. Position at any time is then a
 * lookup, so scrubbing needs no replay. The 68000 twin is LSP (asm mode, later).
 * While mixing it also keeps a scope per channel (waveform peaks and volume in
 * small time buckets), which is what the timeline draws.
 *
 * Effects done: 0-7, 9, A-D, F and E1 E2 E4-E7 E9 EA-EE. Not done: E3 (glissando),
 * E8, funk repeat (EF). Finetune tables are the finetune-0 table scaled by 2^(-ft/96),
 * not ProTracker's hand-rounded ones, so a finetuned note can be 1 off.
 */

export const PAULA_PAL = 3546895;
export const MOD_ROWS = 64;

export interface Sample { name: string; finetune: number; volume: number; loopStart: number; loopLen: number; data: Int8Array; }
export interface Cell { period: number; sample: number; effect: number; param: number; }
export interface Mod {
    title: string;
    samples: Sample[];                 // 31
    songLen: number;
    restart: number;
    orders: Uint8Array;                // 128
    patterns: Cell[][];                // [pattern][row * 4 + channel]
}

const PERIODS = [856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226,
    214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113];
const NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
const SINE = [0, 24, 49, 74, 97, 120, 141, 161, 180, 197, 212, 224, 235, 244, 250, 253, 255, 253, 250, 244, 235, 224, 212, 197, 180, 161, 141, 120, 97, 74, 49, 24];

function noteIndex(period: number): number {
    let best = 0;
    for (let i = 1; i < PERIODS.length; i++) if (Math.abs(PERIODS[i] - period) < Math.abs(PERIODS[best] - period)) best = i;
    return best;
}
const periodFor = (idx: number, ft: number): number => Math.round(PERIODS[Math.max(0, Math.min(35, idx))] * Math.pow(2, -ft / 96));

/** Period of note 0-35 (C-1 to B-3), as written in a pattern. */
export const notePeriod = (idx: number): number => PERIODS[Math.max(0, Math.min(35, idx))];

/** "C-2" style name for a period; "---" for none. ProTracker numbering: period 428 is C-2. */
export function noteName(period: number): string {
    if (!period) return '---';
    const i = noteIndex(period);
    return NAMES[i % 12] + (1 + Math.floor(i / 12));
}

// --- parser -------------------------------------------------------------------------
export function parseMod(buf: ArrayBuffer): Mod {
    const d = new Uint8Array(buf), v = new DataView(buf);
    if (d.length < 1084) throw new Error('not a MOD: too short');
    const sig = String.fromCharCode(d[1080], d[1081], d[1082], d[1083]);
    if (!['M.K.', 'M!K!', 'FLT4', '4CHN'].includes(sig)) throw new Error('unsupported MOD (need a 4-channel, 31-sample file; signature "' + sig.replace(/[^ -~]/g, '?') + '")');
    const str = (o: number, n: number) => { let s = ''; for (let i = 0; i < n && d[o + i]; i++) s += String.fromCharCode(d[o + i]); return s; };
    const orders = d.slice(952, 952 + 128);
    const songLen = Math.max(1, Math.min(128, d[950]));
    const nPat = Math.max(...orders) + 1;
    const patterns: Cell[][] = [];
    for (let p = 0; p < nPat; p++) {
        const cells: Cell[] = [];
        for (let i = 0; i < MOD_ROWS * 4; i++) {
            const o = 1084 + p * 1024 + i * 4;
            if (o + 4 > d.length) { cells.push({ period: 0, sample: 0, effect: 0, param: 0 }); continue; }
            cells.push({ period: ((d[o] & 15) << 8) | d[o + 1], sample: (d[o] & 0xF0) | (d[o + 2] >> 4), effect: d[o + 2] & 15, param: d[o + 3] });
        }
        patterns.push(cells);
    }
    const samples: Sample[] = [];
    let off = 1084 + nPat * 1024;
    for (let i = 0; i < 31; i++) {
        const h = 20 + i * 30;
        const len = v.getUint16(h + 22) * 2, ft = d[h + 24] & 15, vol = Math.min(64, d[h + 25]);
        let ls = v.getUint16(h + 26) * 2, ll = v.getUint16(h + 28) * 2;
        const have = Math.max(0, Math.min(len, d.length - off));
        const data = new Int8Array(buf.slice(off, off + have));
        off += len;
        if (ll <= 2) { ll = 0; ls = 0; } else { ls = Math.min(ls, data.length); ll = Math.min(ll, data.length - ls); if (ll <= 2) { ll = 0; ls = 0; } }
        samples.push({ name: str(h, 22), finetune: ft > 7 ? ft - 16 : ft, volume: vol, loopStart: ls, loopLen: ll, data });
    }
    return { title: str(0, 20), samples, songLen, restart: d[951], orders, patterns };
}

/** The MOD file again, with the pattern data as it is now. `original` is the file the song was parsed from. */
export function encodeMod(mod: Mod, original: ArrayBuffer): ArrayBuffer {
    const out = original.slice(0), d = new Uint8Array(out);
    mod.patterns.forEach((cells, p) => cells.forEach((c, i) => {
        const o = 1084 + p * 1024 + i * 4;
        if (o + 4 > d.length) return;
        d[o] = (c.sample & 0xF0) | ((c.period >> 8) & 15); d[o + 1] = c.period & 255;
        d[o + 2] = ((c.sample & 15) << 4) | (c.effect & 15); d[o + 3] = c.param & 255;
    }));
    return out;
}

// --- renderer -----------------------------------------------------------------------
/** What each channel did over time, in buckets of `per` PCM frames: enough to draw it, far smaller than the PCM. */
export interface Scope {
    per: number;                       // PCM frames per bucket
    n: number;                         // buckets
    min: Int8Array[];                  // [channel][bucket] lowest and highest output value (sample x volume, -128..127)
    max: Int8Array[];
    vol: Uint8Array[];                 // [channel][bucket] volume 0..64 (with tremolo)
    mixMin: Int8Array;                 // the same for the whole mix (left + right)
    mixMax: Int8Array;
}

export interface Render {
    rate: number;
    frames: number;                    // PCM frames
    seconds: number;
    left: Float32Array<ArrayBuffer>;
    right: Float32Array<ArrayBuffer>;
    /** One entry per row played (a row played twice, by a jump or loop, appears twice). */
    visitSec: Float64Array;
    visitOrder: Uint8Array;
    visitRow: Uint8Array;
    scope: Scope;
}

interface Ch {
    smp: Sample | null; pos: number; active: boolean;
    period: number; noteIdx: number; vol: number; ft: number; target: number; portaSpd: number;
    vibPos: number; vibSpd: number; vibDep: number; vibWave: number;
    tremPos: number; tremSpd: number; tremDep: number; tremWave: number;
    offMem: number; loopRow: number; loopCnt: number;
    cmd: number; par: number;
    vibOut: number; tremOut: number; arpSemi: number;
    delayIdx: number;
}
const newCh = (): Ch => ({ smp: null, pos: 0, active: false, period: 0, noteIdx: -1, vol: 0, ft: 0, target: 0, portaSpd: 0,
    vibPos: 0, vibSpd: 0, vibDep: 0, vibWave: 0, tremPos: 0, tremSpd: 0, tremDep: 0, tremWave: 0, offMem: 0, loopRow: 0, loopCnt: 0,
    cmd: 0, par: 0, vibOut: 0, tremOut: 0, arpSemi: 0, delayIdx: -1 });

function wave(kind: number, pos: number): number {          // 0..255, sign handled by the caller
    const p = pos & 31;
    switch (kind & 3) {
        case 1: return (pos & 32) ? 255 - p * 8 : p * 8;     // ramp
        case 2: return 255;                                  // square
        default: return SINE[p];
    }
}

/** Sequences the song and, with `out`, mixes it. Returns the PCM length and the rows played. */
function run(mod: Mod, rate: number, maxSec: number, out: { l: Float32Array; r: Float32Array; scope: Scope } | { l: null; r: null; scope: Scope } | null) {
    const chs = [newCh(), newCh(), newCh(), newCh()];
    const visited = new Set<number>();
    const vSec: number[] = [], vOrd: number[] = [], vRow: number[] = [];
    let order = 0, row = 0, speed = 6, tempo = 125, frames = 0, carry = 0;

    const trigger = (c: Ch, idx: number, per: number, withOffset: boolean) => {
        c.period = per; c.noteIdx = idx; c.pos = 0; c.active = !!c.smp && c.smp.data.length > 0;
        if (withOffset && c.smp) c.pos = Math.min(c.offMem * 256, c.smp.data.length);
        if ((c.vibWave & 4) === 0) c.vibPos = 0;
        if ((c.tremWave & 4) === 0) c.tremPos = 0;
    };
    const volSlide = (c: Ch) => { const p = c.par; c.vol = Math.max(0, Math.min(64, c.vol + (p >> 4) - (p & 15))); };
    const tonePorta = (c: Ch) => {
        if (c.target === 0 || c.period === c.target) return;
        if (c.period > c.target) c.period = Math.max(c.target, c.period - c.portaSpd);
        else c.period = Math.min(c.target, c.period + c.portaSpd);
    };
    const vibrato = (c: Ch) => {
        const v = (wave(c.vibWave, c.vibPos) * c.vibDep) >> 7;
        c.vibOut = (c.vibPos & 32) ? -v : v;
        c.vibPos = (c.vibPos + c.vibSpd) & 63;
    };
    const tremolo = (c: Ch) => {
        const v = (wave(c.tremWave, c.tremPos) * c.tremDep) >> 6;
        c.tremOut = (c.tremPos & 32) ? -v : v;
        c.tremPos = (c.tremPos + c.tremSpd) & 63;
    };

    const mix = (n: number) => {
        if (out && n > 0) {
            const sc = out.scope, B = sc.per, b0 = (frames / B) | 0, b1 = ((frames + n - 1) / B) | 0;
            for (let k = 0; k < 4; k++) {
                const c = chs[k], s = c.smp;
                const v64 = Math.max(0, Math.min(64, c.vol + c.tremOut));
                sc.vol[k].fill(v64, b0, b1 + 1);
                if (!c.active || !s || !out.l) continue;           // no PCM wanted: the volumes only
                let per = c.period;
                if (c.cmd === 0 && c.par && c.noteIdx >= 0) per = periodFor(c.noteIdx + c.arpSemi, c.ft);
                per = Math.max(28, per + c.vibOut);
                const step = PAULA_PAL / (per * rate);
                const vol = v64 / 64 * 0.5 / 128, vq = v64 / 64;
                const dst = (k === 0 || k === 3) ? out.l : out.r;
                const d = s.data, looping = s.loopLen > 0, end = looping ? s.loopStart + s.loopLen : d.length;
                const sMin = sc.min[k], sMax = sc.max[k];
                let pos = c.pos, b = b0, turn = (b0 + 1) * B - frames, lo = sMin[b], hi = sMax[b];   // turn: where the next bucket starts
                for (let i = 0; i < n; i++) {
                    if (i === turn) { sMin[b] = lo; sMax[b] = hi; b++; turn += B; lo = 0; hi = 0; }
                    if (pos >= end) {
                        if (!looping) { c.active = false; break; }
                        while (pos >= end) pos -= s.loopLen;
                    }
                    const x = d[pos | 0];
                    dst[frames + i] += x * vol;
                    const q = x * vq;
                    if (q < lo) lo = q; else if (q > hi) hi = q;
                    pos += step;
                }
                sMin[b] = lo; sMax[b] = hi;
                c.pos = pos;
            }
        }
        frames += n;
    };

    for (;;) {
        const key = order * MOD_ROWS + row;
        if (visited.has(key) || frames / rate > maxSec) break;
        visited.add(key);
        vSec.push(frames / rate); vOrd.push(order); vRow.push(row);
        const pat = mod.patterns[mod.orders[order]];
        const R = { posJump: -1, brk: -1, loopTo: -1, patDelay: 0, end: false };

        // tick 0: notes and the effects that act once
        chs.forEach((c, k) => {
            const cell = pat[row * 4 + k], cmd = cell.effect, par = cell.param, y = par & 15;
            c.cmd = cmd; c.par = par; c.vibOut = 0; c.tremOut = 0; c.arpSemi = 0; c.delayIdx = -1;
            if (cell.sample > 0 && cell.sample <= 31) { const s = mod.samples[cell.sample - 1]; c.smp = s; c.vol = s.volume; c.ft = s.finetune; }
            if (cell.period > 0) {
                const idx = noteIndex(cell.period), per = periodFor(idx, c.ft);
                if (cmd === 9 && par) c.offMem = par;
                if (cmd === 0xE && (par >> 4) === 0xD && y > 0) c.delayIdx = idx;
                else if (cmd === 3 || cmd === 5) c.target = per;
                else trigger(c, idx, per, cmd === 9);
            }
            switch (cmd) {
                case 3: if (par) c.portaSpd = par; break;
                case 4: if (par >> 4) c.vibSpd = par >> 4; if (y) c.vibDep = y; break;
                case 7: if (par >> 4) c.tremSpd = par >> 4; if (y) c.tremDep = y; break;
                case 0xB: R.posJump = par; break;
                case 0xC: c.vol = Math.min(par, 64); break;
                case 0xD: R.brk = Math.min((par >> 4) * 10 + y, 63); break;
                case 0xF:
                    if (par === 0) R.end = true;
                    else if (par < 32) speed = par; else tempo = par;
                    break;
                case 0xE:
                    switch (par >> 4) {
                        case 1: c.period = Math.max(113, c.period - y); break;
                        case 2: c.period = Math.min(856, c.period + y); break;
                        case 4: c.vibWave = y; break;
                        case 5: c.ft = y > 7 ? y - 16 : y; break;
                        case 6:
                            if (y === 0) c.loopRow = row;
                            else {
                                if (c.loopCnt === 0) { c.loopCnt = y; R.loopTo = c.loopRow; }
                                else { c.loopCnt--; if (c.loopCnt > 0) R.loopTo = c.loopRow; }
                            }
                            break;
                        case 7: c.tremWave = y; break;
                        case 0xA: c.vol = Math.min(64, c.vol + y); break;
                        case 0xB: c.vol = Math.max(0, c.vol - y); break;
                        case 0xC: if (y === 0) c.vol = 0; break;
                        case 0xE: if (!R.patDelay) R.patDelay = y; break;
                    }
                    break;
            }
        });
        if (R.end) break;

        // ticks
        let ctr = 0, delays = R.patDelay, delayed = false;
        for (;;) {
            if (ctr > 0 || delayed) {
                for (const c of chs) {
                    const par = c.par, y = par & 15;
                    c.vibOut = 0; c.tremOut = 0; c.arpSemi = 0;
                    switch (c.cmd) {
                        case 0: if (par) c.arpSemi = [0, par >> 4, y][ctr % 3]; break;
                        case 1: if (ctr > 0) c.period = Math.max(113, c.period - par); break;
                        case 2: if (ctr > 0) c.period = Math.min(856, c.period + par); break;
                        case 3: if (ctr > 0) tonePorta(c); break;
                        case 4: if (ctr > 0) vibrato(c); break;
                        case 5: if (ctr > 0) { tonePorta(c); volSlide(c); } break;
                        case 6: if (ctr > 0) { vibrato(c); volSlide(c); } break;
                        case 7: if (ctr > 0) tremolo(c); break;
                        case 0xA: if (ctr > 0) volSlide(c); break;
                        case 0xE:
                            switch (par >> 4) {
                                case 9: if (ctr > 0 && y > 0 && ctr % y === 0 && c.smp) { c.pos = 0; c.active = c.smp.data.length > 0; } break;
                                case 0xC: if (ctr === y && y > 0) c.vol = 0; break;
                                case 0xD: if (ctr === y && c.delayIdx >= 0) { trigger(c, c.delayIdx, periodFor(c.delayIdx, c.ft), false); c.delayIdx = -1; } break;
                            }
                            break;
                    }
                }
            }
            carry += rate * 2.5 / tempo;
            const n = Math.floor(carry); carry -= n;
            mix(n);
            ctr++;
            if (ctr >= speed) { ctr = 0; if (delays > 0) { delays--; delayed = true; continue; } break; }
        }

        // next row
        let nOrder = order, nRow = row + 1;
        if (R.posJump >= 0 || R.brk >= 0) { nOrder = R.posJump >= 0 ? R.posJump : order + 1; nRow = R.brk >= 0 ? R.brk : 0; }
        else if (R.loopTo >= 0) { nRow = R.loopTo; for (let r = R.loopTo; r <= row; r++) visited.delete(order * MOD_ROWS + r); }
        else if (nRow >= MOD_ROWS) { nOrder = order + 1; nRow = 0; }
        if (nOrder >= mod.songLen) break;                    // the song would start over: this is its end
        order = nOrder; row = nRow;
    }
    return { frames, vSec, vOrd, vRow };
}

/** Renders the whole song once (until it would start over, or `maxSec`). */
export function renderMod(mod: Mod, rate = 44100, maxSec = 1200): Render {
    const scan = run(mod, rate, maxSec, null);               // pass 1: length and rows only, no mixing
    const left = new Float32Array(scan.frames), right = new Float32Array(scan.frames);
    const per = Math.max(1, Math.round(rate / 400)), n = Math.ceil(scan.frames / per) + 1;
    const scope: Scope = { per, n, min: [0, 1, 2, 3].map(() => new Int8Array(n)), max: [0, 1, 2, 3].map(() => new Int8Array(n)),
        vol: [0, 1, 2, 3].map(() => new Uint8Array(n)), mixMin: new Int8Array(n), mixMax: new Int8Array(n) };
    const r = run(mod, rate, maxSec, { l: left, r: right, scope }); // pass 2: the same, with mixing
    for (let b = 0, i = 0; b < n; b++) {                     // the mix's own peaks
        let lo = 0, hi = 0;
        for (const e = Math.min(r.frames, i + per); i < e; i++) { const v = left[i] + right[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
        scope.mixMin[b] = Math.max(-127, lo * 63.5); scope.mixMax[b] = Math.min(127, hi * 63.5);
    }
    return { rate, frames: r.frames, seconds: r.frames / rate, left, right,
        visitSec: Float64Array.from(r.vSec), visitOrder: Uint8Array.from(r.vOrd), visitRow: Uint8Array.from(r.vRow), scope };
}

/**
 * Works out the channel volumes again (render.scope.vol) after a pattern edit that does not change the song's timing,
 * without mixing: a few milliseconds, so a volume curve can follow the mouse. False when the timing did change
 * (render the song again then).
 */
export function rescanVolumes(mod: Mod, render: Render, maxSec = 1200): boolean {
    const sc = render.scope, vol = [0, 1, 2, 3].map(() => new Uint8Array(sc.n));
    const r = run(mod, render.rate, maxSec, { l: null, r: null, scope: { ...sc, vol } });
    if (r.frames !== render.frames) return false;
    sc.vol = vol;
    return true;
}

/** Index of the row being played at time `sec` (last row that started at or before it); -1 before the song. */
export function visitAt(r: Render, sec: number): number {
    const a = r.visitSec;
    if (!a.length || sec < a[0]) return -1;
    let lo = 0, hi = a.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= sec) lo = m; else hi = m - 1; }
    return lo;
}
