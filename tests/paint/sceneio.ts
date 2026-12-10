/*
 * Demo scenes as files: demo/scenes/<name>.scene in the project (JSON). A scene holds
 * its sprites with their keys, the pair colours, its length, its song (a file in the
 * project's demo/snd/, or the built-in test song) with the song's start, and its
 * sketch link (a paint document in proto/, shown over the demo, and its opacity).
 * The browser also keeps its own copy, so a reload does not lose the scene.
 * Without a project, Save downloads the scene file.
 */
import { animCost, type KeysFile } from './pexport';
import * as Eng from './engine';
import * as Song from './song';
import * as Pr from './project';
import * as P from './pstore';
import { kvGet, kvSet } from './pfile';
import { IMG_NAMES, type ImgName } from './images';
import type { Track, Pos, Ease } from './keys';
import { EASES } from './keys';
import { defaultSongUrl } from './song';
import { decodeIndexedPng } from './png';
import { MAX_PLANES } from '../../amigo/src/playfield';

export const BUILT_IN_SONG = 'elysium.mod';
export const sc = {
    name: 'scene',
    /** Its file in the project (demo/scenes/<name>.scene), once saved or opened there. */
    file: null as string | null,
    /** The song's file in the project (demo/snd/...), or null for the built-in test song (or none). */
    songFile: null as string | null,
    /** The scene as it was last saved or opened: compared to tell whether it changed. */
    saved: '',
    msg: '',
    /** Asked before something that would lose unsaved changes. */
    ask: null as { text: string; yes: string; ok: () => void } | null,
};
let version = 0;
const subs = new Set<() => void>();
export const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const getVersion = () => version;
function changed(): void { version++; for (const fn of subs) fn(); Eng.changed(); }
function say(m: string): void { sc.msg = m; changed(); }

// --- the file format ---
interface SceneFile {
    format: 'asco-scene'; version: 1; name: string; length: number;
    sprites: { id: number; name: string; pair: number; pos: Track<Pos>; img: Track<ImgName>; prompt: string }[];
    pairColours: Track<number>[][];
    song: { file: string | null; name: string; offset: number } | null;
    sketch: { file: string | null; on: boolean; alpha: number };
    picture: { file: string; x: number; y: number } | null;
}
export function serialize(): string {
    const f: SceneFile = {
        format: 'asco-scene', version: 1, name: sc.name, length: Eng.time.end + 1,
        sprites: Eng.scene.sprites.map(s => ({ id: s.id, name: s.name, pair: s.pair, pos: s.pos, img: s.img, prompt: s.prompt })),
        pairColours: Eng.scene.pairColours,
        song: Song.song.mod ? { file: sc.songFile, name: Song.song.name, offset: Song.song.offset } : null,
        sketch: { file: P.st.overlay.file, on: P.st.overlay.on, alpha: P.st.overlay.alpha },
        picture: Eng.picture.file ? { file: Eng.picture.file, x: Eng.picture.x, y: Eng.picture.y } : null,
    };
    return JSON.stringify(f, null, 1);
}
export const isDirty = (): boolean => serialize() !== sc.saved || Song.song.dirty;

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);
function track<T>(v: unknown, kind: Track<T>['kind'], ok: (x: unknown) => x is T, dflt: T): Track<T> {
    const r = (v && typeof v === 'object' ? v : {}) as { value?: unknown; keys?: unknown };
    const keys = Array.isArray(r.keys) ? r.keys.filter((k): k is { t: number; v: T; ease: Ease } => !!k && isNum((k as { t: unknown }).t) && ok((k as { v: unknown }).v))
        .map(k => ({ t: Math.round(k.t), v: k.v, ease: EASES.includes(k.ease) ? k.ease : kind === 'img' ? 'hold' as Ease : 'linear' as Ease })) : [];
    keys.sort((a, b) => a.t - b.t);
    return { kind, value: ok(r.value) ? r.value : dflt, keys };
}
const isPos = (v: unknown): v is Pos => !!v && isNum((v as Pos).x) && isNum((v as Pos).y);
const isImg = (v: unknown): v is ImgName => IMG_NAMES.includes(v as ImgName);
const isCol = (v: unknown): v is number => isNum(v) && v >= 0 && v <= 0xFFF;

/** Reads a scene file. Throws with a plain reason when it is not one. */
export function parse(text: string): SceneFile {
    let j: Record<string, unknown>;
    try { j = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error('not a scene file'); }
    if (j.format !== 'asco-scene' || !Array.isArray(j.sprites)) throw new Error('not a scene file');
    if (j.version !== 1) throw new Error('made by a newer version (' + String(j.version) + ')');
    const dpc = Eng.defaultPairColours();
    const pc = Array.isArray(j.pairColours) ? j.pairColours : [];
    const pairs = [0, 0, 0, 0];
    const sprites = (j.sprites as Record<string, unknown>[]).flatMap((r, i) => {
        const pair = isNum(r.pair) && r.pair >= 0 && r.pair < Eng.PAIRS ? Math.floor(r.pair) : -1;
        if (pair < 0 || pairs[pair] >= 2) return [];                   // the hardware has two sprites per pair
        pairs[pair]++;
        return [{ id: isNum(r.id) ? r.id : i + 1, name: String(r.name ?? 'Sprite ' + (i + 1)), pair, prompt: String(r.prompt ?? ''),
            pos: track<Pos>(r.pos, 'pos', isPos, { x: 152, y: 120 }), img: track<ImgName>(r.img, 'img', isImg, 'bubble') }];
    });
    const song = j.song && typeof j.song === 'object' ? j.song as Record<string, unknown> : null;
    const sk = (j.sketch && typeof j.sketch === 'object' ? j.sketch : {}) as Record<string, unknown>;
    const pic = (j.picture && typeof j.picture === 'object' ? j.picture : null) as Record<string, unknown> | null;
    return {
        format: 'asco-scene', version: 1, name: String(j.name ?? 'scene'), length: isNum(j.length) ? j.length : 500, sprites,
        pairColours: dpc.map((cs, p) => cs.map((d, k) => track<number>((pc[p] as unknown[] | undefined)?.[k], 'colour', isCol, d.value))),
        song: song ? { file: typeof song.file === 'string' ? song.file : null, name: String(song.name ?? ''), offset: isNum(song.offset) ? song.offset : 0 } : null,
        sketch: { file: typeof sk.file === 'string' ? sk.file : null, on: sk.on === true, alpha: isNum(sk.alpha) ? sk.alpha : 30 },
        picture: pic && typeof pic.file === 'string' ? { file: pic.file, x: isNum(pic.x) ? pic.x : 0, y: isNum(pic.y) ? pic.y : 0 } : null,
    };
}

/** Puts a read scene in place, and loads its song. */
async function apply(f: SceneFile, file: string | null): Promise<void> {
    if (!Eng.replaceScene(f.sprites.map(s => ({ ...s })), f.pairColours, f.length - 1)) { say('switch to god mode to open a scene'); return; }
    sc.name = f.name; sc.file = file;
    P.setOverlay({ file: f.sketch.file, on: f.sketch.on, alpha: f.sketch.alpha });
    await setPicture(f.picture?.file ?? null, f.picture?.x ?? 0, f.picture?.y ?? 0);
    await applySong(f.song);
    sc.saved = serialize();
    changed();
}
async function applySong(s: SceneFile['song']): Promise<void> {
    const before = sc.songFile;
    sc.songFile = s?.file ?? null;
    try {
        if (!s) Song.unloadSong();
        else if (s.file) {
            if (!Pr.proj.dir) { Song.unloadSong(); say('the song ' + s.file + ' is in the project: open the project folder'); return; }
            Eng.loadSong(await (await Pr.readFile(s.file)).arrayBuffer(), s.name);
        } else if (s.name === BUILT_IN_SONG && (Song.song.name !== BUILT_IN_SONG || before !== null || Song.song.dirty)) Eng.loadSong(await (await fetch(defaultSongUrl)).arrayBuffer(), BUILT_IN_SONG);
        if (s) Eng.setSongOffset(s.offset / Eng.FPS);
    } catch (e) { Song.unloadSong(); say('song ' + (s?.file ?? s?.name) + ': ' + (e as Error).message); }
    Eng.changed();
}

// --- the picture (a file in demo/img/, shown as the playfield) ---
/** Sets the scene's picture and reads it (null: none). A file that can't be shown leaves it set, with the reason. */
export async function setPicture(file: string | null, x = Eng.picture.x, y = Eng.picture.y): Promise<void> {
    if (!file) { Eng.setPicture(null, null, 0, 0); return; }
    if (!Pr.proj.dir) { Eng.setPicture(file, null, x, y); say('the picture ' + file + ' is in the project: open the project folder'); return; }
    try {
        const d = await decodeIndexedPng(await (await Pr.readFile(file)).arrayBuffer());
        let top = 0;
        for (let i = 0; i < d.px.length; i++) if (d.px[i] > top) top = d.px[i];
        if (top >= 1 << MAX_PLANES) throw new Error(`it uses colour ${top}: the playfield has at most 32 (5 planes)`);
        const planes = Math.max(1, Math.ceil(Math.log2(Math.max(2, d.palette.length, top + 1))));
        if (planes > MAX_PLANES) throw new Error(`its palette has ${d.palette.length} colours: at most 32`);
        const palette = Array.from({ length: 1 << planes }, (_, i) => d.palette[i] ?? 0);
        const pic: Eng.PictureData = { w: d.w, h: d.h, px: d.px, palette, planes };
        // a layer export: its animation next to it
        const kf = P.keysPath(file);
        if (await Pr.exists(kf)) {
            const k = JSON.parse(await Pr.readText(kf)) as KeysFile;
            if (k.format !== 'asco-keys' || k.w !== d.w || k.h !== d.h) throw new Error(kf + ' does not belong to this picture: save the paint document again');
            pic.keys = k; pic.anim = animCost({ ...pic, colours: 0 }, k);
            if (!pic.anim.fits) say(`picture ${file}: its scroll buffer needs ${(pic.anim.lay.bytes / 1024).toFixed(1)} KB, at most 128`);
        }
        Eng.setPicture(file, pic, x, y);
        if (!pic.anim || pic.anim.fits) { sc.msg = ''; changed(); }
    } catch (e) { Eng.setPicture(file, null, x, y); say('picture ' + file + ': ' + (e as Error).message); }
}
// the picture was exported again (a paint document saved): show the new one
Pr.whenWritten(path => { const f = Eng.picture.file; if (f && (path === f || path === P.keysPath(f))) void setPicture(f); });
Pr.whenOpened(() => { if (Eng.picture.file && !Eng.picture.data) void setPicture(Eng.picture.file); });

// --- actions ---
/** Asks first when the scene has unsaved changes. */
function guard(what: string, ok: () => void): void {
    if (!isDirty()) { ok(); return; }
    sc.ask = { text: `${sc.name} has unsaved changes. ${what} anyway?`, yes: what, ok }; changed();
}
export function answer(yes: boolean): void { const a = sc.ask; sc.ask = null; changed(); if (yes && a) a.ok(); }

export function newScene(): void {
    guard('New scene', async () => {
        const name = Pr.proj.dir ? (await Pr.freeName('demo/scenes', 'scene', '.scene')).replace(/\.scene$/, '') : 'scene';
        await apply({ format: 'asco-scene', version: 1, name, length: 500, sprites: [], pairColours: Eng.defaultPairColours(),
            song: Song.song.mod ? { file: sc.songFile, name: Song.song.name, offset: 0 } : null,      // the new scene keeps the song
            sketch: { file: null, on: false, alpha: 30 }, picture: null }, null);
        sc.saved = ''; say('new scene ' + name);
    });
}
export function openScene(path: string): void {
    guard('Open ' + path, async () => {
        try { await apply(parse(await Pr.readText(path)), path); say('opened ' + path); }
        catch (e) { say('open ' + path + ': ' + (e as Error).message); }
    });
}
export function setSceneName(name: string): void {
    const n = name.trim().replace(/[^A-Za-z0-9 _.-]/g, '').replace(/\.scene$/i, '');
    if (n && n !== sc.name) { sc.name = n; changed(); }
}
/** Saves the scene: into the project as demo/scenes/<name>.scene (with its edited song), or as a download without one. */
export async function saveScene(): Promise<void> {
    Song.flush();
    if (!Pr.proj.dir) {
        const a = document.createElement('a'), url = URL.createObjectURL(new Blob([serialize()], { type: 'application/json' }));
        a.href = url; a.download = sc.name + '.scene'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        sc.saved = serialize(); say('downloaded ' + sc.name + '.scene');
        return;
    }
    const path = 'demo/scenes/' + sc.name + '.scene', old = sc.file;
    try {
        if (path !== old && await Pr.exists(path)) { say(path + ' is another scene: rename this one first'); return; }
        // the song: an edited one is written back; the built-in one is copied into the project once edited
        if (Song.song.mod && Song.song.dirty) {
            const bytes = Song.fileBytes()!;
            if (!sc.songFile) sc.songFile = 'demo/snd/' + Song.song.name.replace(/\.[^.]*$/, '') + '.mod';
            await Pr.writeFile(sc.songFile, new Blob([bytes]));
            Song.markSaved();
        }
        await Pr.writeFile(path, serialize());
        if (old && old !== path && old.startsWith('demo/scenes/') && await Pr.exists(old)) await Pr.removeFile(old);
        sc.file = path; sc.saved = serialize();
        say('saved ' + path + (old && old !== path ? ' (was ' + old + ')' : ''));
    } catch (e) { say('save: ' + (e as Error).message); }
}
/** A MOD file picked by Load MOD: in a project it is copied into demo/snd/ (what god mode plays). */
export async function loadSongFile(f: File): Promise<void> {
    const bytes = await f.arrayBuffer();
    Eng.loadSong(bytes, f.name);
    if (Song.song.name !== f.name) return;                   // it could not be played
    sc.songFile = null;
    if (Pr.proj.dir) {
        try { const path = 'demo/snd/' + f.name; await Pr.writeFile(path, new Blob([bytes])); sc.songFile = path; say('song copied to ' + path); }
        catch (e) { say('song: ' + (e as Error).message); }
    }
    changed();
}

// --- the browser's own copy, and the scene from the last visit ---
if (typeof indexedDB !== 'undefined') {
    let timer = 0, ready = false, last = '';
    kvGet<{ text: string; file: string | null; saved: string }>('scene').then(async k => {
        if (!k) {                                                    // a first visit: the built-in test song
            Eng.loadSong(await (await fetch(defaultSongUrl)).arrayBuffer(), BUILT_IN_SONG);
            return;
        }
        const f = parse(k.text);
        // the song file is in the project: wait for it to open (the built-in song loads anyway)
        const songLater = f.song?.file ? f.song : null;
        await apply({ ...f, song: songLater ? null : f.song }, k.file);
        sc.saved = k.saved; sc.songFile = f.song?.file ?? null;
        if (songLater) {
            const load = () => { if (Pr.proj.dir) void applySong(songLater).then(() => { sc.saved = k.saved; changed(); }); };
            if (Pr.proj.dir) load(); else Pr.whenOpened(load);
        }
    }).catch(() => { /* nothing kept */ }).finally(() => { ready = true; last = serialize() + sc.saved; });
    Eng.subscribe(() => {
        if (!ready) return;
        clearTimeout(timer);
        timer = window.setTimeout(() => {
            const text = serialize();
            if (text + sc.saved === last) return;
            last = text + sc.saved;
            kvSet('scene', { text, file: sc.file, saved: sc.saved }).catch(() => { /* not kept this time */ });
        }, 800);
    });
}
