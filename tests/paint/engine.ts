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
import { scrollFrame, scrollChunky, SCROLL_BASE, type ScrollState } from '../../amigo/src/scroller';
import { animState, type KeysFile, type AnimCost } from './pexport';
import * as Amigo from '../../amigo/src/amigo';
import type { EmuWindow } from '../../amigo/src/amigo';
import * as Spr from '../../amigo/src/sprites';
import * as PF from '../../amigo/src/playfield';
import { frameLoop, type FrameLoop } from '../../amigo/src/frames';
import * as Player from '../../amigo/src/player';
import { EASE_IDS, type IntKey } from '../../amigo/src/tween';
import { IMAGES, IMG_NAMES, type ImgName } from './images';
import { visitAt, type Cell } from '../../amigo/src/mod';
import { track, valueAt, keyAt, setKey, deleteKey, moveKey, type Track, type Pos, type Ease, type Key } from './keys';
import * as AI from './ai';
import * as Song from './song';

export const FPS = 50;
export const MAX_SPRITES = 8;
export const PAIRS = 4;
export const pairColourReg = Spr.pairColourReg;

export interface Sprite { id: number; name: string; pair: number; pos: Track<Pos>; img: Track<ImgName>; prompt: string; }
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
export const time = { t: 0, end: 10 * FPS - 1, playing: false, loop: false, autokey: false };
/** god: JS (Amigo) writes every frame. asm: the 68000 player runs the scene; the editor only watches. */
export const mode = { asm: false, cost: 0, compare: '' };
export const ui = { selected: null as number | null, songSel: false, picSel: false, status: 'starting', running: false,
    key: null as { tr: Track<unknown>; t: number } | null,            // selected key in the timeline
    songOpen: true,                                                    // the MOD root track shows its four note lanes
    songTall: false,                                                   // tall MOD tracks: waveform, volume curve, effects
    pat: { ch: 0, col: 0 },                                            // pattern cursor: channel 0-3, column 0-5 (note, sample x2, effect x3)
    scrubbing: false };                                                // the time slider is being dragged
let nextId = 1;
/** AI keys: busy = a call is running and the editor is locked; revert = the keys from before the last run. */
/** msg kinds: ok = keys written, warn = written but values had to be fixed, error = nothing written, info = cancelled / reverted. */
export type AiMsgKind = 'ok' | 'warn' | 'error' | 'info';
export const ai = { busy: false, started: 0, msg: '', kind: 'info' as AiMsgKind,
    revert: null as { id: number; pair: number; pos: Track<Pos>; img: Track<ImgName>; cols: Track<number>[] } | null };
/** No edits in asm mode (read only) or while the AI works. */
export const locked = (): boolean => mode.asm || ai.busy;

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
    if (locked()) return;
    const pair = freePair();
    if (pair < 0) return;
    let n = 1;
    while (scene.sprites.some(s => s.name === 'Sprite ' + n)) n++;
    const s: Sprite = { id: nextId++, name: 'Sprite ' + n, pair, pos: track<Pos>('pos', { x: 152, y: 120 }), img: track<ImgName>('img', 'bubble'), prompt: '' };
    scene.sprites.push(s);
    ui.selected = s.id; ui.songSel = false; ui.picSel = false;
    refresh();
}
export function deleteSprite(id: number): void {
    if (locked()) return;
    scene.sprites = scene.sprites.filter(s => s.id !== id);
    if (ui.selected === id) { ui.selected = null; ui.key = null; }
    refresh();
}
export function select(id: number | null): void { if (id !== ui.selected) ui.key = null; ui.selected = id; ui.songSel = false; ui.picSel = false; changed(); }
/** The Song node (Globals): the inspector shows its pattern view. */
export function selectSong(): void { ui.selected = null; ui.key = null; ui.songSel = true; ui.picSel = false; changed(); }
/** The Picture node (Globals): the playfield behind the sprites. */
export function selectPicture(): void { ui.selected = null; ui.key = null; ui.songSel = false; ui.picSel = true; changed(); }
export function selectedSprite(): Sprite | null { return scene.sprites.find(s => s.id === ui.selected) ?? null; }

/** Moves a sprite to another pair (not keyable). False if that pair already has two other sprites. */
export function setPair(s: Sprite, pair: number): boolean {
    if (locked()) return false;
    if (s.pair === pair) return true;
    if (spritesOnPair(pair).length >= 2) return false;
    scene.sprites = scene.sprites.filter(x => x !== s);
    s.pair = pair;
    scene.sprites.push(s);
    refresh();
    return true;
}

/** Puts another scene in place (opening a scene file). Not in asm mode or while the AI works. */
export function replaceScene(sprites: Sprite[], pairColours: Track<number>[][], end: number): boolean {
    if (locked()) return false;
    hot.clear();
    scene.sprites = sprites; scene.pairColours = pairColours;
    nextId = Math.max(0, ...sprites.map(s => s.id)) + 1;
    ui.selected = null; ui.key = null; ui.songSel = false; ui.picSel = false; ai.revert = null; ai.msg = '';
    time.end = Math.max(FPS - 1, Math.min(60 * FPS - 1, end));
    time.playing = false;
    seek(Math.min(time.t, time.end));
    return true;
}
export const defaultPairColours = (): Track<number>[][] => PAIR_DEFAULTS.map(cs => cs.map(c => track<number>('colour', c)));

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
    if (locked()) return;
    if (time.autokey) { hot.delete(tr as Track<unknown>); setKey(tr, time.t, v); }
    else if (!tr.keys.length) tr.value = v;
    else hot.set(tr as Track<unknown>, v);
    refresh();
}
/** The diamond: deletes the key on this frame, or sets one with the shown value. */
export function toggleKey<T>(tr: Track<T>): void {
    if (locked()) return;
    if (keyAt(tr, time.t) && !hot.has(tr as Track<unknown>)) deleteKey(tr, time.t);
    else { setKey(tr, time.t, shown(tr)); hot.delete(tr as Track<unknown>); }
    refresh();
}
/** K: keys every hot track of the selected sprite (its own and its pair's colours); with none, its position. */
export function keySelected(): void {
    if (locked()) return;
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
    if (locked()) return;
    setKey(tr, t, valueAt(tr, t)); hot.delete(tr); ui.key = { tr, t }; refresh();
}
export function deleteKeyAt(tr: Track<unknown>, t: number): void {
    if (locked()) return;
    deleteKey(tr, t);
    if (ui.key && ui.key.tr === tr && ui.key.t === t) ui.key = null;
    refresh();
}
export function retimeKey(tr: Track<unknown>, from: number, to: number): boolean {
    if (locked()) return false;
    to = Math.max(0, Math.min(time.end, to));
    if (!moveKey(tr, from, to)) return false;
    if (ui.key && ui.key.tr === tr && ui.key.t === from) ui.key.t = to;
    refresh();
    return true;
}
export function setEase(tr: Track<unknown>, t: number, e: Ease): void {
    if (locked()) return;
    const k = keyAt(tr, t);
    if (k && tr.kind !== 'img') { k.ease = e; refresh(); }
}
export function deleteSelectedKey(): void { if (ui.key) deleteKeyAt(ui.key.tr, ui.key.t); }

export function setAutokey(on: boolean): void { time.autokey = on; changed(); }
function dropHot(): void { if (hot.size) { hot.clear(); changed(); } }

// --- time ---------------------------------------------------------------------
export function play(on: boolean): void {
    if (on) Song.flush();                                // an edit still waiting for its render
    time.playing = on;
    if (on) mode.compare = '';                          // only the result of the current pause is shown
    if (mode.asm && W) Player.setPlayerTime(W.vAmigaHook, time.t, on, time.loop);
    if (!on) seek(time.t);
    Song.follow(time.t, time.playing);
    changed();
}
export function setLoop(on: boolean): void {
    time.loop = on;
    if (mode.asm && W) Player.setPlayerTime(W.vAmigaHook, time.t, time.playing, on);
    changed();
}
export function setLength(seconds: number): void {
    if (ai.busy) return;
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
    Song.follow(time.t, time.playing);
    if (ui.scrubbing && !time.playing) Song.scrubTo(time.t);
    changed();
}

// --- Amiga output (through Amigo) -------------------------------------------------
let loop: FrameLoop | null = null, W: EmuWindow | null = null;
const IMG_WORDS = new Map<ImgName, number[]>((Object.keys(IMAGES) as ImgName[]).map(n => [n, Spr.spriteWords(IMAGES[n])]));

/** The scene at time t (hot edits included), as Amigo's sprite frame. The picture only in god mode (it has no asm twin yet). */
function frameAt(): Spr.SpriteFrame {
    const pic = !mode.asm && picture.data;
    const scroll = pic && pic.anim?.fits ? scrollFrame(pic.anim.lay, SCROLL_BASE, pictureState(pic)) : null;
    return {
        ...(scroll ?? {}),
        sprites: scene.sprites.map(s => { const p = shown(s.pos); return { ch: channelOf(s), x: p.x, y: p.y, words: IMG_WORDS.get(shown(s.img))! }; }),
        pairColours: scene.pairColours.map(cs => cs.map(tr => shown(tr))),
        planes: pic ? pic.planes : 1,
        colours: pic ? pic.palette : [Spr.BG_COLOUR, Spr.BG_COLOUR],
    };
}

// --- the picture: an exported picture as the playfield, behind the sprites (god mode) -----------------
export interface PictureData {
    w: number; h: number; px: Uint8Array; palette: number[]; planes: number;
    /** A layer export's animation (its keys file) and the buffer and copper cost it needs; the picture's x, y move it as a whole. */
    keys?: KeysFile; anim?: AnimCost;
}
/** file: its file in the project (demo/img/...); x, y: where its top left sits on the screen; data: its pixels, once read. */
export const picture = { file: null as string | null, x: 0, y: 0, data: null as PictureData | null };
/** An animated picture's state at the current frame: its keys (holding the last value), moved by the picture's x, y. */
export function pictureState(d: PictureData): ScrollState {
    const s = animState(d.keys!, Math.min(time.t, d.keys!.length - 1));
    return { ...s, x: s.x + picture.x, y: s.y + picture.y };
}
/** The picture placed on the 320 x 256 screen (colour 0 around it). */
function screenPixels(d: PictureData): Uint8Array {
    const out = new Uint8Array(Amigo.PIC_W * Amigo.PIC_H);
    for (let y = Math.max(0, picture.y); y < Math.min(Amigo.PIC_H, picture.y + d.h); y++)
        for (let x = Math.max(0, picture.x); x < Math.min(Amigo.PIC_W, picture.x + d.w); x++) out[y * Amigo.PIC_W + x] = d.px[(y - picture.y) * d.w + x - picture.x];
    return out;
}
/** Writes the picture's bitplanes into chip RAM (or the empty plane without one). Not in asm mode: the player owns the screen there. */
function applyPicture(): void { if (W && loop?.ready && !mode.asm) writePicture(W.vAmigaHook); }
function writePicture(E: Amigo.VAmigaHook): void {
    const d = picture.data;
    if (d?.anim) {
        if (!d.anim.fits) { PF.clearPlayfield(E); return; }
        PF.writePlanes(E, scrollChunky(d.anim.lay, d.px), d.anim.lay.rowBytes * 8, d.anim.lay.rows, d.planes, SCROLL_BASE);
    } else if (d) PF.writePlayfield(E, screenPixels(d), d.planes); else PF.clearPlayfield(E);
}
/** Sets the scene's picture (null: none). `data` is its pixels as read from the file (null: not read). */
export function setPicture(file: string | null, data: PictureData | null, x = picture.x, y = picture.y): void {
    picture.file = file; picture.data = data; picture.x = Math.round(x); picture.y = Math.round(y);
    applyPicture(); refresh();
}
export function setPicturePos(x: number, y: number): void {
    if (locked() || (x === picture.x && y === picture.y)) return;
    picture.x = Math.round(x); picture.y = Math.round(y);
    if (!picture.data?.anim) applyPicture();                  // an animated picture moves by its copper list: the buffer stays
    refresh();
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
    if (!W || !loop?.ready || on === mode.asm || ai.busy) return;
    const E = W.vAmigaHook;
    if (on) {
        if (!playerCode) playerCode = new Uint8Array(await (await fetch('player.bin')).arrayBuffer());
        hot.clear();
        Spr.writeSpriteFrame(E, { ...frameAt(), top: undefined, lines: undefined }); // a list with the plain fetch and scroll
        PF.clearPlayfield(E); Spr.plainFetch(E);               // the player draws its own screen
        Player.loadPlayer(E, playerCode);
        Player.writePlayerScene(E, playerScene(), true);
        mode.asm = true; mode.compare = '';
        Player.setHook(E, true);
        if (!time.playing) asmFrame();
    } else {
        Player.setHook(E, false);
        mode.asm = false; mode.compare = '';
        Spr.setupSpriteScreen(E); Spr.startSpriteScreen(E);
        applyPicture();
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
            writePicture(E);
            changed();
        },
        () => {
            if (mode.asm) {                                     // the player runs the scene: follow its time
                const p = Player.playerTime(E);
                mode.cost = Player.hookCost(E) / Player.FRAME_CLOCKS * 100;
                if (p.t !== time.t || p.playing !== time.playing) { time.t = p.t; if (p.playing !== time.playing) { time.playing = p.playing; changed(); } }
                if (time.playing) { pictureDirty = true; mode.compare = ''; }
                Song.follow(time.t, time.playing);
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
            Song.follow(time.t, time.playing);
            Spr.writeSpriteFrame(E, frameAt());
        });
}

export function setStatus(s: string): void { ui.status = s; changed(); }

// --- song (music) ---------------------------------------------------------------------
/** Loads a MOD file's bytes as the song. A file that can't be played leaves the old song and says why. */
export function loadSong(data: ArrayBuffer, name: string): void {
    try { Song.loadSong(data, name); undo.length = 0; }
    catch (e) { Song.song.msg = 'song: ' + (e as Error).message; }
    Song.follow(time.t, time.playing);
    changed();
}
// The song was rendered again after an edit. An edit to the song's speed or jumps moves rows in time:
// stay on the row that was being played (or the nearest one that is still played).
Song.song.onRender = (before) => {
    const now = Song.song.render!, i = visitAt(before, Song.secOf(time.t));
    if (i >= 0 && !time.playing) {
        const is = (v: number) => v >= 0 && v < now.visitSec.length && now.visitOrder[v] === before.visitOrder[i] && now.visitRow[v] === before.visitRow[i];
        let v = Math.min(i, now.visitSec.length - 1);
        for (let d = 0; d < now.visitSec.length; d++) { if (is(i + d)) { v = i + d; break; } if (is(i - d)) { v = i - d; break; } }
        const f = Song.frameOfVisit(v);
        if (f !== null && f !== time.t && f >= 0 && f <= time.end) { seek(f); return; }
    }
    Song.follow(time.t, time.playing);
    changed();
};

// Pattern editing. Only while paused and in god mode; every write can be undone (Ctrl+Z in the pattern view).
const undo: { pattern: number; index: number; before: Cell; group: number }[] = [];
let undoGroup = 0, stroke = false;                    // a stroke (one drag) is undone as a whole
export function beginStroke(): void { undoGroup++; stroke = true; }
export function endStroke(): void { stroke = false; }
export const canEditSong = (): boolean => !locked() && !time.playing && !!Song.song.mod;
function writeCell(pattern: number, index: number, patch: Partial<Cell>): boolean {
    const mod = Song.song.mod;
    if (!canEditSong() || !mod) return false;
    const before = mod.patterns[pattern][index], after = { ...before, ...patch };
    if (after.period === before.period && after.sample === before.sample && after.effect === before.effect && after.param === before.param) return false;
    if (!stroke) undoGroup++;
    undo.push({ pattern, index, before, group: undoGroup });
    if (undo.length > 5000) undo.shift();
    Song.setCell(pattern, index, after);
    return true;
}
/** Changes fields of one pattern cell (index = row * 4 + channel). */
export function editCell(pattern: number, index: number, patch: Partial<Cell>): boolean {
    const done = writeCell(pattern, index, patch);
    if (done) { Song.refreshVolumes(); changed(); }
    return done;
}
export function undoSongEdit(): void {
    const mod = Song.song.mod;
    if (!canEditSong() || !mod || !undo.length) return;
    const g = undo[undo.length - 1].group;
    while (undo.length && undo[undo.length - 1].group === g) { const u = undo.pop()!; Song.setCell(u.pattern, u.index, u.before); }
    Song.refreshVolumes();
    changed();
}
/** A row's cell on a channel can take a volume command: it is empty, or holds one already. */
export const volumeFree = (c: Cell): boolean => c.effect === 0xC || (c.effect === 0 && c.param === 0);
/** The cell a played row (visit) has on a channel, with where it is in the pattern data. */
export function cellOfVisit(visit: number, ch: number): { pattern: number; index: number; cell: Cell } | null {
    const mod = Song.song.mod, r = Song.song.render;
    if (!mod || !r || visit < 0 || visit >= r.visitSec.length) return null;
    const pattern = mod.orders[r.visitOrder[visit]], index = r.visitRow[visit] * 4 + ch;
    return { pattern, index, cell: mod.patterns[pattern][index] };
}
/**
 * Draws a channel's volume from one played row to another (0-64 at each end, a straight line between), as Cxx
 * commands. Rows that hold another effect keep it. The volume curves follow at once, the sound with the next render.
 */
export function strokeVolume(ch: number, fromVisit: number, fromVol: number, toVisit: number, toVol: number): void {
    const steps = Math.abs(toVisit - fromVisit), dir = Math.sign(toVisit - fromVisit);
    let any = false;
    for (let k = 0; k <= steps; k++) {
        const at = cellOfVisit(fromVisit + dir * k, ch);
        if (!at || !volumeFree(at.cell)) continue;
        const vol = steps ? fromVol + (toVol - fromVol) * k / steps : toVol;
        if (writeCell(at.pattern, at.index, { effect: 0xC, param: Math.max(0, Math.min(64, Math.round(vol))) })) any = true;
    }
    if (any) { Song.refreshVolumes(); changed(); }
}
/** Takes the volume command off a played row. */
export function clearRowVolume(visit: number, ch: number): void {
    const at = cellOfVisit(visit, ch);
    if (at && at.cell.effect === 0xC) editCell(at.pattern, at.index, { effect: 0, param: 0 });
}
/** Moves time to the start of a played row (visit = index in the render's row list). False when that is off the timeline. */
export function seekVisit(visit: number): boolean {
    const f = Song.frameOfVisit(visit);
    if (f === null || f < 0 || f > time.end) return false;
    if (time.playing) play(false);
    seek(f);
    return true;
}
export function setPatCursor(ch: number, col: number): void { ui.pat = { ch: (ch + 4) % 4, col: Math.max(0, Math.min(5, col)) }; changed(); }
export function setSongSample(n: number): void { Song.song.sample = Math.max(1, Math.min(31, n)); changed(); }
export function setSongOctave(n: number): void { Song.song.octave = n <= 1 ? 1 : 2; changed(); }
/** Downloads the song as a MOD file, with the pattern data as it is now. */
export function saveSong(): void {
    Song.flush();
    const bytes = Song.fileBytes();
    if (!bytes) return;
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.href = url; a.download = Song.song.name.replace(/\.[^.]*$/, '') + '.mod';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    Song.markSaved();
    changed();
}
export function toggleSongOpen(): void { ui.songOpen = !ui.songOpen; changed(); }
export function toggleSongTall(): void { ui.songTall = !ui.songTall; changed(); }
/** The time slider is held: with "sound while scrubbing" on, every move plays a short bit of the song. */
export function setScrubbing(on: boolean): void { ui.scrubbing = on; }
export function setSongScrub(on: boolean): void { Song.song.scrub = on; changed(); }
export function setSongMute(on: boolean): void { Song.setMute(on); changed(); }
/** Moves the song on the timeline (seconds; negative = it started before the timeline). */
export function setSongOffset(seconds: number): void {
    if (!isFinite(seconds)) return;
    Song.song.offset = Math.round(seconds * FPS);
    Song.follow(time.t, time.playing);
    changed();
}

// --- AI keys (one shot, object level) ------------------------------------------------
const copyTrack = <T>(tr: Track<T>): Track<T> => {
    const cp = (v: T): T => (v && typeof v === 'object' ? { ...v } : v);
    return { kind: tr.kind, value: cp(tr.value), keys: tr.keys.map(k => ({ t: k.t, v: cp(k.v), ease: k.ease })) };
};
const setTrack = <T>(tr: Track<T>, from: Track<T>): void => { tr.value = from.value; tr.keys = from.keys; };
const ctxTrack = <T>(tr: Track<T>): { static: T } | { keys: Key<T>[] } => tr.keys.length ? { keys: tr.keys } : { static: tr.value };

export function setPrompt(s: Sprite, text: string): void { if (!locked()) { s.prompt = text; changed(); } }

let aiAbort: AbortController | null = null;
/**
 * Runs the sprite's prompt: the editor locks, the AI writes all the sprite's
 * tracks (its position, image and its pair's colours) in one go, the editor
 * unlocks. The keys from before are kept for one Revert.
 */
export async function aiRun(s: Sprite): Promise<void> {
    if (locked() || !s.prompt.trim()) return;
    const cols = scene.pairColours[s.pair];
    const partner = spritesOnPair(s.pair).find(o => o !== s);
    hot.clear(); ui.key = null;
    ai.busy = true; ai.started = performance.now(); ai.msg = ''; ai.kind = 'info';
    aiAbort = new AbortController();
    changed();
    try {
        const r = await AI.run({
            name: s.name, frames: time.end + 1, image: valueAt(s.img, time.t),
            sharesColoursWith: partner ? partner.name : null,
            pos: ctxTrack(s.pos), colours: cols.map(ctxTrack), img: ctxTrack(s.img),
        }, s.prompt, aiAbort.signal);
        if (!scene.sprites.includes(s)) throw new Error('the sprite is gone');
        ai.revert = { id: s.id, pair: s.pair, pos: copyTrack(s.pos), img: copyTrack(s.img), cols: cols.map(copyTrack) };
        const k = r.checked.keys;
        // a track with no usable key stays as it was
        if (k.pos.length) s.pos.keys = k.pos;
        if (k.img.length) s.img.keys = k.img;
        cols.forEach((tr, i) => { if (k.cols[i].length) tr.keys = k.cols[i]; });
        const n = k.pos.length + k.img.length + k.cols.reduce((a, c) => a + c.length, 0);
        const secs = ((performance.now() - ai.started) / 1000).toFixed(1);
        ai.msg = `AI: ${n} keys in ${secs} s · ${r.inTokens} + ${r.outTokens} tokens` + (r.checked.fixes ? ` · ${r.checked.fixes} values fixed` : '');
        ai.kind = r.checked.fixes ? 'warn' : 'ok';
    } catch (e) {
        const cancelled = (e as Error).name === 'AbortError';
        ai.msg = 'AI: ' + (cancelled ? 'cancelled' : (e as Error).message);
        ai.kind = cancelled ? 'info' : 'error';
    } finally {
        ai.busy = false; aiAbort = null;
        refresh();
    }
}
export function aiCancel(): void { aiAbort?.abort(); }
/** Puts back the keys from before the last AI run. */
export function aiRevert(): void {
    const r = ai.revert;
    const s = r && scene.sprites.find(x => x.id === r.id);
    if (locked() || !r || !s) return;
    setTrack(s.pos, r.pos); setTrack(s.img, r.img);
    scene.pairColours[r.pair].forEach((tr, i) => setTrack(tr, r.cols[i]));
    ai.revert = null; ai.msg = 'AI: reverted'; ai.kind = 'info';
    hot.clear(); ui.key = null;
    refresh();
}
