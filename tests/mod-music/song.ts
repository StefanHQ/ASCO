/*
 * The song: a MOD rendered once to PCM (Amigo's mod.ts) and played through
 * WebAudio. Timeline frame t is song second (t - offset) / 50, so time moves the
 * song and a scrub is a lookup. Audio follows the timeline: started when it
 * plays, restarted when the two drift apart (the emulator's frame clock and the
 * audio clock are not the same clock). Plain TypeScript, no React.
 */
import { parseMod, renderMod, visitAt, type Mod, type Render } from '../../amigo/src/mod';
import defaultUrl from './elysium.mod?url';

export const FPS = 50;
export const defaultSongUrl = defaultUrl;

export const song = {
    mod: null as Mod | null,
    render: null as Render | null,
    name: '',
    /** Timeline frame where the song starts (can be negative: the song then started before the timeline). */
    offset: 0,
    msg: '',
};

let ctx: AudioContext | null = null, buf: AudioBuffer | null = null, src: AudioBufferSourceNode | null = null, base = 0;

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

/** Parses and renders a MOD (about a quarter of a second for 4 minutes). Throws on a file it can't play. */
export function loadSong(data: ArrayBuffer, name: string): void {
    stopSrc();
    const mod = parseMod(data);
    const r = renderMod(mod, 44100);
    if (!ctx) ctx = new AudioContext();
    buf = ctx.createBuffer(2, Math.max(1, r.frames), r.rate);
    buf.copyToChannel(r.left, 0);
    buf.copyToChannel(r.right, 1);
    song.mod = mod; song.render = r; song.name = name;
    song.msg = `${name}: ${r.seconds.toFixed(1)} s`;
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
    const sec = secOf(t);
    if (sec >= buf.duration) { stopSrc(); return; }
    if (ctx.state !== 'running') { stopSrc(); return; }            // silent until the first click; the next frame tries again
    if (src && Math.abs(ctx.currentTime - base - sec) <= 3 / FPS) return;
    stopSrc();
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(ctx.destination);
    base = ctx.currentTime - sec;                                   // audio position = currentTime - base
    s.start(ctx.currentTime + Math.max(0, -sec), Math.max(0, sec));
    s.onended = () => { if (src === s) src = null; };
    src = s;
}
