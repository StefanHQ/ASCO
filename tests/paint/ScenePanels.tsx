/*
 * DEMO mode's scene controls: New and Save in the toolbar, the scene's name in the
 * inspector, the sketch document picker beside the Sketch switch, and the question
 * asked before unsaved changes would be lost.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import * as S from './sceneio';
import * as P from './pstore';
import * as Pr from './project';
import { useProject } from './ProjectPanel';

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
