/*
 * The left panel's tabs (Scene or Layers, and Project) and the Project tab: the project
 * folder as a tree. Double-click a paint document to open it.
 */
import { useSyncExternalStore } from 'react';
import * as Pr from './project';
import * as P from './pstore';
import * as S from './sceneio';
import { openMenu } from './ContextMenu';

export function useProject(): number { return useSyncExternalStore(Pr.subscribe, Pr.getVersion); }
export const left = { paint: 'layers' as 'layers' | 'project', demo: 'scene' as 'scene' | 'project' };

/** The tab row at the top of the left panel. `first`: Scene in DEMO, Layers in PAINT. */
export function LeftTabs({ first }: { first: 'Scene' | 'Layers' }) {
    useProject();
    const key = P.st.mode, on = left[key];
    const set = (v: string) => { (left as Record<string, string>)[key] = v; P.changed(); };
    const firstId = first === 'Scene' ? 'scene' : 'layers';
    return (
        <div className="ptabs">
            <button className={'ptab' + (on === firstId ? ' on' : '')} onClick={() => set(firstId)}>{first}</button>
            <button className={'ptab' + (on === 'project' ? ' on' : '')} title={Pr.proj.dir ? 'Project folder: ' + Pr.proj.name : 'Project folder (none open)'} onClick={() => set('project')}>Project</button>
        </div>
    );
}

const Stroke = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const TIPS: Record<string, string> = {
    'project.json': "The project's settings",
    proto: 'Sources: paint documents and sounds. The demo never reads these.',
    demo: 'What god mode uses',
    'demo/img': 'Pictures exported from proto for god mode: rebuilt from their source, never edited',
    'demo/scenes': 'Demo scenes',
    'demo/snd': 'Songs the demo plays',
    disk: 'What the Amiga loads in asm mode (later)',
};

export function ProjectPanel({ first }: { first: 'Scene' | 'Layers' }) {
    useProject();
    const p = Pr.proj, can = Pr.supported();
    // folders closed in the tree hide everything below them
    const shown = p.tree.filter(e => ![...p.closed].some(c => e.path.startsWith(c + '/')));
    const open = (path: string) => { if (path.endsWith('.paint')) void P.openProjectFile(path); else if (path.endsWith('.scene')) { P.setMode('demo'); S.openScene(path); } };
    return (
        <aside className="panel outliner">
            <LeftTabs first={first} />
            {p.dir
                ? <div className="prow-head"><span className="head pname">{p.name}</span>
                    <button className="btn icon" title="List the folder again" onClick={() => void Pr.refresh()}><Stroke d="M20 11a8 8 0 10-3 6M20 5v6h-6" /></button></div>
                : <div className="prop">
                    {p.waiting && <button className="btn on" title={`Open ${p.waiting.name} again (the browser asks for permission)`} onClick={() => void Pr.reopen()}>Reopen {p.waiting.name}</button>}
                </div>}
            <div className="list tree">
                {shown.map(e => {
                    const cur = e.path === P.st.file || e.path === S.sc.file, isDir = e.kind === 'dir', closed = p.closed.has(e.path);
                    return (
                        <div key={e.path} className={'row trow' + (cur ? ' sel' : '') + (isDir ? ' dir' : '')} style={{ paddingLeft: 6 + e.depth * 14 }}
                            title={TIPS[e.path] ?? (/\.(paint|scene)$/.test(e.path) ? 'Double-click to open' : e.path)}
                            onClick={() => { if (isDir) Pr.toggleFolder(e.path); }} onDoubleClick={() => { if (!isDir) open(e.path); }}>
                            <span className="tw">{isDir ? (closed ? '▶' : '▼') : ''}</span>
                            <span className="tname">{e.name}</span>
                            {cur && (e.path === P.st.file ? P.st.dirty : S.isDirty()) && <span className="muted">*</span>}
                        </div>
                    );
                })}
            </div>
            <div className="actions">
                <button className="btn" disabled={!can} title={can ? 'Open a project folder, or make one (an empty folder)' : 'Needs Chrome or Edge: this browser cannot open folders'} onClick={() => void Pr.openProject()}>Open folder</button>
                {p.dir && <button className="btn" title="New paint document or scene" onClick={e => openMenu(e.clientX, e.clientY, [
                    { label: 'Paint document (proto/)', onSelect: () => { P.setMode('paint'); void P.newDocument(); } },
                    { label: 'Scene (demo/scenes/)', onSelect: () => { P.setMode('demo'); S.newScene(); } }])}>New…</button>}
                {p.dir && <><span className="spacer" /><button className="btn icon" title="Close the project (the folder is not touched)" onClick={() => void Pr.closeProject()}><Stroke d="M6 6l12 12M18 6L6 18" /></button></>}
            </div>
        </aside>
    );
}

/** A folder with files but no project.json: make it a project? */
export function ProjectDialog() {
    useProject();
    const d = Pr.proj.confirm;
    if (!d) return null;
    return (
        <div className="ai-lock dialog-lock">
            <div className="dialog">
                <div className="head">Make {d.name} a project?</div>
                <div className="mono muted">+ project.json, proto/, demo/img/, demo/scenes/, demo/snd/, disk/</div>
                <div className="prop">
                    <span className="spacer" />
                    <button className="btn" onClick={() => void Pr.confirmProject(false)}>Cancel</button>
                    <button className="btn on" title="Adds the folders and project.json. Nothing in the folder is changed or removed." onClick={() => void Pr.confirmProject(true)}>Make project</button>
                </div>
            </div>
        </div>
    );
}
