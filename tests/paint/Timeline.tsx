import { useEffect, useRef, useState } from 'react';
import * as Eng from './engine';
import { useEngine } from './App';
import { Tracks } from './Tracks';
import * as Song from './song';

export const ICON: Record<string, string> = {
    start: 'M5 4h2v16H5zM19 4v16L8 12z',
    back: 'M16 4v16L6 12z',
    play: 'M7 4v16l13-8z',
    pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
    fwd: 'M8 4v16l10-8z',
    end: 'M17 4h2v16h-2zM5 4v16l11-8z',
    loop: 'M7 7h10v3l4-4-4-4v3H5v6h2zM17 17H7v-3l-4 4 4 4v-3h12v-6h-2z',
    wave: 'M3 10h2v4H3zM7 6h2v12H7zM11 3h2v18h-2zM15 7h2v10h-2zM19 10h2v4h-2z',
    speaker: 'M3 9v6h4l5 5V4L7 9H3z',
};
export const Svg = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="16" height="16"><path d={d} fill="currentColor" /></svg>;

/** Follows engine time every animation frame (time moves without a change event while playing). */
function useTime(): number {
    const [t, setT] = useState(Eng.time.t);
    useEffect(() => {
        let raf = 0;
        const tick = () => { raf = requestAnimationFrame(tick); setT(Eng.time.t); };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, []);
    return t;
}

export function Timeline() {
    useEngine();
    const t = useTime();
    const T = Eng.time, end = T.end;
    const resume = useRef(false);
    const [len, setLen] = useState(String((end + 1) / Eng.FPS));
    useEffect(() => setLen(String((end + 1) / Eng.FPS)), [end]);
    const off = !Eng.ui.running;
    return (
        <section className="timeline">
            <div className="transport">
                <button className={'btn mode' + (Eng.mode.asm ? ' on' : '')} disabled={off}
                    title="God: JS writes every frame, you edit. Asm: the 68000 player runs the scene, you watch."
                    onClick={() => void Eng.setAsm(!Eng.mode.asm)}>{Eng.mode.asm ? 'asm' : 'god'}</button>
                <label className="len" title="Timeline length (1-60 s)">
                    <input className="field mono" value={len} onChange={e => setLen(e.target.value)}
                        onBlur={() => Eng.setLength(parseFloat(len) || 10)}
                        onKeyDown={e => { if (e.key === 'Enter') Eng.setLength(parseFloat(len) || 10); }} /> s
                </label>
                <span className="gap" />
                <button className="btn icon" disabled={off} title="Go to the start" onClick={() => { Eng.play(false); Eng.seek(0); }}><Svg d={ICON.start} /></button>
                <button className="btn icon" disabled={off} title="One frame back" onClick={() => { Eng.play(false); Eng.seek(T.t - 1); }}><Svg d={ICON.back} /></button>
                <button className="btn icon" disabled={off} title="Play / pause" onClick={() => Eng.play(!T.playing)}><Svg d={T.playing ? ICON.pause : ICON.play} /></button>
                <button className="btn icon" disabled={off} title="One frame forward" onClick={() => { Eng.play(false); Eng.seek(T.t + 1); }}><Svg d={ICON.fwd} /></button>
                <button className="btn icon" disabled={off} title="Go to the end" onClick={() => { Eng.play(false); Eng.seek(end); }}><Svg d={ICON.end} /></button>
                <span className="gap" />
                <button className={'btn icon rec' + (T.autokey ? ' on' : '')} disabled={Eng.mode.asm} title="Autokey: every change sets a key"
                    onClick={() => Eng.setAutokey(!T.autokey)}><svg viewBox="0 0 24 24" width="16" height="16"><circle cx="12" cy="12" r="6" fill="currentColor" /></svg></button>
                <button className={'btn icon' + (T.loop ? ' on' : '')} title="Loop the timeline" onClick={() => Eng.setLoop(!T.loop)}><Svg d={ICON.loop} /></button>
                <button className={'btn icon' + (Song.song.scrub ? ' on' : '')} title="Sound while scrubbing: dragging the time slider plays the song"
                    onClick={() => Eng.setSongScrub(!Song.song.scrub)}><Svg d={ICON.wave} /></button>
                <button className={'btn icon' + (Song.song.mute ? ' on' : '')} title="Mute the song"
                    onClick={() => Eng.setSongMute(!Song.song.mute)}>
                    <svg viewBox="0 0 24 24" width="16" height="16"><path d={ICON.speaker} fill="currentColor" />
                        {Song.song.mute ? <path d="M15 8l7 8M22 8l-7 8" stroke="currentColor" strokeWidth="2" fill="none" /> : <path d="M15.5 8.5a5 5 0 010 7" stroke="currentColor" strokeWidth="2" fill="none" />}</svg></button>
            </div>
            <div className="scrub">
                <span className="track-names-gap muted">time</span>
                <input type="range" className="slider" min={0} max={end} step={1} value={t} disabled={off}
                    onPointerDown={() => { Eng.setScrubbing(true); resume.current = T.playing; if (T.playing) Eng.play(false); }}
                    onPointerUp={() => { Eng.setScrubbing(false); if (resume.current) Eng.play(true); }}
                    onPointerCancel={() => Eng.setScrubbing(false)}
                    onChange={e => Eng.seek(+e.target.value)} />
                <span className="when mono">{(t / Eng.FPS).toFixed(2)} / {((end + 1) / Eng.FPS).toFixed(2)} s</span>
            </div>
            <Tracks />
        </section>
    );
}
