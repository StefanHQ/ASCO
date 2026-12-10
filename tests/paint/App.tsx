import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as AI from './ai';
import * as Amigo from '../../amigo/src/amigo';
import * as Eng from './engine';
import { Viewport } from './Viewport';
import { Outliner } from './Outliner';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { ContextMenuHost } from './ContextMenu';
import * as Song from './song';
import * as S from './sceneio';
import { SceneToolbar, SketchPicker, AskDialog, useScene } from './ScenePanels';
import * as P from './pstore';
import { PaintView } from './PaintView';
import { ProjectPanel, ProjectDialog, left, useProject } from './ProjectPanel';
import { usePaint, PaintToolbar, LayersPanel, PaintInspector, PaintTimeline, PaintStatus, PaintInfo, ImportDialog } from './PaintPanels';

declare const __BUILD_SHA__: string;
declare const __BUILD_DATE__: string;
export const TEST_NAME = '07-paint';

/** Re-renders the component when the engine reports a change. */
export function useEngine(): number { return useSyncExternalStore(Eng.subscribe, Eng.getVersion); }
/** Re-renders the component every frame time moves (for values shown at time t). */
export function useTick(): number { return useSyncExternalStore(Eng.subscribeTick, Eng.getTick); }

export function App() {
    useEngine(); usePaint(); useProject(); useScene();
    const paint = P.st.mode === 'paint', proj = (paint ? left.paint : left.demo) === 'project';
    const iframe = useRef<HTMLIFrameElement>(null);
    useEffect(() => {
        if (!iframe.current) return;
        Amigo.boot(iframe.current, 'host.adf', Eng.setStatus)
            .then((w) => { Eng.start(w); Eng.setStatus('running'); })
            .catch((e: Error) => { Eng.setStatus('ERROR ' + e.message); console.error(e); });
        // K keys the selected sprite's changes (see Eng.keySelected)
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (P.st.mode === 'paint') return;                                  // paint mode has its own keys
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || e.altKey) return;
            if (e.ctrlKey || e.metaKey) {
                if (e.key.toLowerCase() === 'z') { Eng.undoSongEdit(); e.preventDefault(); }   // song edits (pattern, volume curve)
                if (e.key.toLowerCase() === 's') { void S.saveScene(); e.preventDefault(); }
                return;
            }
            if (e.key === 'k' || e.key === 'K') Eng.keySelected();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    return (
        <div className="app">
            <header className="toolbar">
                <span className="logo">ASCO</span>
                {paint ? <PaintToolbar /> : <><SceneToolbar /><span className="spacer" /><KeyButton /></>}
                <span className="build mono">{TEST_NAME} · {__BUILD_SHA__} · {__BUILD_DATE__}</span>
            </header>
            <main className="work">
                {proj ? <ProjectPanel first={paint ? 'Layers' : 'Scene'} /> : paint ? <LayersPanel /> : <Outliner />}
                <div className="centre">
                    <div className="tabs">
                        <button className={'tab' + (paint ? '' : ' on')} title="The demo: the emulated Amiga and its scene" onClick={() => P.setMode('demo')}>DEMO</button>
                        <button className={'tab' + (paint ? ' on' : '')} title="Paint: sketches and source pictures" onClick={() => P.setMode('paint')}>PAINT</button>
                        <span className="spacer" />
                        {!paint && <span className="tb-group sketch">
                            <button className={'btn' + (P.st.overlay.on ? ' on' : '')} title="Lay the paint sketch over the demo, at the demo's time. It is only a picture on top." onClick={() => P.setOverlay({ on: !P.st.overlay.on })}>Sketch</button>
                            <SketchPicker />
                            <input type="range" className="slider" min={5} max={100} step={5} value={P.st.overlay.alpha} title={`Sketch opacity: ${P.st.overlay.alpha}%`}
                                onChange={e => P.setOverlay({ alpha: +e.target.value })} />
                        </span>}
                    </div>
                    <div className="stage">
                        <Viewport iframe={iframe} />
                        {paint && <PaintView />}
                    </div>
                </div>
                {paint ? <PaintInspector /> : <Inspector />}
            </main>
            {paint ? <PaintTimeline /> : <Timeline />}
            <footer className="statusbar">
                {paint ? <PaintStatus /> : <>
                    <span>{Eng.ui.songSel
                        ? 'song, while paused · pattern: click a cell, type notes (Z S X D C… / Q 2 W 3 E…) and hex digits, arrows move, Del clears · tall tracks: drag in a channel to draw its volume, right-click a point to remove it · Ctrl+Z undoes'
                        : 'click a sprite to select it (again: the one below), drag to move (Shift: 8 px grid), K sets a key · tracks: double-click adds a key, drag retimes, Del deletes, right-click for easing'}</span>
                    <span className="muted">{Eng.ui.status}</span>
                </>}
            </footer>
            <footer className="infobar mono">{paint ? <PaintInfo /> : <InfoLine />}</footer>
            <ImportDialog />
            <ProjectDialog />
            <AskDialog />
            <ContextMenuHost />
            {Eng.ai.busy && <AiWorking />}
        </div>
    );
}

function InfoLine() {
    useEngine(); useTick();
    const n = Eng.scene.sprites.length;
    const m = Eng.mode;
    return <span className="muted">{S.sc.file ?? S.sc.name + '.scene (not in the project)'}{S.isDirty() ? ' *' : ''} · {n} of {Eng.MAX_SPRITES} sprites · {m.asm
        ? <>asm mode · player {m.cost.toFixed(1)}% of the frame{m.compare ? ' · this frame: ' + m.compare : ''}</>
        : 'god mode'}{Song.song.render && <> · song {Song.song.msg}</>}{Eng.ai.msg && <> · <span className={'ai-msg ' + Eng.ai.kind}>{Eng.ai.msg}</span></>}</span>;
}

/** ⚙: the Claude API key for AI keys. Kept in this browser only. */
function KeyButton() {
    const [open, setOpen] = useState(false), [text, setText] = useState('');
    const has = !!AI.getApiKey();
    const save = (k: string) => { AI.setApiKey(k.trim()); setText(''); setOpen(false); };
    return (
        <span className="keybox">
            <button className={'btn' + (has ? '' : ' warn')} title="Claude API key for AI keys"
                onClick={() => setOpen(!open)}>⚙ {has ? 'API key set' : 'API key'}</button>
            {open && (
                <div className="keypop">
                    <div className="muted">Claude API key (Console → API keys). Stays in this browser only.</div>
                    <input className="field mono" type="password" autoComplete="off" placeholder="sk-ant-..." value={text}
                        onChange={e => setText(e.target.value)}
                        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && text.trim()) save(text); if (e.key === 'Escape') setOpen(false); }} />
                    <div className="prop">
                        <button className="btn" disabled={!text.trim()} onClick={() => save(text)}>Save</button>
                        <button className="btn" disabled={!has} onClick={() => save('')}>Remove</button>
                        <span className="spacer" />
                        <button className="btn" onClick={() => setOpen(false)}>Close</button>
                    </div>
                </div>
            )}
        </span>
    );
}

/** Working mode: the whole editor is locked until the AI answers (or Cancel). */
function AiWorking() {
    const [, setN] = useState(0);
    useEffect(() => { const id = setInterval(() => setN(n => n + 1), 250); return () => clearInterval(id); }, []);
    const secs = ((performance.now() - Eng.ai.started) / 1000).toFixed(0);
    return (
        <div className="ai-lock">
            <div className="ai-box">
                <div>AI working… <span className="mono muted">{secs} s · {AI.MODEL}</span></div>
                <button className="btn" onClick={() => Eng.aiCancel()}>Cancel</button>
            </div>
        </div>
    );
}
