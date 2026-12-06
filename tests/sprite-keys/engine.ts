/*
 * Test 3 engine, plain TypeScript (no React): the scene model and time. The
 * panels read it and call its functions; it tells them when something
 * changed (subscribe). Everything that touches the Amiga goes through Amigo:
 * the frame loop, the sprite screen and the tween controller.
 *
 * God mode: Amigo writes the frame for scene time t in vertical blank.
 * Hardware: up to 8 hardware sprites, 16 x 16, 3 colours each. Sprites
 * 0+1, 2+3, 4+5, 6+7 share colours (COLOR17-19, 21-23, 25-27, 29-31), so a
 * scene sprite belongs to a pair and takes one of its two channels.
 */
import * as Amigo from '../../amigo/src/amigo';
import type { EmuWindow } from '../../amigo/src/amigo';
import * as Spr from '../../amigo/src/sprites';
import { frameLoop, type FrameLoop } from '../../amigo/src/frames';
import * as Player from '../../amigo/src/player';
import { EASE_IDS, type IntKey } from '../../amigo/src/tween';
import { IMAGES, IMG_NAMES, type ImgName } from './images';
import { track, valueAt, keyAt, setKey, deleteKey, moveKey, type Track, type Pos, type Ease } from './keys';

export const FPS = 50;
export const MAX_SPRITES = 8;
export const PAIRS = 4;
export const pairColourReg = Spr.pairColourReg;

export interface Sprite { id: number; name: string; pair: number; pos: Track<Pos>; img: Track<ImgName>; }
export interface Scene {
    sprites: Sprite[];
    pairColours: Track<number>[][];             // per pair: colour 1, 2, 3 ($RGB); keys belong to the pair
}

// --- state -----------------------------------------------------------------
const PAIR_DEFAULTS = [[0xFFF, 0x6AE, 0xFFF], [0xFD4, 0xC52, 0xFFE], [0x8E8, 0x2A4, 0xEFE], [0xF8C, 0xA3A, 0xFEF]];
export const scene: Scene = {
    sprites: [],
    pairColours: PAIR_DEFAULTS.map(cs => cs.map(c => track<number>('colour', c))),
};
export const time = { t: 0, end: 10 * FPS - 1, playing: true, loop: false, autokey: false };
/** god: JS (Amigo) writes every frame. asm: the 68000 player runs the scene; the editor only watches. */
export const mode = { asm: false, cost: 0, compare: '' };
export const ui = { selected: null as number | null, status: 'starting', running: false,
    key: null as { tr: Track<unknown>; t: number } | null };          // selected key in the timeline
let nextId = 1;

// --- change notification (React subscribes) -------------------------------
let version = 0;
const listeners = new Set<() => void>();
export function subscribe(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); }
export function getVersion(): number { return version; }
export function changed(): void { version++; for (const fn of listeners) fn(); }

// time ticks: panels that show values at time t (inspector, info bar) follow every frame
let tick = 0;
const tickListeners = new Set<() => void>();
export function subscribeTick(fn: () => void): () => void { tickListeners.add(fn); return () => tickListeners.delete(fn); }
export function getTick(): number { return tick; }
function ticked(): void { tick++; for (const fn of tickListeners) fn(); }

// --- scene edits ------------------------------------------------------------
/** Sprites on a pair, in channel order: the first gets 2*pair, the second 2*pair+1. */
export function spritesOnPair(pair: number): Sprite[] { return scene.sprites.filter(s => s.pair === pair); }
export function channelOf(s: Sprite): number { return s.pair * 2 + spritesOnPair(s.pair).indexOf(s); }
export function freePair(): number { for (let p = 0; p < PAIRS; p++) if (spritesOnPair(p).length < 2) return p; return -1; }

export function addSprite(): void {
    if (mode.asm) return;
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
    if (mode.asm) return;
    scene.sprites = scene.sprites.filter(s => s.id !== id);
    if (ui.selected === id) { ui.selected = null; ui.key = null; }
    refresh();
}
export function select(id: number | null): void { if (id !== ui.selected) ui.key = null; ui.selected = id; changed(); }
export function selectedSprite(): Sprite | null { return scene.sprites.find(s => s.id === ui.selected) ?? null; }

/** Moves a sprite to another pair (not keyable). False if that pair already has two other sprites. */
export function setPair(s: Sprite, pair: number): boolean {
    if (mode.asm) return false;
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
    if (mode.asm) return;
    if (time.autokey) { hot.delete(tr as Track<unknown>); setKey(tr, time.t, v); }
    else if (!tr.keys.length) tr.value = v;
    else hot.set(tr as Track<unknown>, v);
    refresh();
}
/** The diamond: deletes the key on this frame, or sets one with the shown value. */
export function toggleKey<T>(tr: Track<T>): void {
    if (mode.asm) return;
    if (keyAt(tr, time.t) && !hot.has(tr as Track<unknown>)) deleteKey(tr, time.t);
    else { setKey(tr, time.t, shown(tr)); hot.delete(tr as Track<unknown>); }
    refresh();
}
/** K: keys every hot track of the selected sprite (its own and its pair's colours); with none, its position. */
export function keySelected(): void {
    if (mode.asm) return;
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
export function addKeyAt(tr: Track<unknown>, t: number): void {
    if (mode.asm) return;
    setKey(tr, t, valueAt(tr, t)); hot.delete(tr); ui.key = { tr, t }; refresh();
}
export function deleteKeyAt(tr: Track<unknown>, t: number): void {
    if (mode.asm) return;
    deleteKey(tr, t);
    if (ui.key && ui.key.tr === tr && ui.key.t === t) ui.key = null;
    refresh();
}
export function retimeKey(tr: Track<unknown>, from: number, to: number): boolean {
    if (mode.asm) return false;
    to = Math.max(0, Math.min(time.end, to));
    if (!moveKey(tr, from, to)) return false;
    if (ui.key && ui.key.tr === tr && ui.key.t === from) ui.key.t = to;
    refresh();
    return true;
}
export function setEase(tr: Track<unknown>, t: number, e: Ease): void {
    if (mode.asm) return;
    const k = keyAt(tr, t);
    if (k && tr.kind !== 'img') { k.ease = e; refresh(); }
}
export function deleteSelectedKey(): void { if (ui.key) deleteKeyAt(ui.key.tr, ui.key.t); }

export function setAutokey(on: boolean): void { time.autokey = on; changed(); }
function dropHot(): void { if (hot.size) { hot.clear(); changed(); } }

// --- time ---------------------------------------------------------------------
export function play(on: boolean): void {
    time.playing = on;
    if (on) mode.compare = '';                          // only the result of the current pause is shown
    if (mode.asm && W) Player.setPlayerTime(W.vAmigaHook, time.t, on, time.loop);
    if (!on) seek(time.t);
    changed();
}
export function setLoop(on: boolean): void {
    time.loop = on;
    if (mode.asm && W) Player.setPlayerTime(W.vAmigaHook, time.t, time.playing, on);
    changed();
}
export function setLength(seconds: number): void {
    const s = Math.max(1, Math.min(60, Math.round(seconds)));
    time.end = s * FPS - 1;
    if (mode.asm && W) Player.writePlayerScene(W.vAmigaHook, playerScene(), false);
    if (time.t > time.end) seek(time.end);
    changed();
}
export function seek(t: number): void {
    hot.clear();
    time.t = Math.max(0, Math.min(time.end, Math.round(t)));
    if (mode.asm) asmFrame(); else godFrame();
    changed();
}

// --- Amiga output (through Amigo) -------------------------------------------------
let loop: FrameLoop | null = null, W: EmuWindow | null = null;
const IMG_WORDS = new Map<ImgName, number[]>((Object.keys(IMAGES) as ImgName[]).map(n => [n, Spr.spriteWords(IMAGES[n])]));

/** The scene at time t (hot edits included), as Amigo's sprite frame. */
function frameAt(): Spr.SpriteFrame {
    return {
        sprites: scene.sprites.map(s => { const p = shown(s.pos); return { ch: channelOf(s), x: p.x, y: p.y, words: IMG_WORDS.get(shown(s.img))! }; }),
        pairColours: scene.pairColours.map(cs => cs.map(tr => shown(tr))),
    };
}

/** God mode: write frame t, let the emulator draw it, write it again for the frame after. */
function godFrame(): void {
    if (!W || !loop?.ready) return;
    const E = W.vAmigaHook;
    Spr.writeSpriteFrame(E, frameAt());
    loop.stepQuiet();
    Spr.writeSpriteFrame(E, frameAt());
    pictureDirty = true;
}
// --- asm mode -------------------------------------------------------------------
let playerCode: Uint8Array | null = null;
const ik = <T>(tr: Track<T>, v: (x: T) => number): IntKey[] =>
    tr.keys.length ? tr.keys.map(k => ({ t: k.t, v: v(k.v), ease: EASE_IDS[k.ease] })) : [{ t: 0, v: v(tr.value), ease: 0 }];

/** The scene as the player's tables (data): keys, image words, time. */
function playerScene(): Player.PlayerScene {
    return {
        t: time.t, end: time.end, playing: time.playing, loop: time.loop,
        sprites: scene.sprites.map(s => ({
            ch: channelOf(s), x: ik(s.pos, p => p.x), y: ik(s.pos, p => p.y),
            img: ik(s.img, n => IMG_NAMES.indexOf(n)),
        })),
        pairColours: scene.pairColours.flatMap(cs => cs.map(tr => ik(tr, c => c))),
        images: IMG_NAMES.map(n => IMG_WORDS.get(n)!),
    };
}

/** Asm scrubbing, the frame jump: the player draws frame t itself (stateless). */
function asmFrame(): void {
    if (!W || !loop?.ready) return;
    const E = W.vAmigaHook;
    Player.setPlayerTime(E, time.t, false, time.loop);
    loop.stepQuiet(); loop.stepQuiet();
    compareNow();
    pictureDirty = true;
}

/** God vs asm at the current frame (paused): both pictures, pixel by pixel. */
function compareNow(): void {
    if (!W || !loop || !reader) return;
    const E = W.vAmigaHook, n = Amigo.PIC_W * Amigo.PIC_H;
    const asmPic = new Uint32Array(n), godPic = new Uint32Array(n);
    reader.read(asmPic);
    Player.setHook(E, false);
    Spr.writeSpriteFrame(E, frameAt()); loop.stepQuiet();
    Spr.writeSpriteFrame(E, frameAt()); loop.stepQuiet();
    reader.read(godPic);
    Player.setHook(E, true);
    Player.setPlayerTime(E, time.t, false, time.loop);
    loop.stepQuiet(); loop.stepQuiet();
    let diff = 0;
    for (let i = 0; i < n; i++) if (asmPic[i] !== godPic[i]) diff++;
    mode.compare = diff ? `${diff} px differ from god` : 'identical to god';
}

/** Switches between god and asm mode. */
export async function setAsm(on: boolean): Promise<void> {
    if (!W || !loop?.ready || on === mode.asm) return;
    const E = W.vAmigaHook;
    if (on) {
        if (!playerCode) playerCode = new Uint8Array(await (await fetch('player.bin')).arrayBuffer());
        hot.clear();
        Player.loadPlayer(E, playerCode);
        Player.writePlayerScene(E, playerScene(), true);
        mode.asm = true; mode.compare = '';
        Player.setHook(E, true);
        if (!time.playing) asmFrame();
    } else {
        Player.setHook(E, false);
        mode.asm = false; mode.compare = '';
        Spr.setupSpriteScreen(E); Spr.startSpriteScreen(E);
        if (!time.playing) godFrame();
    }
    pictureDirty = true;
    changed();
}

/** The scene changed while paused: show it. */
function refresh(): void { if (!time.playing && !mode.asm) godFrame(); changed(); }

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
    W = w;
    const E = w.vAmigaHook;
    reader = Amigo.pictureReader(w);
    loop = frameLoop(w,
        () => {
            Amigo.setCpuBlits(E, false);
            Spr.setupSpriteScreen(E);
            Spr.startSpriteScreen(E);
            ui.running = true;
            changed();
        },
        () => {
            if (mode.asm) {                                     // the player runs the scene: follow its time
                const p = Player.playerTime(E);
                mode.cost = Player.hookCost(E) / Player.FRAME_CLOCKS * 100;
                if (p.t !== time.t || p.playing !== time.playing) { time.t = p.t; if (p.playing !== time.playing) { time.playing = p.playing; changed(); } }
                if (time.playing) { pictureDirty = true; mode.compare = ''; }
                ticked();
                return;
            }
            if (time.playing) {
                dropHot();
                if (time.t < time.end) time.t++;
                else if (time.loop) time.t = 0;
                else { time.playing = false; changed(); }
                pictureDirty = true;
                ticked();
            }
            Spr.writeSpriteFrame(E, frameAt());
        });
}

export function setStatus(s: string): void { ui.status = s; changed(); }
