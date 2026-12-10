/*
 * A picture as the playfield, behind the sprites (god mode, js.*: no asm twin yet).
 * Lores 320 x 256, 1 to 5 bitplanes, one after the other at MAP.PF1 (5 planes =
 * 50 KB, below PF2). The frame's copper list loads the plane pointers and the
 * colours (SpriteFrame.planes / colours); this writes the bitplanes and BPLCON0.
 */
import { MAP, REG, PLANE_BYTES, PIC_W, PIC_H, c2p } from './amigo';
import type { VAmigaHook } from './vamigahook';

export const MAX_PLANES = 5;
export const planeAddrs = (planes: number): number[] => Array.from({ length: planes }, (_, p) => MAP.PF1 + p * PLANE_BYTES);

/** Words each plane fetches per line: 20 for the 320 pixels, 21 when the playfield scrolls (one word early, scroller.ts). */
export const LINE_WORDS = PIC_W / 16;
/** Bitplane DMA: words fetched per frame (lores: one word per plane per 16 pixels of each of the 256 lines). */
export const planeWords = (planes: number, lineWords = LINE_WORDS): number => planes * lineWords * PIC_H;
/** Share of the frame's bus slots the bitplanes take (227 slots a line, 313 lines). */
export const busShare = (planes: number, lineWords = LINE_WORDS): number => planeWords(planes, lineWords) / (227 * 313);
/**
 * Share of the CPU's bus slots (every other slot) that bitplane DMA can take: lores planes 1-4 fetch in slots the CPU
 * does not use; planes 5 and 6 fetch in the CPU's slots, so the CPU waits there when it wants the bus.
 */
export const cpuShare = (planes: number, lineWords = LINE_WORDS): number => Math.max(0, planes - 4) * lineWords * PIC_H / (227 * 313 / 2);

/** Writes a 320 x 256 picture (one colour index per pixel, 0 to 2^planes - 1) into the bitplanes and turns them on. */
export function writePlayfield(E: VAmigaHook, chunky: Uint8Array, planes: number): void {
    const n = Math.max(1, Math.min(MAX_PLANES, planes)), chip = E.chip();
    c2p(chip, chunky, PIC_W, PIC_H, planeAddrs(n), PIC_W / 8, 0, 0);
    E.pokeReg(REG.BPLCON0, (n << 12) | 0x200);
}
/** Writes a bitmap of any size (w a multiple of 8, one colour index per pixel) as `planes` bitplanes one after the other from `base`. */
export function writePlanes(E: VAmigaHook, chunky: Uint8Array, w: number, h: number, planes: number, base: number): void {
    const n = Math.max(1, Math.min(MAX_PLANES, planes)), planeBytes = w / 8 * h;
    c2p(E.chip(), chunky, w, h, Array.from({ length: n }, (_, p) => base + p * planeBytes), w / 8, 0, 0);
    E.pokeReg(REG.BPLCON0, (n << 12) | 0x200);
}
/** Back to the sprite screen's single empty plane. */
export function clearPlayfield(E: VAmigaHook): void {
    E.chip().fill(0, MAP.PF1, MAP.PF1 + MAX_PLANES * PLANE_BYTES);
    E.pokeReg(REG.BPLCON0, 0x1200);
}
