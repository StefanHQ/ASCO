/*
 * The Song node's inspector: file (load, save), start offset, and the classic pattern
 * view (four channels side by side, the row being played in the middle, following the
 * scrubber). The pattern is edited here, tracker style, while the song is paused:
 * the cursor sits on the row being played, a click on a cell moves time to its row.
 *   notes     the two keyboard rows, as in ProTracker (Z S X D C ... and Q 2 W 3 E ...); F1 / F2 pick the octave
 *   numbers   hex digits in the sample and effect columns
 *   move      arrows (up / down step the song by a row), Tab = next channel, PgUp / PgDn = 16 rows
 *   delete    Del (the field under the cursor; Shift: the whole cell); Ctrl+Z undoes
 * Every entry steps one row down, as a tracker does.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Eng from './engine';
import * as Song from './song';
import * as S from './sceneio';
import { useEngine, useTick } from './App';
import { noteName, notePeriod, MOD_ROWS, type Cell } from '../../amigo/src/mod';

const ROWH = 17, CURH = 25;                       // row height, and the row being played (more padding above and below)
const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');
/** Keyboard key (by position, so any layout works) to semitone above the octave's C: lower row, then upper row one octave up. */
const NOTE_KEYS: Record<string, number> = {
    KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11,
    Comma: 12, KeyL: 13, Period: 14, Semicolon: 15, Slash: 16,
    KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23,
    KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
};

const HELP = 'Notes: the keys Z S X D C V G B H N J M and Q 2 W 3 E R 5 T 6 Y 7 U (F1 / F2: octave). Sample and effect: hex digits. '
    + 'Arrows move (up / down step the song by a row), Tab: next channel, PgUp / PgDn: 16 rows. Del clears the field (Shift: the cell). Ctrl+Z undoes. '
    + 'Every entry steps one row down.';

/** One cell as its six fields: note, two sample digits, effect, two parameter digits. `cur`: the field the cursor is on. */
function CellText({ c, cur }: { c: Cell; cur: number }) {
    const smp = c.sample ? hex(c.sample, 2) : '..', fx = c.effect || c.param ? hex(c.effect, 1) + hex(c.param, 2) : '...';
    const f = (i: number, text: string, cls: string) => <span data-f={i} className={cls + (i === cur ? ' at' : '')}>{text}</span>;
    return <>
        {f(0, c.period ? noteName(c.period) : '---', c.period ? 'pn' : 'pe')}{' '}
        {f(1, smp[0], 'ps')}{f(2, smp[1], 'ps')}{' '}
        {f(3, fx[0], 'pf')}{f(4, fx[1], 'pf')}{f(5, fx[2], 'pf')}
    </>;
}

/** The classic pattern view: as many rows as the panel has room for, the row being played in the middle. */
function PatternView() {
    const version = useEngine();
    useTick();                                    // follows time while it plays
    const box = useRef<HTMLDivElement>(null);
    const [half, setHalf] = useState(8);          // rows shown above and below the current one
    const [focus, setFocus] = useState(false);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const fit = () => setHalf(Math.max(1, Math.floor((el.clientHeight - CURH) / (2 * ROWH))));
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const at = Song.rowAt(Eng.time.t), mod = Song.song.mod!, R = Song.song.render!;
    const can = Eng.canEditSong(), cur = Eng.ui.pat, showCur = focus && can;
    // the rows only change when the row being played, the data or the cursor does
    const rows = useMemo(() => {
        if (!at) return null;
        const pat = mod.patterns[at.pattern], list: React.ReactNode[] = [];
        for (let r = at.row - half; r <= at.row + half; r++) {
            const ok = r >= 0 && r < MOD_ROWS, here = r === at.row;
            list.push(
                <div key={r} data-r={ok ? r : undefined} className={'prow' + (here ? ' cur' : '')}>
                    <span className="prn">{ok ? hex(r, 2) : ' '}</span>
                    {[0, 1, 2, 3].map(c => <span key={c} data-c={c} className={'pc' + (c ? ' sep' : '')}>
                        {ok ? <CellText c={pat[r * 4 + c]} cur={here && showCur && c === cur.ch ? cur.col : -1} /> : ' '}</span>)}
                </div>);
        }
        return list;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [at?.visit, at?.pattern, mod, half, version, showCur, cur.ch, cur.col]);

    /** Steps the song by rows, in the order they are played. */
    const step = (n: number) => { if (at) Eng.seekVisit(Math.max(0, Math.min(R.visitSec.length - 1, at.visit + n))); };
    /** The visit of row r of the pattern on show: the one next to the row being played. */
    const visitOfRow = (r: number): number => {
        if (!at) return -1;
        const is = (v: number) => v >= 0 && v < R.visitSec.length && R.visitOrder[v] === at.order && R.visitRow[v] === r;
        if (is(at.visit + r - at.row)) return at.visit + r - at.row;
        for (let d = 1; d <= MOD_ROWS; d++) { if (is(at.visit + d)) return at.visit + d; if (is(at.visit - d)) return at.visit - d; }
        return -1;
    };
    const onDown = (e: React.MouseEvent) => {
        const t = e.target as HTMLElement, row = t.closest<HTMLElement>('[data-r]'), cell = t.closest<HTMLElement>('[data-c]');
        if (!row || !at) return;
        const r = +row.dataset.r!;
        if (r !== at.row) { const v = visitOfRow(r); if (v < 0 || !Eng.seekVisit(v)) return; }
        else if (Eng.time.playing) Eng.play(false);
        if (cell) Eng.setPatCursor(+cell.dataset.c!, t.dataset.f ? +t.dataset.f : 0);
    };
    /** A key that writes into the cell under the cursor. True when it was one. */
    const type = (e: React.KeyboardEvent): boolean => {
        if (!at || !can) return false;
        const index = at.row * 4 + cur.ch, cell = mod.patterns[at.pattern][index];
        if (e.key === 'Delete' || e.key === 'Backspace') {
            Eng.editCell(at.pattern, index, e.shiftKey ? { period: 0, sample: 0, effect: 0, param: 0 }
                : cur.col === 0 ? { period: 0, sample: 0 } : cur.col <= 2 ? { sample: 0 } : { effect: 0, param: 0 });
            step(1);
            return true;
        }
        if (cur.col === 0) {
            const semi = NOTE_KEYS[e.code];
            if (semi === undefined) return false;
            const idx = semi + (Song.song.octave - 1) * 12;
            if (idx > 35) return true;                                  // above B-3: no such note
            Eng.editCell(at.pattern, index, { period: notePeriod(idx), sample: Song.song.sample });
            Song.audition(Song.song.sample, notePeriod(idx));
            step(1);
            return true;
        }
        if (!/^[0-9a-fA-F]$/.test(e.key)) return false;
        const d = parseInt(e.key, 16);
        switch (cur.col) {
            case 1: if (d <= 1) Eng.editCell(at.pattern, index, { sample: Math.min(31, (d << 4) | (cell.sample & 15)) }); break;
            case 2: Eng.editCell(at.pattern, index, { sample: Math.min(31, (cell.sample & 0x10) | d) }); break;
            case 3: Eng.editCell(at.pattern, index, { effect: d }); break;
            case 4: Eng.editCell(at.pattern, index, { param: (d << 4) | (cell.param & 15) }); break;
            case 5: Eng.editCell(at.pattern, index, { param: (cell.param & 0xF0) | d }); break;
        }
        step(1);
        return true;
    };
    const onKey = (e: React.KeyboardEvent) => {
        e.stopPropagation();                                            // the editor's own keys (K, Del) are not meant here
        if (e.ctrlKey || e.metaKey) { if (e.key.toLowerCase() === 'z') { Eng.undoSongEdit(); e.preventDefault(); } return; }
        if (e.altKey) return;
        const pos = cur.ch * 6 + cur.col;
        let used = true;
        switch (e.key) {
            case 'ArrowUp': step(-1); break;
            case 'ArrowDown': step(1); break;
            case 'PageUp': step(-16); break;
            case 'PageDown': step(16); break;
            case 'ArrowLeft': { const p = (pos + 23) % 24; Eng.setPatCursor(Math.floor(p / 6), p % 6); break; }
            case 'ArrowRight': { const p = (pos + 1) % 24; Eng.setPatCursor(Math.floor(p / 6), p % 6); break; }
            case 'Tab': Eng.setPatCursor(cur.ch + (e.shiftKey ? -1 : 1), 0); break;
            case 'F1': Eng.setSongOctave(1); break;
            case 'F2': Eng.setSongOctave(2); break;
            default: used = type(e);
        }
        if (used) e.preventDefault();
    };
    const s = Song.secOf(Eng.time.t);
    return (
        <div className="patwrap">
            {at
                ? <div className="muted pat-head mono"><span>order {hex(at.order, 2)} · pattern {hex(at.pattern, 2)} · row {hex(at.row, 2)}</span>
                    <span className="spacer" /><span title={HELP}>{focus ? (can ? 'editing' : Eng.time.playing ? 'pause to edit' : 'read only') : 'click a cell to edit'}</span></div>
                : <div className="hint">{s < 0 ? `The song starts in ${(-s).toFixed(2)} s.` : 'The song has ended.'}</div>}
            <div className={'pat mono' + (showCur ? ' edit' : '')} ref={box} tabIndex={0} onMouseDown={onDown} onKeyDown={onKey}
                onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>{rows}</div>
        </div>
    );
}

/** A text field that commits on Enter or leaving it (seconds, may be negative). */
function OffsetField() {
    const value = (Song.song.offset / Song.FPS).toFixed(2);
    const [text, setText] = useState(value), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(value); }, [value, focus]);
    const commit = () => { const v = parseFloat(text); if (isFinite(v)) Eng.setSongOffset(v); else setText(value); };
    return <input className="field mono" style={{ width: 62 }} value={focus ? text : value} readOnly={Eng.mode.asm}
        onFocus={() => { setFocus(true); setText(value); }}
        onBlur={() => { setFocus(false); commit(); }}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />;
}

export function SongPanel() {
    useEngine();
    const file = useRef<HTMLInputElement>(null);
    const { mod, render } = Song.song;
    const load = async (f: File | undefined) => { if (f) await S.loadSongFile(f); };
    const failed = Song.song.msg.startsWith('song:');           // the last load failed: say why where the name goes
    return (
        <aside className={'panel inspector wide' + (Eng.mode.asm ? ' ro' : '')}>
            <div className="ph">Inspector</div>
            <div className="prop">
                <button className="btn" disabled={Eng.mode.asm} onClick={() => file.current?.click()}>Load MOD…</button>
                <button className="btn" disabled={!mod} title="Download the song as a MOD file, with the pattern as it is now" onClick={() => Eng.saveSong()}>Save MOD</button>
                <input ref={file} type="file" accept=".mod,.MOD" style={{ display: 'none' }}
                    onChange={e => { void load(e.target.files?.[0]); e.target.value = ''; }} />
                <span className={(failed ? 'ai-msg error' : 'muted') + ' song-name'}>{failed ? Song.song.msg : Song.song.name.replace(/\.[^.]*$/, '') + (Song.song.dirty ? ' *' : '')}</span>
            </div>
            {mod && render && (
                <>
                    <div className="prop">
                        <span className="lbl" title="Where the song starts on the timeline, in seconds (negative: it started before)">start</span>
                        <OffsetField />
                        <span className="lbl smp" title="The sample a typed note gets">smp</span>
                        <select className="field mono smp-sel" value={Song.song.sample} disabled={Eng.mode.asm}
                            onChange={e => Eng.setSongSample(+e.target.value)} onKeyDown={e => e.stopPropagation()}>
                            {mod.samples.map((x, i) => <option key={i} value={i + 1}>{hex(i + 1, 2)} {x.data.length > 2 ? x.name || '(no name)' : '(empty)'}</option>)}
                        </select>
                        <button className="btn oct" title="Octave of the lower keyboard row (F1 / F2); the upper row is one octave higher"
                            onClick={() => Eng.setSongOctave(Song.song.octave === 1 ? 2 : 1)}>oct {Song.song.octave}</button>
                    </div>
                    <PatternView />
                </>
            )}
            {!mod && <div className="hint">Load a 4-channel MOD to see its notes here and on the timeline.</div>}
        </aside>
    );
}
