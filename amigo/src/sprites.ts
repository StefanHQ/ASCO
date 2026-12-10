/*
 * Sprite screen: a lores 320 x 256 screen with one empty bitplane and up to
 * 8 hardware sprites, 16 x 16, 3 colours each. Sprites 0+1, 2+3, 4+5, 6+7
 * share colours: pair p uses COLOR(17 + 4p) .. COLOR(19 + 4p).
 *
 * God mode: JS writes a SpriteFrame in vertical blank. The asm twin
 * (amigo/asm/player.s) writes the same registers and memory the same way.
 */
import { MAP, REG, PLANE_BYTES, Copper } from './amigo';
import type { VAmigaHook } from './vamigahook';

export const SPRITE_SIZE = 16;
export const FIRST_LINE = 0x2C;                         // DIWSTRT line
export const SPR_ADDR = [0, 1, 2, 3, 4, 5, 6, 7].map(n => MAP.SPRITES + n * 0x200);
export const pairColourReg = (pair: number, k: number): number => 17 + pair * 4 + k;   // k = 0..2
export const BG_COLOUR = 0x223;

/** One frame's worth of sprite state, as the hardware needs it. */
export interface SpriteFrame {
    sprites: { ch: number; x: number; y: number; words: readonly number[] }[];   // words: 16 lines x (plane A, plane B)
    pairColours: readonly (readonly number[])[];                               // 4 pairs x 3 colours ($RGB)
    /** Playfield (js.* only, no asm twin yet): its bitplanes behind the sprites, 1-5 (default 1, the empty one), at MAP.PF1. */
    planes?: number;
    /** Its colours from COLOR00 on ($RGB). Written before the pair colours: with 5 planes the sprites keep COLOR17-31. */
    colours?: readonly number[];
    /** Register writes at the top of the frame, after the default plane pointers (a scrolling playfield sets its own). */
    top?: readonly (readonly [number, number])[];
    /** Register writes during the display: at the start of display line y (0-255), in line order. */
    lines?: readonly { y: number; moves: readonly (readonly [number, number])[] }[];
}

/** Sprite DMA data from a 16 x 16 image (colour index 0-3 per pixel): per line plane A (bit 0), plane B (bit 1). */
export function spriteWords(img: Uint8Array): number[] {
    const out: number[] = [];
    for (let y = 0; y < SPRITE_SIZE; y++) {
        let a = 0, b = 0;
        for (let x = 0; x < SPRITE_SIZE; x++) {
            const c = img[y * SPRITE_SIZE + x], bit = 0x8000 >> x;
            if (c & 1) a |= bit;
            if (c & 2) b |= bit;
        }
        out.push(a, b);
    }
    return out;
}

/** SPRxPOS / SPRxCTL for a sprite whose top-left pixel is at screen x, y. */
export function spritePosCtl(x: number, y: number): [number, number] {
    const vstart = FIRST_LINE + y, vstop = vstart + SPRITE_SIZE, hstart = 0x80 + x;
    // masked bit by bit, exactly as amigo/asm/player.s does (16-bit words, also for negative x / y)
    return [(((vstart & 0xFF) << 8) | ((hstart >> 1) & 0xFF)) & 0xFFFF,
            (((vstop & 0xFF) << 8) | (((vstart >> 8) & 1) << 2) | (((vstop >> 8) & 1) << 1) | (hstart & 1)) & 0xFFFF];
}

/** Display setup; call once, in vertical blank, then turn DMA on with startSpriteScreen. */
export function setupSpriteScreen(E: VAmigaHook): void {
    const chip = E.chip();
    chip.fill(0, MAP.PF1, MAP.PF1 + PLANE_BYTES);          // one empty bitplane behind the sprites
    for (const a of SPR_ADDR) chip.fill(0, a, a + 4 + SPRITE_SIZE * 4 + 4);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x1200);                         // 1 lores plane, colour on
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0024);                         // sprites in front
    E.pokeReg(REG.DIWSTRT, 0x2C81);
    E.pokeReg(REG.DIWSTOP, 0x2CC1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    E.pokeReg(REG.COLOR00, BG_COLOUR);
    E.pokeReg(REG.COLOR00 + 2, BG_COLOUR);
}
export function startSpriteScreen(E: VAmigaHook): void { E.pokeReg(REG.DMACON, 0x83A0); }  // DMA on: bitplanes, copper, sprites

/** The plain screen's fetch, scroll and modulos (what setupSpriteScreen sets). */
export const PLAIN_FETCH: readonly (readonly [number, number])[] = [[REG.DDFSTRT, 0x0038], [REG.BPLCON1, 0], [REG.BPL1MOD, 0], [REG.BPL2MOD, 0]];
/** Sets the plain screen's fetch, scroll and modulos again (after frames that scrolled the playfield). */
export function plainFetch(E: VAmigaHook): void { for (const [r, v] of PLAIN_FETCH) E.pokeReg(r, v); }
let back = 0;                                            // which buffer of the pair is written: the other one is on show
/** Copper list words a frame may use: the long buffers hold 2048 instructions. */
export const MAX_COPPER_WORDS = 0x1000;
/** Writes one frame: sprite data and positions, a copper list with pointers and pair colours. Returns the list's length in instructions. */
export function writeSpriteFrame(E: VAmigaHook, f: SpriteFrame): number {
    const used = new Set<number>();
    for (const s of f.sprites) {
        used.add(s.ch);
        E.writeWords(SPR_ADDR[s.ch], [...spritePosCtl(s.x, s.y), ...s.words, 0, 0]);
    }
    for (let ch = 0; ch < 8; ch++) if (!used.has(ch)) E.write32(SPR_ADDR[ch], 0);

    const cop = new Copper();
    for (let p = 0; p < (f.planes ?? 1); p++) cop.move32(REG.BPL1PTH + p * 4, MAP.PF1 + p * PLANE_BYTES);
    f.colours?.forEach((c, i) => cop.move(REG.COLOR00 + i * 2, c));
    for (let ch = 0; ch < 8; ch++) cop.move32(REG.SPR0PTH + ch * 4, SPR_ADDR[ch]);
    for (let p = 0; p < 4; p++) for (let k = 0; k < 3; k++) cop.move(REG.COLOR00 + pairColourReg(p, k) * 2, f.pairColours[p][k]);
    // a scrolling playfield changes the fetch, the scroll and the modulos: every frame starts from the plain screen's
    for (const [r, v] of [...PLAIN_FETCH, ...(f.top ?? [])]) cop.move(r, v);
    let wrapped = false;
    for (const l of f.lines ?? []) {
        const line = FIRST_LINE + l.y;
        if (line > 255 && !wrapped) { cop.waitWrap(); wrapped = true; }
        cop.waitPos(line);
        for (const [r, v] of l.moves) cop.move(r, v);
    }
    const words = cop.end().words;
    if (words.length > MAX_COPPER_WORDS) throw new Error(`copper list too long: ${words.length / 2} instructions (at most ${MAX_COPPER_WORDS / 2})`);
    // short lists in the usual pair, long ones in the big pair; the index alternates, so the list on show is never written
    const at = words.length <= 0x800 ? [MAP.COPPER_A, MAP.COPPER_B][back] : [MAP.COPPER_BIG_A, MAP.COPPER_BIG_B][back];
    E.writeWords(at, words);
    E.pokeReg(REG.COP1LCH, at >>> 16);
    E.pokeReg(REG.COP1LCL, at & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    back ^= 1;
    return words.length / 2;
}
