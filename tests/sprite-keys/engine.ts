/*
 * Test 3 engine, plain TypeScript (no React): the scene, time, and every
 * write into the Amiga. The panels read it and call its functions; it tells
 * them when something changed (subscribe).
 *
 * God mode only: JS writes the frame for scene time t in vertical blank.
 * Hardware: up to 8 hardware sprites, 16 x 16, 3 colours each. Sprites
 * 0+1, 2+3, 4+5, 6+7 share colours (COLOR17-19, 21-23, 25-27, 29-31), so a
 * scene sprite belongs to a pair and takes one of its two channels.
 */
import * as Amigo from '../../amigo/src/amigo';
import type { EmuWindow, VAmigaHook } from '../../amigo/src/amigo';
import { IMAGES, SPRITE_SIZE, spriteWords, type ImgName } from './images';
import { track, valueAt, keyAt, setKey, deleteKey, moveKey, type Track, type Pos, type Ease } from './keys';

const { MAP, REG } = Amigo;
export const FIRST_LINE = 0x2C;                 // DIWSTRT line
export const FPS = 50;
export const MAX_SPRITES = 8;
export const PAIRS = 4;
export const pairColourReg = (pair: number, k: number): number => 17 + pair * 4 + k;   // k = 0..2

export interface Sprite { id: number; name: string; pair: number; pos: Track<Pos>; img: Track<ImgName>; }
export interface Scene {
    sprites: Sprite[];
    pairColours: Track<number>[][];             // per pair: colour 1, 2, 3 ($RGB); keys belong to the pair
}

const SPR_ADDR = [0, 1, 2, 3, 4, 5, 6, 7].map(n => MAP.SPRITES + n * 0x200);
const SPR_END = 4 + SPRITE_SIZE * 4;            // offset of the end words

// --- state -----------------------------------------------------------------
const PAIR_DEFAULTS = [[0xFFF, 0x6AE, 0xFFF], [0xFD4, 0xC52, 0xFFE], [0x8E8, 0x2A4, 0xEFE], [0xF8C, 0xA3A, 0xFEF]];
export const scene: Scene = {
    sprites: [],
    pairColours: PAIR_DEFAULTS.map(cs => cs.map(c => track<number>('colour', c))),
};
export const time = { t: 0, end: 10 * FPS - 1, playing: true, loop: false, autokey: false };
export const ui = { selected: null as number | null, status: 'starting', running: false,
    key: null as { tr: Track<unknown>; t: number } | null };          // selected key in the timeline
let nextId = 1;

// --- change notification (React subscribes) -------------------------------
let version = 0;
const listeners = new Set<() => void>();
export function subscribe(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
export function getVersion(): number { return version; }
export function changed(): void { version++; for (const fn of listeners) fn(); }

// --- scene edits ------------------------------------------------------------
/** Sprites on a pair, in channel order: the first gets 2*pair, the second 2*pair+1. */
export function spritesOnPair(pair: number): Sprite[] { return scene.sprites.filter(s => s.pair === pair); }
export function channelOf(s: Sprite): number { return s.pair * 2 + spritesOnPair(s.pair).indexOf(s); }
export function freePair(): number { for (let p = 0; p < PAIRS; p++) if (spritesOnPair(p).length < 2) return p; return -1; }

export function addSprite(): void {
    const pair = freePair();
    if (pair < 0) return;
    let n = 1;
    while (scene.sprites.some(s => s.name === 'Sprite ' + n)) n++;
    const s: Sprite = { id: nextId++, name: 'Sprite ' + n, pair, pos: track<Pos>('pos', { x: 152, y: 120 }), img: track<ImgName>('img', 'bubble') };
    scene.sprites.push(s);
    ui.selected = s.id;
    refresh();
}
export function deleteSprite(id: number): void {
    scene.sprites = scene.sprites.filter(s => s.id !== id);
    if (ui.selected === id) { ui.selected = null; ui.key = null; }
    refresh();
}
export function select(id: number | null): void { if (id !== ui.selected) ui.key = null; ui.selected = id; changed(); }
export function selectedSprite(): Sprite | null { return scene.sprites.find(s => s.id === ui.selected) ?? null; }

/** Moves a sprite to another pair (not keyable). False if that pair already has two other sprites. */
export function setPair(s: Sprite, pair: number): boolean {
    if (s.pair === pair) return true;
    if (spritesOnPair(pair).length >= 2) return false;
    scene.sprites = scene.sprites.filter(x => x !== s);
    s.pair = pair;
    scene.sprites.push(s);
    refresh();
    return true;
}

// --- editing values: keys, hot changes, autokey ------------------------------
/*
 * A track without keys: an edit changes its value for the whole timeline.
 * A track with keys: with autokey on, an edit sets a key on this frame; with it
 * off, the edit is "hot" (shown, not recorded) until it is keyed (diamond or K).
 * Moving time throws hot edits away.
 */
const hot = new Map<Track<unknown>, unknown>();
export function isHot(tr: Track<unknown>): boolean { return hot.has(tr); }
export function shown<T>(tr: Track<T>): T { return hot.has(tr as Track<unknown>) ? hot.get(tr as Track<unknown>) as T : valueAt(tr, time.t); }
export function hasKeyHere(tr: Track<unknown>): boolean { return !!keyAt(tr, time.t); }

export function edit<T>(tr: Track<T>, v: T): void {
    if (time.autokey) { hot.delete(tr as Track<unknown>); setKey(tr, time.t, v); }
    else if (!tr.keys.length) tr.value = v;
    else hot.set(tr as Track<unknown>, v);
    refresh();
}
/** The diamond: deletes the key on this frame, or sets one with the shown value. */
export function toggleKey<T>(tr: Track<T>): void {
    if (keyAt(tr, time.t) && !hot.has(tr as Track<unknown>)) deleteKey(tr, time.t);
    else { setKey(tr, time.t, shown(tr)); hot.delete(tr as Track<unknown>); }
    refresh();
}
/** K: keys every hot track of the selected sprite (its own and its pair's colours); with none, its position. */
export function keySelected(): void {
    const s = selectedSprite();
    if (!s) return;
    const tracks: Track<unknown>[] = [s.pos, s.img, ...scene.pairColours[s.pair]] as Track<unknown>[];
    const hots = tracks.filter(tr => hot.has(tr));
    for (const tr of hots.length ? hots : [s.pos as Track<unknown>]) { setKey(tr, time.t, shown(tr)); hot.delete(tr); }
    refresh();
}
// --- timeline key edits ---------------------------------------------------------
export function selectKey(tr: Track<unknown> | null, t = 0): void { ui.key = tr ? { tr, t } : null; changed(); }
/** Double-click on a track: a key at frame t with the value the track has there. */
export function addKeyAt(tr: Track<unknown>, t: number): void { setKey(tr, t, valueAt(tr, t)); hot.delete(tr); ui.key = { tr, t }; refresh(); }
export function deleteKeyAt(tr: Track<unknown>, t: number): void {
    deleteKey(tr, t);
    if (ui.key && ui.key.tr === tr && ui.key.t === t) ui.key = null;
    refresh();
}
export function retimeKey(tr: Track<unknown>, from: number, to: number): boolean {
    to = Math.max(0, Math.min(time.end, to));
    if (!moveKey(tr, from, to)) return false;
    if (ui.key && ui.key.tr === tr && ui.key.t === from) ui.key.t = to;
    refresh();
    return true;
}
export function setEase(tr: Track<unknown>, t: number, e: Ease): void {
    const k = keyAt(tr, t);
    if (k && tr.kind !== 'img') { k.ease = e; refresh(); }
}
export function deleteSelectedKey(): void { if (ui.key) deleteKeyAt(ui.key.tr, ui.key.t); }

export function setAutokey(on: boolean): void { time.autokey = on; changed(); }
function dropHot(): void { if (hot.size) { hot.clear(); changed(); } }

// --- time ---------------------------------------------------------------------
export function play(on: boolean): void { time.playing = on; if (!on) seek(time.t); changed(); }
export function setLoop(on: boolean): void { time.loop = on; changed(); }
export function setLength(seconds: number): void {
    const s = Math.max(1, Math.min(60, Math.round(seconds)));
    time.end = s * FPS - 1;
    if (time.t > time.end) seek(time.end);
    changed();
}
export function seek(t: number): void {
    hot.clear();
    time.t = Math.max(0, Math.min(time.end, Math.round(t)));
    godFrame();
    changed();
}

// --- Amiga output -------------------------------------------------------------
let W: EmuWindow | null = null, E: VAmigaHook | null = null;
let quiet = false, back: number = MAP.COPPER_A, ready = false;

function setup(E: VAmigaHook): void {
    const chip = E.chip();
    chip.fill(0, MAP.PF1, MAP.PF1 + Amigo.PLANE_BYTES);         // one empty bitplane behind the sprites
    for (const a of SPR_ADDR) chip.fill(0, a, a + SPR_END + 4);
    Amigo.setCpuBlits(E, false);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x1200);                              // 1 lores plane, colour on
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0024);                              // sprites in front
    E.pokeReg(REG.DIWSTRT, 0x2C81);
    E.pokeReg(REG.DIWSTOP, 0x2CC1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    E.pokeReg(REG.COLOR00, 0x223);
    E.pokeReg(REG.COLOR00 + 2, 0x223);
}

/** Writes the frame for scene time t: sprite data and positions, copper list with the colours. */
function output(E: VAmigaHook, _t: number): void {
    const used = new Set<number>();
    for (const s of scene.sprites) {
        const ch = channelOf(s), a = SPR_ADDR[ch];
        used.add(ch);
        const { x, y } = shown(s.pos);
        const vstart = FIRST_LINE + y, vstop = vstart + SPRITE_SIZE, hstart = 0x80 + x;
        const pos = ((vstart & 0xFF) << 8) | ((hstart >> 1) & 0xFF);
        const ctl = ((vstop & 0xFF) << 8) | ((vstart >> 8) << 2) | ((vstop >> 8) << 1) | (hstart & 1);
        E.writeWords(a, [pos, ctl, ...spriteWords(IMAGES[shown(s.img)]), 0, 0]);
    }
    for (let ch = 0; ch < 8; ch++) if (!used.has(ch)) E.write32(SPR_ADDR[ch], 0);

    const cop = new Amigo.Copper();
    cop.move32(REG.BPL1PTH, MAP.PF1);
    for (let ch = 0; ch < 8; ch++) cop.move32(REG.SPR0PTH + ch * 4, SPR_ADDR[ch]);
    for (let p = 0; p < PAIRS; p++) for (let k = 0; k < 3; k++) cop.move(REG.COLOR00 + pairColourReg(p, k) * 2, shown(scene.pairColours[p][k]));
    E.writeWords(back, cop.end().words);
    E.pokeReg(REG.COP1LCH, back >>> 16);
    E.pokeReg(REG.COP1LCL, back & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    back = back === MAP.COPPER_A ? MAP.COPPER_B : MAP.COPPER_A;
}

/** God mode: write frame t, let the emulator draw it, write it again for the frame after. */
function godFrame(): void {
    if (!W || !E || !ready) return;
    output(E, time.t);
    quiet = true;
    try { W.Module._wasm_execute_one_frame(); } finally { quiet = false; }
    output(E, time.t);
    pictureDirty = true;
}
/** The scene changed while paused: show it. */
function refresh(): void { if (!time.playing) godFrame(); changed(); }

// --- picture ------------------------------------------------------------------
let reader: Amigo.PictureReader | null = null;
let pictureDirty = true;
/** Copies the emulator's last picture into `out` (320 x 256 RGBA); false if nothing new. */
export function readPicture(out: Uint32Array): boolean {
    if (!reader || !(pictureDirty || time.playing)) return false;
    reader.read(out);
    pictureDirty = false;
    return true;
}

// --- start --------------------------------------------------------------------
export function start(w: EmuWindow): void {
    W = w; E = w.vAmigaHook;
    reader = Amigo.pictureReader(w);
    let first = true;
    E.onFrame(() => {
        if (quiet || !E) return;
        if (first) {
            setup(E);
            E.pokeReg(REG.DMACON, 0x83A0);                       // DMA on: bitplanes, copper, sprites
            first = false; ready = true; ui.running = true;
            changed();
        }
        if (time.playing) {
            dropHot();
            if (time.t < time.end) time.t++;
            else if (time.loop) time.t = 0;
            else { time.playing = false; changed(); }
            pictureDirty = true;
        }
        output(E, time.t);
    });
}

export function setStatus(s: string): void { ui.status = s; changed(); }
