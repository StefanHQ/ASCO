/*
 * Test 9: maze line (outside the editor)
 * The display trick for a flat-shaded maze, with static data (no raycasting yet):
 *   - ONE scan line of wall shades (320 x 1, 3 greys) is shown on all 180 lines: its two bitplanes
 *     (playfield 1 = planes 1 + 3) are re-read every line with modulo -40.
 *   - ONE mask plane (playfield 2 = plane 2), only the top 90 rows stored, marks the open space
 *     (floor, ceiling) in front of the walls. At the horizon the copper points the plane at its
 *     last row and sets modulo -80, so the bottom half reads the same rows backwards (a mirror).
 * Dual playfield gives each its own modulo (BPL1MOD = planes 1,3; BPL2MOD = plane 2).
 * God mode: the chipset is real, JS only writes chip RAM, the copper list and the registers.
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook } from '../amigo/src/amigo';
import { LINE_PLANE1, LINE_PLANE3, MASK_ROWS } from './maze-line/data';

const { MAP, REG } = Amigo;

// chip RAM used by this test
const LINE1 = MAP.PF1, LINE3 = MAP.PF1 + 0x100;     // the scan line: one 40-byte row per plane
const MASK = MAP.PF1 + 0x1000;                      // the mask: 90 rows of 40 bytes
const ROW = 40, MASK_H = 90, SCREEN_W = 320, SCREEN_H = 180;
const FIRST_LINE = 0x2C;                            // beam line of screen line 0 (DIWSTRT)
const HORIZON = FIRST_LINE + MASK_H;                // beam line of the first mirrored line

// colours (OCS 12 bit): the three greys sampled from the source image, snapped to 4 bit per channel
const COLOURS: [number, number][] = [
    [REG.COLOR00, 0x000],                           // black: border, and where nothing is drawn
    [REG.COLOR00 + 2 * 1, 0x999],                   // playfield 1, index 1 (plane 1): darkest grey
    [REG.COLOR00 + 2 * 2, 0xBBB],                   // index 2 (plane 3): mid grey
    [REG.COLOR00 + 2 * 3, 0xDDD],                   // index 3 (both): light grey
    [REG.COLOR00 + 2 * 9, 0xFFF],                   // playfield 2, index 1: the open space
];
const CLASS_R = [0x00, 0x99, 0xBB, 0xDD, 0xFF];   // red level of each colour: 0 = black, 1-3 = greys, 4 = open space

const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) as string[], b => parseInt(b, 16));

/** The frame's copper list: the plane pointers and modulos at the top, the mirror at the horizon. */
function copperList(): number[] {
    const c = new Amigo.Copper();
    c.move32(REG.BPL1PTH, LINE1);               // plane 1: the line
    c.move32(REG.BPL1PTH + 4, MASK);            // plane 2: the mask, from its first row
    c.move32(REG.BPL1PTH + 8, LINE3);           // plane 3: the line
    c.move(REG.BPL1MOD, -ROW);                  // planes 1, 3: back to the start of the same row
    c.move(REG.BPL2MOD, 0);                     // plane 2: on to the next row
    c.wait(HORIZON);
    c.move32(REG.BPL1PTH + 4, MASK + (MASK_H - 1) * ROW);   // plane 2: the last mask row again
    c.move(REG.BPL2MOD, -2 * ROW);              // ... and then one row back each line
    return c.end().words;
}

function setup(E: VAmigaHook): void {
    const chip = E.chip();
    chip.fill(0, MAP.PF1, MAP.PF1 + 0x2000);
    E.writeBytes(LINE1, hex(LINE_PLANE1));
    E.writeBytes(LINE3, hex(LINE_PLANE3));
    const mask = new Uint8Array(MASK_H * ROW);
    MASK_ROWS.forEach((r, y) => mask.set(hex(r), y * ROW));
    E.writeBytes(MASK, mask);

    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x3600);             // 3 planes, dual playfield, colour
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0040);             // playfield 2 in front of playfield 1
    E.pokeReg(REG.DIWSTRT, 0x2C81);             // 320 x 180
    E.pokeReg(REG.DIWSTOP, 0xE0C1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    for (const [reg, v] of COLOURS) E.pokeReg(reg, v);

    E.writeWords(MAP.COPPER_A, copperList());
    E.pokeReg(REG.COP1LCH, MAP.COPPER_A >>> 16);
    E.pokeReg(REG.COP1LCL, MAP.COPPER_A & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    E.pokeReg(REG.DMACON, 0x8380);              // DMA, bitplanes, copper
}

// --- the picture the hardware should give, from the data alone (the mirror rule) ------------
/** Colour class per pixel, 180 rows: 1-3 = wall greys, 4 = open space. */
function model(): Uint8Array {
    const p1 = hex(LINE_PLANE1), p3 = hex(LINE_PLANE3);
    const idx = Array.from({ length: SCREEN_W }, (_, x) => ((p1[x >> 3] >> (7 - (x & 7))) & 1) | (((p3[x >> 3] >> (7 - (x & 7))) & 1) << 1));
    const out = new Uint8Array(SCREEN_W * SCREEN_H);
    for (let y = 0; y < SCREEN_H; y++) {
        const row = hex(MASK_ROWS[y < MASK_H ? y : SCREEN_H - 1 - y]);
        for (let x = 0; x < SCREEN_W; x++) out[y * SCREEN_W + x] = (row[x >> 3] >> (7 - (x & 7))) & 1 ? 4 : idx[x];
    }
    return out;
}

/** The emulator's picture as colour classes (nearest of the five colours, by red), 180 rows. */
function classes(pic: Uint32Array): Uint8Array {
    const out = new Uint8Array(SCREEN_W * SCREEN_H);
    for (let i = 0; i < out.length; i++) {
        const r = pic[i] & 0xFF;
        let best = 0;
        for (let c = 1; c < CLASS_R.length; c++) if (Math.abs(CLASS_R[c] - r) < Math.abs(CLASS_R[best] - r)) best = c;
        out[i] = best;
    }
    return out;
}

// --- page --------------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };

Amigo.boot($<HTMLIFrameElement>('emu'), 'host.adf', log)
    .then((w) => {
        const E = w.vAmigaHook;
        const reader = Amigo.pictureReader(w);
        const pic = new Uint32Array(Amigo.PIC_W * Amigo.PIC_H);
        const grab = (): Uint32Array => { reader.read(pic); return pic.subarray(0, SCREEN_W * SCREEN_H); };
        const compare = (): { diff: number; total: number } => {
            const got = classes(grab()), want = model();
            let diff = 0;
            for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) diff++;
            $('result').textContent = diff === 0 ? 'picture = model (0 of ' + want.length + ' px differ)' : diff + ' of ' + want.length + ' px differ from the model';
            return { diff, total: want.length };
        };
        let first = true;
        E.onFrame(() => {
            if (!first) return;
            first = false;
            setup(E);
        });
        $('compare').onclick = () => { compare(); };
        // for automated runs: the page exposes its checks and the picture (320 x 180 RGBA, 1:1)
        (window as unknown as Record<string, unknown>).mazeTest = {
            compare,
            classes: () => Array.from(classes(grab())),
            rgba: () => { const g = grab(); return Array.from(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)); },
        };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
