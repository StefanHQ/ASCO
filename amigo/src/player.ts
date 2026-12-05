/*
 * Asm mode: the 68000 sprite player (amigo/asm/player.s) runs the scene on the
 * Amiga itself. JS only loads the player, writes its scene tables (data) and
 * sets the host's per-frame hook. Layout: see the header in player.s.
 */
import { MAP, ST } from './amigo';
import { EASE_TABLES, type IntKey } from './tween';
import type { VAmigaHook } from './vamigahook';

export interface PlayerSprite { ch: number; x: IntKey[]; y: IntKey[]; img: IntKey[]; }
export interface PlayerScene {
    t: number; end: number; playing: boolean; loop: boolean;
    sprites: PlayerSprite[];
    pairColours: IntKey[][];          // 12 tracks: pair 0 colour 1..3, pair 1 ..
    images: number[][];               // per image: 32 sprite words
}

const H = { T: 0, END: 2, FLAGS: 4, NSPR: 6, EASE: 8, IMGS: 12, COLS: 16, SPR: 40 } as const;
const F_PLAY = 1, F_LOOP = 2, F_INIT = 4;

/** Loads the assembled player into Amiga memory. */
export function loadPlayer(E: VAmigaHook, code: Uint8Array): void { E.writeBytes(MAP.PLAYER, code); }

/** Writes the whole scene for the player. init: set up the screen on its next frame. */
export function writePlayerScene(E: VAmigaHook, s: PlayerScene, init: boolean): void {
    const w: number[] = [];                                     // words from PDATA
    const at = () => w.length * 2;                              // byte offset of the next word
    const header = H.SPR / 2 + s.sprites.length * 4;
    for (let i = 0; i < header; i++) w.push(0);
    const align = () => { while (at() & 3) w.push(0); };
    align();
    const easeOff = at(); for (const v of EASE_TABLES) w.push(v & 0xFFFF);
    const imgOff = at(); for (const im of s.images) for (const v of im) w.push(v & 0xFFFF);
    const track = (keys: IntKey[]) => {
        const off = at();
        w.push(keys.length);
        for (const k of keys) w.push(k.t & 0xFFFF, k.v & 0xFFFF, k.ease);
        return off;
    };
    w[H.T / 2] = s.t;
    w[H.END / 2] = s.end;
    w[H.FLAGS / 2] = (s.playing ? F_PLAY : 0) | (s.loop ? F_LOOP : 0) | (init ? F_INIT : 0);
    w[H.NSPR / 2] = s.sprites.length;
    const ease = MAP.PDATA + easeOff, imgs = MAP.PDATA + imgOff;
    w[H.EASE / 2] = ease >>> 16; w[H.EASE / 2 + 1] = ease & 0xFFFF;
    w[H.IMGS / 2] = imgs >>> 16; w[H.IMGS / 2 + 1] = imgs & 0xFFFF;
    s.pairColours.forEach((k, i) => { w[H.COLS / 2 + i] = track(k); });
    s.sprites.forEach((sp, i) => {
        const o = H.SPR / 2 + i * 4;
        w[o] = sp.ch; w[o + 1] = track(sp.x); w[o + 2] = track(sp.y); w[o + 3] = track(sp.img);
    });
    if (at() > 0x7FFF) throw new Error('Amigo: player scene too big (' + at() + ' bytes)');
    E.writeWords(MAP.PDATA, w);
}

/** Moves the player to frame t and sets play / loop (asm scrubbing: the frame jump). */
export function setPlayerTime(E: VAmigaHook, t: number, playing: boolean, loop: boolean): void {
    E.write16(MAP.PDATA + H.T, t);
    const f = E.read16(MAP.PDATA + H.FLAGS) & F_INIT;
    E.write16(MAP.PDATA + H.FLAGS, f | (playing ? F_PLAY : 0) | (loop ? F_LOOP : 0));
}
export function playerTime(E: VAmigaHook): { t: number; playing: boolean } {
    return { t: E.read16(MAP.PDATA + H.T), playing: (E.read16(MAP.PDATA + H.FLAGS) & F_PLAY) !== 0 };
}

/** Turns the host's per-frame hook on (the player) or off (0). */
export function setHook(E: VAmigaHook, on: boolean): void { E.write32(MAP.STATUS + ST.HOOK, on ? MAP.PLAYER : 0); }

/** The player's last run, in colour clocks (227 a line, 313 lines a frame): its cost. */
export function hookCost(E: VAmigaHook): number {
    const pos = (v: number) => ((v >>> 8) & 0x1FF) * 227 + (v & 0xFF);
    return pos(E.read32(MAP.STATUS + ST.HEND)) - pos(E.read32(MAP.STATUS + ST.HSTART));
}
export const FRAME_CLOCKS = 313 * 227;
