/*
 * DEMO mode's scene controls: New and Save in the toolbar, the scene's name in the
 * inspector, the sketch document picker beside the Sketch switch, and the question
 * asked before unsaved changes would be lost.
 */
import { copperCount, type KeysFile } from './pexport';
import { scrollFrame, SCROLL_BASE, FETCH_WORDS } from '../../amigo/src/scroller';
import { useEffect, useState, useSyncExternalStore } from 'react';
import * as S from './sceneio';
import * as P from './pstore';
import * as Pr from './project';
import { useProject } from './ProjectPanel';
import * as Eng from './engine';
import { useEngine } from './App';
import { chipBytes } from './pexport';
import { busShare, cpuShare, LINE_WORDS } from '../../amigo/src/playfield';

export function useScene(): number { return useSyncExternalStore(S.subscribe, S.getVersion); }

export function SceneToolbar() {
    useScene(); useProject();
    return (
        <span className="tb-group">
            <button className="btn" title="New, empty scene" onClick={() => S.newScene()}>New</button>
            <button className="btn" title={(Pr.proj.dir ? `Save as demo/scenes/${S.sc.name}.scene in the project` : `Download as ${S.sc.name}.scene (open a project folder to save into it)`) + ' (Ctrl+S)'} onClick={() => void S.saveScene()}>Save</button>
        </span>
    );
}

/** The scene's own settings, shown when nothing is selected. */
export function SceneSection() {
    useScene();
    const [text, setText] = useState(S.sc.name), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(S.sc.name); }, [focus]);
    return (
        <>
            <div className="prop"><span className="head">Scene</span></div>
            <div className="prop"><span className="lbl">name</span>
                <input className="field" style={{ flex: 1, minWidth: 0 }} value={focus ? text : S.sc.name}
                    title={S.sc.file ? `Its file: ${S.sc.file}. A new name renames the file when saved.` : 'Its file name when saved'}
                    onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); S.setSceneName(text); }} onChange={e => setText(e.target.value)}
                    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            </div>
            <div className="prop"><span className="lbl">song</span><span className="mono muted ell" title={S.sc.songFile ?? 'the built-in test song'}>{S.sc.songFile ?? 'built in'}</span></div>
        </>
    );
}

/** A number field that commits on Enter or on leaving it. */
function Num({ value, set, title }: { value: number; set: (v: number) => void; title: string }) {
    const [text, setText] = useState(String(value)), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(String(value)); }, [value, focus]);
    const commit = () => { const v = parseInt(text, 10); if (isFinite(v)) set(Math.max(-1024, Math.min(1024, v))); else setText(String(value)); };
    return <input className="field mono" style={{ width: 52 }} title={title} value={focus ? text : String(value)} readOnly={Eng.locked()}
        onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); commit(); }} onChange={e => setText(e.target.value)}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

/** The Picture node: which exported picture is the playfield, where it sits, and what it costs. */
export function PicturePanel() {
    useEngine(); useProject(); useScene();
    const p = Eng.picture, d = p.data;
    const files = Pr.proj.tree.filter(e => e.kind === 'file' && e.path.startsWith('demo/img/') && e.path.endsWith('.png')).map(e => e.path);
    const pct = (v: number) => (v * 100).toFixed(1) + '%';
    return (
        <aside className={'panel inspector' + (Eng.mode.asm ? ' ro' : '')}>
            <div className="ph">Inspector</div>
            <div className="prop"><span className="head">Picture</span></div>
            <div className="prop">
                <span className="lbl">file</span>
                <select className="field" style={{ flex: 1, minWidth: 0 }} value={p.file ?? ''} disabled={Eng.locked()}
                    title={Pr.proj.dir ? 'A picture exported to demo/img/ from a paint document' : 'Open a project folder to pick a picture'}
                    onChange={e => void S.setPicture(e.target.value || null)}>
                    <option value="">none</option>
                    {p.file && !files.includes(p.file) && <option value={p.file}>{p.file.replace(/^demo\/img\//, '')} (missing)</option>}
                    {files.map(f => <option key={f} value={f}>{f.replace(/^demo\/img\//, '')}</option>)}
                </select>
            </div>
            {p.file && <>
                <div className="prop"><span className="lbl">pos</span>
                    <Num value={p.x} set={v => Eng.setPicturePos(v, p.y)} title="X of the picture's top left on the screen" />
                    <Num value={p.y} set={v => Eng.setPicturePos(p.x, v)} title="Y of the picture's top left on the screen" /></div>
                {d && <>
                    {!d.anim && <div className="prop mono muted" title={`${d.planes} planes × 40 bytes × 256 lines: the whole screen, as the hardware fetches it`}>
                        {d.w}×{d.h} · {d.planes} planes · {(chipBytes(320, 256, d.planes) / 1024).toFixed(1)} KB chip</div>}
                    {d.anim && d.keys && <AnimRows d={d} />}
                    <div className={'prop mono ' + (d.planes > 4 ? 'warnline' : 'muted')}
                        title={(d.anim ? `Scrolling: ${FETCH_WORDS} words a line per plane (one early, for the fine scroll). ` : '') + (d.planes > 4 ? 'The 5th plane fetches in the CPU\'s bus slots: the CPU waits there when it wants the bus. Colours 16-31 are the sprites\' (the sprites win).' : 'Lores planes 1-4 fetch in slots the CPU does not use')}>
                        DMA {pct(busShare(d.planes, d.anim ? FETCH_WORDS : LINE_WORDS))} of the bus · CPU {pct(cpuShare(d.planes, d.anim ? FETCH_WORDS : LINE_WORDS))}</div>
                </>}
                {!d && <div className="prop warnline">{S.sc.msg || 'not read'}</div>}
            </>}
        </aside>
    );
}

/** An animated picture (a layer export with its keys): what plays, the buffer, the copper cost now and at its busiest. */
function AnimRows({ d }: { d: Eng.PictureData }) {
    const a = d.anim!, k = d.keys!, played = (Object.keys(k.keys) as (keyof KeysFile['keys'])[]).map(p => ({ pos: 'pos', vis: 'visible', sy: 'scale Y', skew: 'skew' })[p]);
    const now = a.fits ? copperCount(scrollFrame(a.lay, SCROLL_BASE, Eng.pictureState(d))) : 0;
    return (
        <>
            <div className="prop mono muted" title={`Played from ${Eng.picture.file?.replace(/\.png$/, '.keys.json')}: ${played.join(', ') || 'nothing keyed'}${k.dropped.length ? '. Dropped in the export: ' + k.dropped.join(', ') : ''}. Pos moves it as a whole.`}>
                keys · {played.join(' · ') || 'none'}</div>
            <div className={'prop mono ' + (a.fits ? 'muted' : 'warnline')} title={`Buffer: ${a.lay.rowBytes} bytes × ${a.lay.rows} rows × ${d.planes} planes, blank columns either side for the scroll`}>
                {d.w}×{d.h} · {d.planes} planes · {(a.lay.bytes / 1024).toFixed(1)} KB chip</div>
            <div className="prop mono warnline" title={`Copper instructions for the playfield this frame (busiest frame ${a.copperMax}), about 0.35 % of the CPU's frame per 100. The fine scroll fetches one word early: that slot is sprite 7's, so sprite 7 is gone.`}>
                cop {now} · {(now * 0.0035).toFixed(2)} % CPU · no spr 7</div>
        </>
    );
}

/** Which paint document the sketch shows: the one open in PAINT, or a file in proto/. */
export function SketchPicker() {
    useProject();
    const files = Pr.proj.tree.filter(e => e.kind === 'file' && e.path.startsWith('proto/') && e.path.endsWith('.paint')).map(e => e.path);
    const cur = P.st.overlay.file ?? '';
    return (
        <select className="field sketchsel" value={cur} title="The paint document shown over the demo" onChange={e => P.setOverlay({ file: e.target.value || null })}>
            <option value="">open in PAINT</option>
            {cur && !files.includes(cur) && <option value={cur}>{cur.replace(/^proto\//, '')} (missing)</option>}
            {files.map(f => <option key={f} value={f}>{f.replace(/^proto\//, '')}</option>)}
        </select>
    );
}

export function AskDialog() {
    useScene();
    const a = S.sc.ask;
    if (!a) return null;
    return (
        <div className="ai-lock dialog-lock">
            <div className="dialog">
                <div className="head">{a.text}</div>
                <div className="prop">
                    <span className="spacer" />
                    <button className="btn" onClick={() => S.answer(false)}>Cancel</button>
                    <button className="btn on" onClick={() => S.answer(true)}>{a.yes}</button>
                </div>
            </div>
        </div>
    );
}
