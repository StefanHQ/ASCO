/*
 * The song: a MOD rendered once to PCM (Amigo's mod.ts) and played through
 * WebAudio. Timeline frame t is song second (t - offset) / 50, so time moves the
 * song and a scrub is a lookup. Audio follows the timeline: started when it
 * plays, restarted when the two drift apart (the emulator's frame clock and the
 * audio clock are not the same clock). Plain TypeScript, no React.
 */
import { parseMod, renderMod, visitAt, encodeMod, rescanVolumes, PAULA_PAL, type Mod, type Render, type Cell } from '../../amigo/src/mod';
import defaultUrl from '../mod-music/elysium.mod?url';

export const FPS = 50;
export const defaultSongUrl = defaultUrl;

export const song = {
    mod: null as Mod | null,
    render: null as Render | null,
    name: '',
    /** Timeline frame where the song starts (can be negative: the song then started before the timeline). */
    offset: 0,
    msg: '',
    /** Sound while scrubbing: dragging the time slider plays short bits of the song. */
    scrub: false,
    mute: false,
    /** The file the song came from: Save writes it back with the pattern data as it is now. */
    data: null as ArrayBuffer | null,
    /** The pattern was edited since it was loaded or saved. */
    dirty: false,
    /** Pattern editing: the sample a new note gets (1-31), and the keyboard's low octave (1 or 2). */
    sample: 1,
    octave: 1,
    /** Called when the song was rendered again after an edit, with the render it replaces. */
    onRender: null as ((before: Render) => void) | null,
};

let ctx: AudioContext | null = null, buf: AudioBuffer | null = null, src: AudioBufferSourceNode | null = null, base = 0;
let master: GainNode | null = null;                                  // everything goes through it: the mute switch
let grain: { s: AudioBufferSourceNode; g: GainNode } | null = null;   // the short bit played while scrubbing
const GRAIN = 0.12, FADE = 0.008;                                      // seconds

/** Browsers keep audio silent until the page gets a click or key. */
function unlock(): void { if (ctx && ctx.state !== 'running') void ctx.resume(); }
addEventListener('pointerdown', unlock, true);
addEventListener('keydown', unlock, true);

function stopSrc(): void {
    if (!src) return;
    const s = src; src = null;
    try { s.stop(); } catch { /* not started yet */ }
    s.disconnect();
}

function setRender(r: Render): void {
    if (!ctx) { ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = song.mute ? 0 : 1; master.connect(ctx.destination); }
    buf = ctx.createBuffer(2, Math.max(1, r.frames), r.rate);
    buf.copyToChannel(r.left, 0);
    buf.copyToChannel(r.right, 1);
    song.render = r;
    song.msg = `${song.name}${song.dirty ? ' (edited)' : ''}: ${r.seconds.toFixed(1)} s`;
}

/** Parses and renders a MOD (about a quarter of a second for 4 minutes). Throws on a file it can't play. */
export function loadSong(data: ArrayBuffer, name: string): void {
    const mod = parseMod(data), r = renderMod(mod, 44100);
    stopSrc(); clearTimeout(later); pending = false;
    song.mod = mod; song.name = name; song.data = data; song.dirty = false;
    song.sample = mod.patterns[mod.orders[0]].find(c => c.sample > 0 && c.sample <= 31)?.sample ?? 1;   // the song's first sample
    setRender(r);
}

/** No song: the scene has none. */
export function unloadSong(): void {
    stopSrc(); clearTimeout(later); pending = false;
    song.mod = null; song.render = null; song.name = ''; song.data = null; song.dirty = false; song.msg = '';
}

// --- editing ---------------------------------------------------------------------
let later = 0, pending = false;

/** Renders the song again now, if an edit is waiting for it. */
export function flush(): void {
    clearTimeout(later);
    if (!pending || !song.mod) return;
    pending = false;
    stopSrc();
    const before = song.render!;
    setRender(renderMod(song.mod, 44100));
    song.onRender?.(before);
}

/**
 * Writes one pattern cell. The pattern view and the note lanes show it at once; the sound and the waveforms
 * follow a moment later (a render takes about a quarter of a second, so fast typing waits for a pause).
 */
export function setCell(pattern: number, index: number, cell: Cell): void {
    if (!song.mod) return;
    song.mod.patterns[pattern][index] = cell;
    song.dirty = true; pending = true;
    clearTimeout(later);
    later = window.setTimeout(flush, 250);
}

/** After a volume edit: the volume curves at once (the sound and the waveforms follow with the next render). */
export function refreshVolumes(): void {
    if (song.mod && song.render) rescanVolumes(song.mod, song.render);
}

/** The song as a MOD file (the loaded file with today's pattern data). */
export function fileBytes(): ArrayBuffer | null {
    return song.mod && song.data ? encodeMod(song.mod, song.data) : null;
}

/** The file was saved: the song is no longer "edited". */
export function markSaved(): void {
    song.dirty = false;
    if (song.render) song.msg = `${song.name}: ${song.render.seconds.toFixed(1)} s`;
}

/** Timeline frame where row visit i starts (the first whole frame inside the row); null when it is off the song. */
export function frameOfVisit(i: number): number | null {
    const r = song.render;
    if (!r || i < 0 || i >= r.visitSec.length) return null;
    let f = Math.ceil(song.offset + r.visitSec[i] * FPS - 1e-6);
    if (visitAt(r, secOf(f)) !== i) f++;
    return visitAt(r, secOf(f)) === i ? f : null;
}

/** Plays one note of a sample (1-31), as typing it in the pattern does. */
export function audition(sample: number, period: number): void {
    const s = song.mod?.samples[sample - 1];
    if (!ctx || !master || ctx.state !== 'running' || !s || s.data.length < 2 || period <= 0) return;
    const b = ctx.createBuffer(1, s.data.length, 44100), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = s.data[i] / 128;
    const src1 = ctx.createBufferSource(), g = ctx.createGain(), now = ctx.currentTime;
    src1.buffer = b; src1.playbackRate.value = PAULA_PAL / period / 44100;
    if (s.loopLen > 0) { src1.loop = true; src1.loopStart = s.loopStart / 44100; src1.loopEnd = (s.loopStart + s.loopLen) / 44100; }
    g.gain.setValueAtTime(s.volume / 64 * 0.5, now); g.gain.setValueAtTime(s.volume / 64 * 0.5, now + 0.45); g.gain.linearRampToValueAtTime(0, now + 0.5);
    src1.connect(g); g.connect(master);
    src1.start(now); src1.stop(now + 0.52);
    src1.onended = () => { src1.disconnect(); g.disconnect(); };
}

export const secOf = (t: number): number => (t - song.offset) / FPS;

/** Where the song is at timeline frame t: the row being played, or null before the song starts or without one. */
export function rowAt(t: number): { visit: number; order: number; row: number; pattern: number } | null {
    const r = song.render, m = song.mod;
    if (!r || !m) return null;
    const i = visitAt(r, secOf(t));
    if (i < 0) return null;
    return { visit: i, order: r.visitOrder[i], row: r.visitRow[i], pattern: m.orders[r.visitOrder[i]] };
}

/** Called whenever time moves or play changes: keeps the audio in step with the timeline. */
export function follow(t: number, playing: boolean): void {
    if (!ctx || !buf) return;
    if (!playing) { stopSrc(); return; }
    stopGrain();
    const sec = secOf(t);
    if (sec >= buf.duration) { stopSrc(); return; }
    if (ctx.state !== 'running') { stopSrc(); return; }            // silent until the first click; the next frame tries again
    if (src && Math.abs(ctx.currentTime - base - sec) <= 3 / FPS) return;
    stopSrc();
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(master!);
    base = ctx.currentTime - sec;                                   // audio position = currentTime - base
    s.start(ctx.currentTime + Math.max(0, -sec), Math.max(0, sec));
    s.onended = () => { if (src === s) src = null; };
    src = s;
}

export function setMute(on: boolean): void {
    song.mute = on;
    if (master) master.gain.value = on ? 0 : 1;
}

function stopGrain(): void {
    if (!grain || !ctx) return;
    const { s, g } = grain; grain = null;
    const now = ctx.currentTime;
    g.gain.cancelScheduledValues(now); g.gain.setValueAtTime(g.gain.value, now); g.gain.linearRampToValueAtTime(0, now + FADE);
    try { s.stop(now + FADE + 0.002); } catch { /* already over */ }
}

/** Sound while scrubbing: a short bit of the song from frame t (the one before it fades out). */
export function scrubTo(t: number): void {
    if (!song.scrub || !ctx || !buf || !master || ctx.state !== 'running') return;
    stopGrain();
    const sec = secOf(t);
    if (sec < 0 || sec >= buf.duration) return;
    const now = ctx.currentTime, s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = buf;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(1, now + FADE);
    g.gain.setValueAtTime(1, now + GRAIN - FADE); g.gain.linearRampToValueAtTime(0, now + GRAIN);
    s.connect(g); g.connect(master);
    s.start(now, sec); s.stop(now + GRAIN + 0.002);
    s.onended = () => { s.disconnect(); g.disconnect(); if (grain?.s === s) grain = null; };
    grain = { s, g };
}
