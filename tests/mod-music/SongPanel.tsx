/*
 * The Song node's inspector: file, start offset, and the classic pattern view
 * (four channels side by side, the row being played highlighted and following
 * the scrubber). Read only: the pattern is not edited here.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Eng from './engine';
import * as Song from './song';
import { useEngine, useTick } from './App';
import { noteName, MOD_ROWS, type Cell } from '../../amigo/src/mod';

const HALF = 8;                                   // rows shown above and below the current one
const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');

function CellText({ c }: { c: Cell }) {
    const fx = c.effect || c.param ? hex(c.effect, 1) + hex(c.param, 2) : '...';
    return <span className="pcell">
        <span className={c.period ? 'pn' : 'pe'}>{c.period ? noteName(c.period) : '---'}</span>{' '}
        <span className="ps">{c.sample ? hex(c.sample, 2) : '..'}</span>{' '}
        <span className="pf">{fx}</span>
    </span>;
}

function PatternView() {
    useTick();                                    // follows time while it plays
    const at = Song.rowAt(Eng.time.t), mod = Song.song.mod!;
    // the rows only change when the row being played does
    const rows = useMemo(() => {
        if (!at) return null;
        const pat = mod.patterns[at.pattern], list: React.ReactNode[] = [];
        for (let r = at.row - HALF; r <= at.row + HALF; r++) {
            if (r < 0 || r >= MOD_ROWS) { list.push(<div key={r} className="prow">&nbsp;</div>); continue; }
            list.push(
                <div key={r} className={'prow' + (r === at.row ? ' cur' : '')}>
                    <span className="prn">{hex(r, 2)}</span>
                    {[0, 1, 2, 3].map(c => <span key={c} className="pc"><CellText c={pat[r * 4 + c]} /></span>)}
                </div>);
        }
        return list;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [at?.visit, mod]);
    if (!at || !rows) {
        const s = Song.secOf(Eng.time.t);
        return <div className="hint">{s < 0 ? `The song starts in ${(-s).toFixed(2)} s.` : 'The song has ended.'}</div>;
    }
    return (
        <>
            <div className="muted pat-head mono">order {hex(at.order, 2)} · pattern {hex(at.pattern, 2)} · row {hex(at.row, 2)}</div>
            <div className="pat mono">{rows}</div>
        </>
    );
}

/** A text field that commits on Enter or leaving it (seconds, may be negative). */
function OffsetField() {
    const value = (Song.song.offset / Song.FPS).toFixed(2);
    const [text, setText] = useState(value), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(value); }, [value, focus]);
    const commit = () => { const v = parseFloat(text); if (isFinite(v)) Eng.setSongOffset(v); else setText(value); };
    return <input className="field mono" style={{ width: 70 }} value={focus ? text : value} readOnly={Eng.mode.asm}
        onFocus={() => { setFocus(true); setText(value); }}
        onBlur={() => { setFocus(false); commit(); }}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />;
}

export function SongPanel() {
    useEngine();
    const file = useRef<HTMLInputElement>(null);
    const { mod, render } = Song.song;
    const load = async (f: File | undefined) => { if (f) Eng.loadSong(await f.arrayBuffer(), f.name); };
    return (
        <aside className={'panel inspector wide' + (Eng.mode.asm ? ' ro' : '')}>
            <div className="ph">Inspector</div>
            <div className="head">Song <span className="muted">· {mod ? mod.title || Song.song.name : 'none'}</span></div>
            <div className="prop">
                <button className="btn" disabled={Eng.mode.asm} onClick={() => file.current?.click()}>Load MOD…</button>
                <input ref={file} type="file" accept=".mod,.MOD" style={{ display: 'none' }}
                    onChange={e => { void load(e.target.files?.[0]); e.target.value = ''; }} />
                <span className="muted pat-head">{Song.song.msg}</span>
            </div>
            {mod && render && (
                <>
                    <div className="prop">
                        <span className="lbl">start</span>
                        <OffsetField /> <span className="muted">s on the timeline</span>
                    </div>
                    <div className="muted pat-head">{mod.songLen} orders · {mod.patterns.length} patterns · {(mod.samples.reduce((a, s) => a + s.data.length, 0) / 1024).toFixed(0)} KB samples</div>
                    <div className="sec">Pattern</div>
                    <PatternView />
                </>
            )}
            {!mod && <div className="hint">Load a 4-channel MOD to see its notes here and on the timeline.</div>}
        </aside>
    );
}
