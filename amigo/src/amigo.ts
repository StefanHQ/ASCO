/*
 * Amigo - lean core that drives a real (emulated) Amiga.
 *
 * First test version: these helpers are the starting point, not a settled
 * API. They run in the page that embeds the vAmigaHook emulator and talk
 * to it through its vAmigaHook access API.
 */
import type { EmuWindow, VAmigaHook } from './vamigahook';
export type { EmuWindow, VAmigaHook } from './vamigahook';

// The emulator (vAmigaHook) is bundled into this site by the build, so
// page and emulator always come from the same place: published, local
// or a preview. A browser only lets the page reach into its frame then.
const EMU_PAGE = 'emu/index.html';

// Fixed chip RAM map. HOST/STATUS must match host/host.s.
export const MAP = {
    PF1:         0x010000,  // playfield 1 bitmap, 3 planes x 320x256
    PF2:         0x020000,  // playfield 2 bitmap, 3 planes x 320x256
    SPRITES:     0x030000,  // sprite data
    BLANK_SPR:   0x03F000,  // empty sprite (two zero words)
    COPPER_BIG_A: 0x040000, // long copper lists (per-line playfield writes), 8 KB each, double buffered
    COPPER_BIG_B: 0x042000,
    COPPER_A:    0x07C000,  // copper list, double buffered
    COPPER_B:    0x07D000,
    PLAYER:      0x060000,  // asm player code (amigo/asm/player.s)
    PDATA:       0x062000,  // its scene: header, ease tables, images, key tracks
    BENCH:       0x070000,  // asm test runner (amigo/asm/bench.s)
    BDATA:       0x071000,  // its batch: header, cases, ease tables, key tracks
    BLIT_LIST:   0x07E000,  // CPU blit list read by the host
    HOST:        0x07F000,  // host code (host/host.s)
    STATUS:      0x07F800,  // status block written by the host
} as const;
export const PLANE_BYTES = 40 * 256;   // one lores 320x256 bitplane
export const LINES_PER_FRAME = 313;

// Status block offsets (host/host.s)
export const ST = { MAGIC: 0, FRAME: 4, MODE: 8, LIST: 10, START: 14, END: 16, COPEND: 18, STARTAT: 20,
    HOOK: 22, HSTART: 26, HEND: 30 } as const;
const MAGIC = 0x414D474F;       // 'AMGO'

export const REG = {
    DMACON: 0x096, INTENA: 0x09A, INTREQ: 0x09C, COPCON: 0x02E,
    COP1LCH: 0x080, COP1LCL: 0x082, COPJMP1: 0x088,
    DIWSTRT: 0x08E, DIWSTOP: 0x090, DDFSTRT: 0x092, DDFSTOP: 0x094,
    BPLCON0: 0x100, BPLCON1: 0x102, BPLCON2: 0x104, BPL1MOD: 0x108, BPL2MOD: 0x10A,
    BPL1PTH: 0x0E0, SPR0PTH: 0x120, COLOR00: 0x180,
    BLTCON0: 0x040, BLTCON1: 0x042, BLTAFWM: 0x044, BLTALWM: 0x046,
    BLTAPTH: 0x050, BLTAPTL: 0x052, BLTDPTH: 0x054, BLTDPTL: 0x056,
    BLTSIZE: 0x058, BLTAMOD: 0x064, BLTDMOD: 0x066,
} as const;

// The emulated machine Amigo runs on. Set at every boot, so the result
// does not depend on vAmigaWeb settings saved in the browser. Not saved.
export const MACHINE = {
    AGNUS_REVISION: 'ECS_2MB', DENISE_REVISION: 'ECS',
    CHIP_RAM: 2048, SLOW_RAM: 0, FAST_RAM: 2048,
    CPU_REVISION: 0, CPU_OVERCLOCKING: 0,
    MEM_BUS_WIDTH: 16, MEM_BANKMAP: 'A500',
} as const;

export type Log = (text: string) => void;

function sleep(ms: number): Promise<void> { return new Promise(r => setTimeout(r, ms)); }
async function waitFor<T>(test: () => T | null | undefined | false, what: string, timeout_ms = 90000): Promise<T> {
    const t0 = Date.now();
    for (;;) {
        let v: T | null | undefined | false = null;
        try { v = test(); } catch (e) { /* not ready yet */ }
        if (v) return v;
        if (Date.now() - t0 > timeout_ms) throw new Error('Amigo: timed out waiting for ' + what);
        await sleep(200);
    }
}

// Loads the emulator into the iframe, boots the host disk and resolves
// with the emulator window once the host is running.
export async function boot(iframe: HTMLIFrameElement, host_adf_url: string, log: Log): Promise<EmuWindow> {
    iframe.src = EMU_PAGE + '#' + encodeURI(JSON.stringify({ AROS: true, navbar: false }));
    log('starting emulator');
    const w = await waitFor(() => {
        const w = iframe.contentWindow as EmuWindow | null;
        return w && w.vAmigaHook && w.Module && w.Module._wasm_hook_chip_size &&
            w.Module._wasm_hook_chip_size() > 0 && typeof w.wasm_loadfile === 'function' &&
            typeof w.wasm_configure_multi === 'function' ? w : null;
    }, 'the emulator');
    log('setting up the machine');
    const problem = w.wasm_configure_multi(Object.entries(MACHINE).map(([k, v]) => k + '=' + v).join('\n'));
    if (problem) throw new Error('Amigo: machine setup failed: ' + problem);
    log('inserting host disk');
    const adf = new Uint8Array(await (await fetch(host_adf_url)).arrayBuffer());
    w.wasm_loadfile('amigo-host.adf', adf, 0);
    log('waiting for the host to take over');
    await waitFor(() => w.vAmigaHook.read32(MAP.STATUS + ST.MAGIC) === MAGIC, 'the host');
    log('host running');
    return w;
}

// --- copper list builder --------------------------------------------
export class Copper {
    words: number[] = [];
    move(reg: number, value: number): this { this.words.push(reg & 0x1FE, value & 0xFFFF); return this; }
    move32(reg_h: number, value: number): this { return this.move(reg_h, value >>> 16).move(reg_h + 2, value); }
    wait(line: number): this { this.words.push(((line & 0xFF) << 8) | 0x07, 0xFFFE); return this; }
    /** Waits for beam line `line` (PAL, 0-312) at horizontal position `h`. Lines past 255 need waitWrap() once before them. */
    waitPos(line: number, h = 0x07): this { this.words.push(((line & 0xFF) << 8) | (h & 0xFE) | 1, 0xFFFE); return this; }
    /** Waits for the end of line 255: after it, waits compare only the low 8 bits of the line (lines 256-312). */
    waitWrap(): this { this.words.push(0xFFDF, 0xFFFE); return this; }
    waitBlitter(): this { this.words.push(0x0001, 0x7FFE); return this; }
    end(): this { this.words.push(0xFFFF, 0xFFFE); return this; }
}

// --- blits -------------------------------------------------------------
// A blit is a list of [register, value] writes; the last one (BLTSIZE)
// starts it. The same description runs on the CPU or on the copper.
export type Blit = [reg: number, value: number][];

export function blitCopy(src: number, dst: number, width_words: number, height: number,
                         src_mod: number, dst_mod: number): Blit {
    return [
        [REG.BLTCON0, 0x09F0],          // use A and D, D = A
        [REG.BLTCON1, 0x0000],
        [REG.BLTAFWM, 0xFFFF], [REG.BLTALWM, 0xFFFF],
        [REG.BLTAPTH, src >>> 16], [REG.BLTAPTL, src & 0xFFFF],
        [REG.BLTDPTH, dst >>> 16], [REG.BLTDPTL, dst & 0xFFFF],
        [REG.BLTAMOD, src_mod], [REG.BLTDMOD, dst_mod],
        [REG.BLTSIZE, (height << 6) | width_words],
    ];
}
// CPU blit list for the host: per blit a count, then reg/value pairs.
export function cpuBlitList(blits: Blit[]): number[] {
    const words: number[] = [];
    for (const b of blits) {
        words.push(b.length);
        for (const [r, v] of b) words.push(r, v & 0xFFFF);
    }
    words.push(0);
    return words;
}
// Copper blits: wait for the blitter before each blit, then raise the
// copper interrupt when the last one is done (the host times it).
export function copperBlits(cop: Copper, blits: Blit[]): Copper {
    for (const b of blits) {
        cop.waitBlitter();
        for (const [r, v] of b) cop.move(r, v);
    }
    cop.waitBlitter();
    cop.move(REG.INTREQ, 0x8010);
    return cop;
}

// --- chunky to planar ------------------------------------------------
// Writes a w x h chunky image (one byte per pixel) into nplanes separate
// bitplanes at pixel (x, y). x and w must be multiples of 8.
export function c2p(ram: Uint8Array, chunky: Uint8Array, w: number, h: number,
                    plane_addrs: readonly number[], bytes_per_row: number, x: number, y: number): void {
    const row_bytes = w >> 3;
    for (let p = 0; p < plane_addrs.length; p++) {
        const bit = 1 << p;
        let src = 0;
        for (let yy = 0; yy < h; yy++) {
            let dst = plane_addrs[p] + (y + yy) * bytes_per_row + (x >> 3);
            for (let b = 0; b < row_bytes; b++) {
                let v = 0;
                for (let k = 0; k < 8; k++) v = (v << 1) | ((chunky[src++] & bit) ? 1 : 0);
                ram[dst++] = v;
            }
        }
    }
}

// --- status ------------------------------------------------------------
export interface Status { frame: number; start: number; end: number; copend: number; }

export function status(E: VAmigaHook): Status {
    const s = MAP.STATUS;
    return {
        frame: E.read32(s + ST.FRAME),
        start: E.read16(s + ST.START),
        end: E.read16(s + ST.END),
        copend: E.read16(s + ST.COPEND),
    };
}
export function setCpuBlits(E: VAmigaHook, on: boolean, list_addr: number = MAP.BLIT_LIST): void {
    E.write32(MAP.STATUS + ST.LIST, list_addr);
    E.write16(MAP.STATUS + ST.MODE, on ? 1 : 0);
}

// --- picture ---------------------------------------------------------------
// Reads the emulator's last finished picture straight from its memory: the
// 320 x 256 lores display window (DIWSTRT $2C81), one RGBA pixel per lores
// pixel. Row = beam line; texel = (2 * hpos - 4 * $12) * TPP, where hpos is
// in lores pixels and $12 colour clocks of horizontal blank come first.
export const PIC_W = 320, PIC_H = 256;
const DIW_LINE = 0x2C, DIW_HPOS = 0x81, HBLANK_CC = 0x12;

export interface PictureReader { read(out: Uint32Array): void; }

export function pictureReader(w: EmuWindow): PictureReader {
    const [hpixels, tpp] = w.eval('[HPIXELS, TPP]') as [number, number];
    const cols = new Int32Array(PIC_W);
    for (let x = 0; x < PIC_W; x++) cols[x] = (2 * (DIW_HPOS + x) - 4 * HBLANK_CC) * tpp + (tpp >> 1);
    return {
        read(out: Uint32Array): void {
            const base = w.Module._wasm_pixel_buffer();
            const px = new Uint32Array(w.Module.HEAPU8.buffer, base, hpixels * 313);
            for (let y = 0, d = 0; y < PIC_H; y++) {
                const row = (DIW_LINE + y) * hpixels;
                for (let x = 0; x < PIC_W; x++) out[d++] = px[row + cols[x]] | 0xFF000000;
            }
        },
    };
}
