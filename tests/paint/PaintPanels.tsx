/*
 * Paint mode's panels: the toolbar's tools, the layers (in place of the outliner),
 * the inspector (tool, palette, layer), the timeline's transport, the status bar
 * and the PNG import dialog.
 * UI rule: no explaining text in panels. One short label per control at most;
 * what a control does is in its tooltip, what the tool does is in the status bar.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as P from './pstore';
import * as D from './pdoc';
import type { Colours } from './pdoc';
import { ICON, Svg } from './Timeline';
import { openMenu, type MenuItem } from './ContextMenu';
import { LeftTabs, useProject } from './ProjectPanel';
import * as Pr from './project';
import { exportSize, chipBytes, slots, exportLayer, animPlan, animCost, buildExport, buildKeys, type AnimCost } from './pexport';

export function usePaint(): number { return useSyncExternalStore(P.subscribe, P.getVersion); }
const Stroke = ({ d, dash }: { d: string; dash?: boolean }) => <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash ? '3 3' : undefined}><path d={d} /></svg>;

export function PaintToolbar() {
    usePaint(); useProject();
    const file = useRef<HTMLInputElement>(null), open = useRef<HTMLInputElement>(null), s = P.st, pal = s.doc.palette;
    return (
        <>
            <span className="tb-group">
                {P.TOOLS.map(t => <button key={t.id} className={'btn icon' + (s.tool === t.id ? ' on' : '') + (t.gap ? ' gap-after' : '')} title={`${t.name} (${t.key})`} onClick={() => P.setTool(t.id)}><Stroke d={t.d} dash={t.dash} /></button>)}
            </span>
            <span className="tb-group">
                <button className={'btn icon' + (s.grid ? ' on' : '')} title="Show the grid" onClick={() => P.setGrid(!s.grid)}><Stroke d="M4 9h16M4 15h16M9 4v16M15 4v16" /></button>
                <button className={'btn' + (s.gridSize === 8 ? ' on' : '')} title="Grid of 8 pixels" onClick={() => P.setGrid(s.grid, 8)}>8</button>
                <button className={'btn' + (s.gridSize === 16 ? ' on' : '')} title="Grid of 16 pixels" onClick={() => P.setGrid(s.grid, 16)}>16</button>
                <button className={'btn' + (s.snap ? ' on' : '')} title="Snap drawing to the grid" onClick={() => P.setSnap(!s.snap)}>Snap</button>
            </span>
            <button className="fgbg" title="Foreground and background colour. Click to swap (X)." onClick={() => P.swapColours()}>
                <span className="bg" style={{ background: D.css(pal[s.bg]) }} /><span className="fg" style={{ background: D.css(pal[s.fg]) }} />
            </button>
            <span className="spacer" />
            <span className="tb-group">
                <button className="btn icon" disabled={!P.canUndo()} title="Undo (Ctrl+Z)" onClick={() => P.undo()}><Stroke d="M9 7L4 12l5 5M4 12h10a5 5 0 010 10h-2" /></button>
                <button className="btn icon" disabled={!P.canRedo()} title="Redo (Ctrl+Shift+Z)" onClick={() => P.redo()}><Stroke d="M15 7l5 5-5 5M20 12H10a5 5 0 000 10h2" /></button>
            </span>
            <span className="tb-group">
                <button className="btn" title="New, empty document (undo brings this one back)" onClick={() => void P.newDocument()}>New</button>
                <button className="btn" title="Open a .paint file from anywhere on this computer" onClick={() => open.current?.click()}>Open</button>
                <button className="btn" title={(Pr.proj.dir ? `Save as proto/${s.name}.paint in the project` : `Download as ${s.name}.paint (open a project folder to save into it)`) + ' (Ctrl+S). The browser also keeps a copy by itself.'} onClick={() => void P.saveFile()}>Save</button>
                <input ref={open} type="file" accept=".paint,application/json" style={{ display: 'none' }}
                    onChange={e => { const f = e.target.files?.[0]; if (f) void P.openFile(f); e.target.value = ''; }} />
            </span>
            <span className="tb-group">
                <button className="btn" title="Import a PNG as a new layer" onClick={() => file.current?.click()}>Import</button>
                <button className="btn" title="Export the page as an indexed PNG" onClick={() => void P.exportPng()}>Export</button>
                <input ref={file} type="file" accept="image/png,image/gif,image/jpeg" style={{ display: 'none' }}
                    onChange={e => { const f = e.target.files?.[0]; if (f) void P.importFile(f); e.target.value = ''; }} />
            </span>
        </>
    );
}

/** The layers, top = front. Drag a row to reorder, double-click its name to rename. */
export function LayersPanel() {
    usePaint();
    const [edit, setEdit] = useState(0), [text, setText] = useState(''), drag = useRef(0);
    const layers = P.st.doc.layers, n = layers.length;
    return (
        <aside className="panel outliner">
            <LeftTabs first="Layers" />
            <div className="list">
                {layers.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => (
                    <div key={l.id} className={'row lrow' + (l.id === P.st.layer ? ' sel' : '')} draggable={edit !== l.id}
                        onClick={() => P.selectLayer(l.id)}
                        onDragStart={() => { drag.current = l.id; }} onDragOver={e => e.preventDefault()}
                        onDrop={() => { if (drag.current && drag.current !== l.id) P.moveLayer(drag.current, i); drag.current = 0; }}>
                        <button className={'eye' + (l.visible ? '' : ' off')} title={l.visible ? 'Hide the layer' : 'Show the layer'}
                            onClick={e => { e.stopPropagation(); P.setProp(l.id, 'vis', [l.visible ? 0 : 1]); }}><Stroke d={l.visible ? 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z' : 'M3 3l18 18M10 6a9 9 0 0112 6 13 13 0 01-3 4M6 7a13 13 0 00-4 5s4 7 10 7a9 9 0 004-1'} /></button>
                        {edit === l.id
                            ? <input className="field" autoFocus value={text} onChange={e => setText(e.target.value)}
                                onBlur={() => { if (text.trim()) P.renameLayer(l.id, text.trim()); setEdit(0); }}
                                onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEdit(0); }} />
                            : <span className="lname" title="Double-click to rename, drag to reorder" onDoubleClick={() => { setEdit(l.id); setText(l.name); }}>{l.name}</span>}
                    </div>
                ))}
            </div>
            <div className="actions">
                <button className="btn icon" title="New layer above the selected one" onClick={() => P.addLayer()}><Stroke d="M12 5v14M5 12h14" /></button>
                <button className="btn icon" title="Duplicate the layer" onClick={() => P.duplicateLayer()}><Stroke d="M8 8h11v11H8zM5 16V5h11" /></button>
                <button className="btn icon" disabled={n < 2} title="Delete the layer" onClick={() => P.deleteLayer()}><Stroke d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></button>
            </div>
        </aside>
    );
}

/** The key diamond of a layer property: sets or removes its key at the current time. Yellow: keyed here; outlined: has keys elsewhere. */
function KeyDot({ l, p }: { l: D.Layer; p: D.Prop }) {
    const here = !!P.keyAt(l, p, P.st.time.t), any = !!l.tracks[p]?.length;
    return <button className={'keydot' + (here ? ' here' : any ? ' any' : '')} title={here ? 'Remove the key at this time' : 'Set a key at this time'}
        onClick={() => P.toggleKey(l.id, p)}><svg viewBox="0 0 12 12" width="12" height="12"><path d="M6 1l5 5-5 5-5-5z" /></svg></button>;
}

/** A number field that commits on Enter or on leaving it. */
function Num({ value, set, min, max, title, width = 48 }: { value: number; set: (v: number) => void; min: number; max: number; title: string; width?: number }) {
    const [text, setText] = useState(String(value)), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(String(value)); }, [value, focus]);
    const commit = () => { const v = parseInt(text, 10); if (isFinite(v)) set(Math.max(min, Math.min(max, v))); else setText(String(value)); };
    return <input className="field mono" style={{ width }} title={title} value={focus ? text : String(value)}
        onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); commit(); }} onChange={e => setText(e.target.value)}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

/** Turn, flip and scale: one set of controls for the lifted selection and for the grabbed brush. */
function Transform({ sized }: { sized: boolean }) {
    const s = P.st, target = P.transformTarget();
    if (!target || (target === 'brush' && !sized)) return null;
    const f = s.float, w = target === 'brush' ? s.brush!.w : f ? f.xf.w : s.sel!.w, h = target === 'brush' ? s.brush!.h : f ? f.xf.h : s.sel!.h;
    const setW = (v: number) => P.resizeTarget(v, s.lock ? Math.max(1, Math.round(h * v / w)) : h);
    const setH = (v: number) => P.resizeTarget(s.lock ? Math.max(1, Math.round(w * v / h)) : w, v);
    return (
        <>
            <div className="ph sect">{target === 'brush' ? 'Brush transform' : 'Selection transform'}</div>
            {f && <div className="prop"><span className="lbl">pos</span>
                <Num value={f.x} set={v => P.moveFloat(v, f.y)} min={-2048} max={2048} title="X of the lifted pixels" />
                <Num value={f.y} set={v => P.moveFloat(f.x, v)} min={-2048} max={2048} title="Y of the lifted pixels" /></div>}
            <div className="prop"><span className="lbl">size</span>
                <Num value={w} set={setW} min={1} max={1024} title="Width in pixels" />
                <Num value={h} set={setH} min={1} max={1024} title="Height in pixels" />
                <button className={'btn icon' + (s.lock ? ' on' : '')} title="Keep the shape when scaling" onClick={() => P.setLock(!s.lock)}><Stroke d="M7 11V8a5 5 0 0110 0v3M6 11h12v9H6z" /></button></div>
            <div className="prop">
                <button className="btn icon" title="Turn a quarter clockwise" onClick={() => P.transform(D.xfTurn)}><Stroke d="M20 11a8 8 0 10-3 6M20 5v6h-6" /></button>
                <button className="btn icon" title="Flip left to right" onClick={() => P.transform(t => D.xfFlip(t, 'x'))}><Stroke d="M12 3v18M9 7l-5 5 5 5zM15 7l5 5-5 5z" /></button>
                <button className="btn icon" title="Flip top to bottom" onClick={() => P.transform(t => D.xfFlip(t, 'y'))}><Stroke d="M3 12h18M7 9l5-5 5 5zM7 15l5 5 5-5z" /></button>
                {f && <><span className="spacer" />
                    <button className="btn" title="Put the pixels down (Enter)" onClick={() => P.commitFloat()}>Apply</button>
                    <button className="btn" title="Drop the change (Esc)" onClick={() => P.cancelFloat()}>Cancel</button></>}
            </div>
        </>
    );
}

/** The document: its name (its file is proto/<name>.paint). */
function DocSection() {
    const s = P.st, [text, setText] = useState(s.name), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(s.name); }, [s.name, focus]);
    return (
        <>
            <div className="ph sect">Document</div>
            <div className="prop"><span className="lbl">name</span>
                <input className="field" style={{ flex: 1, minWidth: 0 }} value={focus ? text : s.name}
                    title={s.file ? `Its file: ${s.file}. A new name renames the file when saved.` : 'Its file name when saved'}
                    onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); P.setDocName(text); }} onChange={e => setText(e.target.value)}
                    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setText(s.name); (e.target as HTMLInputElement).blur(); } }} />
            </div>
            <GodExport />
        </>
    );
}

/** The god export: how the picture god mode uses is made from this document. */
/** The animation's buffer and copper cost, made again only when the document changed. */
let costVer = -1, cost: AnimCost | null = null;
function layerCost(): AnimCost | null {
    const l = exportLayer(P.st.doc);
    if (!l) return null;
    if (costVer !== P.getVersion() || !cost) { cost = animCost(buildExport(P.st.doc), buildKeys(P.st.doc, l)); costVer = P.getVersion(); }
    return cost;
}
const LEVELS: { [K in keyof D.AnimLevels]: { v: D.AnimLevels[K]; label: string; tip: string }[] } = {
    pos: [{ v: 'scroll', label: 'scroll', tip: 'Hardware scroll: plane pointers and fine scroll (BPLCON1), no drawing' }, { v: 'off', label: 'still', tip: 'Stays where it is at the export frame' }],
    vis: [{ v: 'switch', label: 'switch', tip: 'The planes on and off (BPLCON0)' }, { v: 'off', label: 'still', tip: 'Stays as it is at the export frame' }],
    sy: [{ v: 'copper', label: 'copper', tip: 'The copper sets the modulo per line: lines skip or repeat picture rows' }, { v: 'off', label: 'still', tip: 'Stays as it is at the export frame' }],
    skew: [{ v: 'copper', label: 'copper', tip: 'The copper sets the scroll per line: each line starts at its own column' }, { v: 'off', label: 'still', tip: 'Stays as it is at the export frame' }],
};
function AnimLevelRows() {
    const s = P.st, g = s.doc.god, l = exportLayer(s.doc)!, c = layerCost();
    return (
        <>
            {animPlan(s.doc, l).filter(p => p.level ? p.keyed : p.warn).map(p => (
                <div key={p.prop} className={'prop' + (p.warn ? ' warnline' : '')}>
                    <span className="lbl">{p.prop}</span>
                    {p.level
                        ? <select className="field" value={g.levels[p.level]} title={p.how}
                            onChange={e => P.setExport({ levels: { ...g.levels, [p.level!]: e.target.value } })}>
                            {LEVELS[p.level].map(o => <option key={o.v} value={o.v} title={o.tip}>{o.label}</option>)}
                        </select>
                        : <span className="mono" title="The Amiga has no hardware for it: it stays as it is at the export frame">dropped</span>}
                </div>))}
            {c && <div className={'prop mono ' + (c.fits ? 'muted' : 'warnline')}
                title={c.fits ? `Buffer: ${c.lay.rowBytes} bytes × ${c.lay.rows} rows × ${c.lay.planes} planes, blank columns either side for the scroll. Copper: busiest frame ${c.copperMax} instructions (average ${c.copperAvg.toFixed(0)}), about ${c.cpuMax.toFixed(2)} % of the CPU's frame. No sprite 7 (its fetch slot is used for the fine scroll).`
                    : `Buffer too big: ${(c.lay.bytes / 1024).toFixed(1)} KB, at most 128 KB`}>
                {(c.lay.bytes / 1024).toFixed(1)} KB · cop {c.copperMax} · {c.cpuMax.toFixed(2)}% CPU</div>}
        </>
    );
}
function GodExport() {
    const s = P.st, g = s.doc.god, set = P.setExport, layer = exportLayer(s.doc);
    const { w, h } = exportSize(g, s.doc), sl = slots(g), kb = chipBytes(w, h, g.planes) / 1024;
    const out = s.file ? P.exportPath(s.file) : 'demo/img/' + s.name + '.png';
    return (
        <>
            <div className="prop">
                <span className="lbl">god</span>
                <input type="checkbox" checked={g.on} title={`Export for god mode: ${out}, rebuilt on every save`} onChange={e => set({ on: e.target.checked, frame: e.target.checked ? s.time.t : g.frame })} />
                {g.on && <><span className="spacer" />
                    <button className={'btn' + (s.preview ? ' on' : '')} title="Show the export over the canvas, as god mode gets it" onClick={() => P.setPreview(!s.preview)}>Preview</button></>}
            </div>
            {g.on && <>
                <div className="prop">
                    <span className="lbl">export</span>
                    <select className="field" value={layer ? layer.id : 0} title="The page flattened (a still picture), or one layer at its own size with its animation (picture + keys file)"
                        onChange={e => set({ unit: +e.target.value })}>
                        <option value={0}>page</option>
                        {s.doc.layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                </div>
                {!layer && <><div className="prop">
                    <span className="lbl">size</span>
                    <select className="field" value={g.sizeBy} title="Size as a percentage of the page, or in pixels" onChange={e => set({ sizeBy: e.target.value as 'percent' | 'pixels' })}>
                        <option value="percent">%</option><option value="pixels">px</option>
                    </select>
                    {g.sizeBy === 'percent'
                        ? <Num value={g.percent} set={v => set({ percent: v })} min={1} max={320} title="Size in percent of the 320 × 256 page" />
                        : <><Num value={g.w} set={v => set({ w: v })} min={1} max={1024} title="Width in pixels" /><Num value={g.h} set={v => set({ h: v })} min={1} max={1024} title="Height in pixels" /></>}
                    <span className="mono muted">{w}×{h}</span>
                </div>
                <div className="prop">
                    <span className="lbl">resample</span>
                    <select className="field" value={g.resample} title="Nearest: each pixel takes the one it lands on. Smooth: the average of the pixels it covers, then reduced again." onChange={e => set({ resample: e.target.value as 'nearest' | 'smooth' })}>
                        <option value="nearest">nearest</option><option value="smooth">smooth</option>
                    </select>
                </div></>}
                <div className="prop">
                    <span className="lbl">planes</span>
                    <select className="field" value={g.planes} title="Bitplanes: 2 to the power of this many colours. 5 planes takes CPU time during the display and shares colours 16-31 with the sprites."
                        onChange={e => set({ planes: +e.target.value as D.ExportSettings['planes'] })}>
                        {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                    <span className="lbl slots">slots</span>
                    <Num value={sl.from} set={v => set({ from: v })} min={0} max={31} width={40} title="First colour slot the picture may use" />
                    <Num value={sl.to} set={v => set({ to: v })} min={0} max={31} width={40} title="Last colour slot the picture may use (the others stay free)" />
                </div>
                <div className="prop">
                    <span className="lbl">dither</span>
                    <select className="field" value={g.dither} title="Mixing neighbouring colours for the ones in between. Ordered: a regular pattern. Floyd-Steinberg: spread error." onChange={e => set({ dither: e.target.value as D.ExportSettings['dither'] })}>
                        <option value="none">none</option><option value="ordered">ordered</option><option value="fs">Floyd-Steinberg</option>
                    </select>
                </div>
                <div className="prop">
                    <span className="lbl">frame</span>
                    <Num value={g.frame} set={v => set({ frame: v })} min={0} max={s.doc.length - 1} title="The frame of the document that is exported" />
                    <button className="btn" title="Export the frame shown now" onClick={() => set({ frame: s.time.t })}>Now</button>
                </div>
                {layer && <AnimLevelRows />}
                {!layer && <div className={'prop mono ' + (g.planes > 4 ? 'warnline' : 'muted')} title={g.planes > 4 ? 'The 5th plane takes CPU time during the display, and colours 16-31 are shared with the sprites' : `${g.planes} planes × ${Math.ceil(w / 16) * 2} bytes × ${h} lines`}>
                    {kb.toFixed(1)} KB chip · {sl.to - sl.from + 1} colours</div>}
            </>}
        </>
    );
}

export function PaintInspector() {
    usePaint();
    const s = P.st, doc = s.doc, tool = P.TOOLS.find(t => t.id === s.tool)!, l = P.activeLayer(), c = doc.palette[s.fg];
    const chan = (k: number) => (c >> (8 - 4 * k)) & 15;
    const setChan = (k: number, val: number) => P.setPaletteColour(s.fg, (c & ~(15 << (8 - 4 * k))) | (val << (8 - 4 * k)));
    const sized = s.tool === 'draw' || s.tool === 'line' || s.tool === 'eraser';
    return (
        <aside className="panel inspector">
            <div className="ph">Inspector</div>
            <div className="prop"><span className="head">{tool.name}</span></div>
            {sized && (s.brush
                ? <div className="prop"><span className="lbl">brush</span><span className="mono">{s.brush.w} × {s.brush.h}</span>
                    <button className="btn" title="Drop the grabbed brush: back to the square brush" onClick={() => P.setBrush(null)}>Square</button></div>
                : <div className="prop"><span className="lbl">size</span><Num value={s.size} set={P.setSize} min={1} max={16} title="Brush size in pixels ([ and ])" /></div>)}
            <Transform sized={sized} />

            <DocSection />
            <div className="ph sect">Palette</div>
            <div className="prop">
                <span className="lbl">colours</span>
                <select className="field" title="Colours in the document (bitplanes: 1 to 5)" value={doc.colours} onChange={e => P.setColours(+e.target.value as Colours)}>
                    {[2, 4, 8, 16, 32].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
            </div>
            <div className="swatches">
                {doc.palette.slice(0, doc.colours).map((p, i) => (
                    <button key={i} className={'sw' + (i === s.fg ? ' fg' : '') + (i === s.bg ? ' bg' : '')} style={{ background: D.css(p) }}
                        title={`${i} · ${D.hex3(p)} · left click: foreground, right click: background`}
                        onClick={() => P.setColour('fg', i)} onContextMenu={e => { e.preventDefault(); P.setColour('bg', i); }} />
                ))}
            </div>
            <div className="prop"><span className="lbl">colour</span><span className="mono">{s.fg} · {D.hex3(c)}</span></div>
            {['R', 'G', 'B'].map((name, k) => (
                <div className="prop" key={name}>
                    <span className="lbl rgb">{name}</span>
                    <input type="range" className="slider chan" min={0} max={15} step={1} value={chan(k)} title={`${name} of the foreground colour (0-15)`}
                        onPointerDown={() => P.checkpoint()} onChange={e => setChan(k, +e.target.value)} />
                    <span className="mono val">{chan(k)}</span>
                </div>
            ))}

            {l && <>
                <div className="ph sect">Layer</div>
                <div className="prop"><span className="lbl">name</span><span className="lname">{l.name}</span><span className="mono muted">{l.w} × {l.h}</span></div>
                <div className="prop"><span className="lbl">pos</span>
                    <Num value={l.x} set={v => P.setProp(l.id, 'pos', [v, l.y])} min={-2048} max={2048} title="Position X on the page" />
                    <Num value={l.y} set={v => P.setProp(l.id, 'pos', [l.x, v])} min={-2048} max={2048} title="Position Y on the page" /><KeyDot l={l} p="pos" /></div>
                <div className="prop"><span className="lbl">scale</span>
                    <Num value={l.sx} set={v => P.setProp(l.id, 'scale', [v, l.sy])} min={-1000} max={1000} title="Scale X in percent (negative mirrors)" />
                    <Num value={l.sy} set={v => P.setProp(l.id, 'scale', [l.sx, v])} min={-1000} max={1000} title="Scale Y in percent (negative mirrors)" /><KeyDot l={l} p="scale" /></div>
                <div className="prop"><span className="lbl">turn</span>
                    <Num value={l.rot} set={v => P.setProp(l.id, 'rot', [v])} min={-3600} max={3600} title="Rotation in degrees, clockwise, about the layer's centre" /><KeyDot l={l} p="rot" /></div>
                <div className="prop"><span className="lbl">skew</span>
                    <Num value={l.skew} set={v => P.setProp(l.id, 'skew', [v])} min={-85} max={85} title="Skew in degrees" /><KeyDot l={l} p="skew" /></div>
                <div className="prop"><span className="lbl">visible</span>
                    <input type="checkbox" checked={l.visible} title="Show the layer" onChange={e => P.setProp(l.id, 'vis', [e.target.checked ? 1 : 0])} /><span className="spacer" /><KeyDot l={l} p="vis" /></div>
            </>}
        </aside>
    );
}

/** The paint document's own time: transport, scrubber and the layers' tracks. */
export function PaintTimeline() {
    usePaint();
    const T = P.st.time, end = P.st.doc.length - 1;
    const [len, setLen] = useState(String(P.st.doc.length / P.FPS));
    useEffect(() => setLen(String(P.st.doc.length / P.FPS)), [P.st.doc.length]);
    return (
        <section className="timeline">
            <div className="transport">
                <label className="len" title="Length of the paint document (1-60 s)">
                    <input className="field mono" value={len} onChange={e => setLen(e.target.value)} onBlur={() => P.setLength(parseFloat(len) || 5)}
                        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') P.setLength(parseFloat(len) || 5); }} /> s
                </label>
                <span className="gap" />
                <button className="btn icon" title="Go to the start" onClick={() => { P.play(false); P.seek(0); }}><Svg d={ICON.start} /></button>
                <button className="btn icon" title="One frame back" onClick={() => { P.play(false); P.seek(T.t - 1); }}><Svg d={ICON.back} /></button>
                <button className="btn icon" title="Play / pause" onClick={() => P.play(!T.playing)}><Svg d={T.playing ? ICON.pause : ICON.play} /></button>
                <button className="btn icon" title="One frame forward" onClick={() => { P.play(false); P.seek(T.t + 1); }}><Svg d={ICON.fwd} /></button>
                <button className="btn icon" title="Go to the end" onClick={() => { P.play(false); P.seek(end); }}><Svg d={ICON.end} /></button>
                <span className="gap" />
                <button className={'btn icon' + (T.loop ? ' on' : '')} title="Loop" onClick={() => P.setLoop(!T.loop)}><Svg d={ICON.loop} /></button>
            </div>
            <div className="scrub">
                <span className="track-names-gap muted">time</span>
                <input type="range" className="slider" min={0} max={end} step={1} value={T.t} onChange={e => { P.play(false); P.seek(+e.target.value); }} />
                <span className="when mono">{(T.t / P.FPS).toFixed(2)} / {(P.st.doc.length / P.FPS).toFixed(2)} s</span>
            </div>
            <LayerTracks />
        </section>
    );
}

const EASE_NAMES: Record<D.Ease, string> = { linear: 'Linear', in: 'Ease in', out: 'Ease out', inOut: 'Ease in and out', hold: 'Hold' };
/**
 * Every layer as a track (top = front), with its Pos, Scale, Rotation, Skew and Visible tracks when open.
 * Double-click a track: a key there. Click a key: go to its time. Drag: retime. Right-click: easing, delete.
 */
function LayerTracks() {
    const s = P.st, end = Math.max(1, s.doc.length - 1), area = useRef<HTMLDivElement>(null);
    const drag = useRef<{ id: number; p: D.Prop; t: number; moved: boolean } | null>(null);
    const left = (t: number) => `calc(4px + (100% - 8px) * ${t / end})`;
    const frameAt = (clientX: number) => { const r = area.current!.getBoundingClientRect(); return Math.max(0, Math.min(end, Math.round((clientX - r.left - 4) / (r.width - 8) * end))); };
    const rows: { l: D.Layer; p?: D.Prop; label: string }[] = [];
    for (const l of s.doc.layers.slice().reverse()) {
        rows.push({ l, label: l.name });
        if (s.open.has(l.id)) for (const { id, label } of D.PROPS) rows.push({ l, p: id, label });
    }
    const menu = (e: React.MouseEvent, l: D.Layer, p: D.Prop, k: D.PKey) => {
        e.preventDefault();
        const items: MenuItem[] = p === 'vis' ? [] : (Object.keys(EASE_NAMES) as D.Ease[]).map(x => ({ label: EASE_NAMES[x], checked: k.ease === x, onSelect: () => P.setKeyEase(l.id, p, k.t, x) }));
        openMenu(e.clientX, e.clientY, [...items, { label: 'Delete key', onSelect: () => P.toggleKey(l.id, p, k.t) }]);
    };
    return (
        <div className="tracks">
            <div className="track-names">
                {rows.map(r => r.p
                    ? <div key={r.l.id + r.p} className="track-name sub">{r.label}</div>
                    : <div key={r.l.id} className={'track-name root lroot' + (r.l.id === s.layer ? ' sel' : '')} onClick={() => P.selectLayer(r.l.id)}>
                        <span className="arrow" title="Open or close the layer's tracks" onClick={e => { e.stopPropagation(); P.toggleOpen(r.l.id); }}>{s.open.has(r.l.id) ? '▼' : '▶'}</span>
                        <span className="name">{r.label}</span></div>)}
            </div>
            <div className="track-area lanes" ref={area}>
                {rows.map(r => (
                    <div key={r.l.id + (r.p ?? '')} className={'lane' + (r.p ? '' : ' root')}
                        title={r.p ? 'Double-click: a key here' : undefined}
                        onDoubleClick={e => { if (r.p) { const t = frameAt(e.clientX); P.seek(t); P.toggleKey(r.l.id, r.p, t); } }}>
                        {(r.p ? r.l.tracks[r.p] ?? [] : D.PROPS.flatMap(q => r.l.tracks[q.id] ?? [])).map((k, i) => (
                            <span key={i} className={'pkey' + (r.p ? '' : ' dim') + (k.t === s.time.t ? ' now' : '')} style={{ left: left(k.t) }}
                                title={r.p ? `${(k.t / P.FPS).toFixed(2)} s · ${k.v.join(', ')} · drag to retime, right-click for easing` : undefined}
                                onPointerDown={e => { if (!r.p || e.button !== 0) return; e.stopPropagation(); (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { id: r.l.id, p: r.p, t: k.t, moved: false }; }}
                                onPointerMove={e => { const d = drag.current; if (!d) return; const t = frameAt(e.clientX); if (t === d.t) return; if (!d.moved) { P.checkpoint(); d.moved = true; } if (P.moveKey(d.id, d.p, d.t, t)) d.t = t; }}
                                onPointerUp={() => { const d = drag.current; drag.current = null; if (d && !d.moved) { P.selectLayer(d.id); P.seek(d.t); } }}
                                onDoubleClick={e => e.stopPropagation()}
                                onContextMenu={e => { if (r.p) menu(e, r.l, r.p, k); }} />
                        ))}
                    </div>
                ))}
                <div className="cursor" style={{ left: left(s.time.t) }} />
            </div>
            <div className="track-end" />
        </div>
    );
}

/** Status bar: what the tool does, then what is under the mouse. */
export function PaintStatus() {
    usePaint();
    useSyncExternalStore(P.subscribeMouse, P.getMouseVersion);
    const s = P.st, m = P.mouse, tool = P.TOOLS.find(t => t.id === s.tool)!;
    const c = m.inside ? D.pick(s.doc, m.x, m.y) : -1;
    return (
        <>
            <span>{tool.name}: {tool.hint} · wheel zooms, Space-drag or middle-drag pans, F fits</span>
            <span className="mono">{m.inside ? `x ${m.x} y ${m.y} · colour ${c} ${D.hex3(s.doc.palette[c])}` : ''}</span>
            <span className="muted">{s.msg}</span>
        </>
    );
}
export function PaintInfo() {
    usePaint();
    const s = P.st;
    return <span className="muted">{s.file ?? s.name + '.paint (not in the project)'}{s.dirty ? ' *' : ''} · {D.DOC_W} × {D.DOC_H} · {s.doc.colours} colours · {s.doc.layers.length} layers · layer {P.activeLayer()?.name ?? '-'} · zoom {s.zoom}×{s.grid ? ` · grid ${s.gridSize}` : ''}{s.snap ? ' · snap' : ''}</span>;
}

/** A picture with more colours than the document: how to bring it in. */
export function ImportDialog() {
    usePaint();
    const p = P.st.pending;
    const [palette, setPalette] = useState<'image' | 'doc'>('image'), [dither, setDither] = useState(false);
    if (!p) return null;
    return (
        <div className="ai-lock dialog-lock">
            <div className="dialog">
                <div className="head">Import {p.name}</div>
                <div className="mono muted">{p.pic.w} × {p.pic.h} · {p.colours > 256 ? 'over 256' : p.colours} colours → {P.st.doc.colours}</div>
                <div className="prop">
                    <span className="lbl">palette</span>
                    <button className={'btn' + (palette === 'image' ? ' on' : '')} title={`Reduce the picture to ${P.st.doc.colours} colours and make them the document's palette. Other layers are mapped to the nearest new colour.`} onClick={() => setPalette('image')}>From picture</button>
                    <button className={'btn' + (palette === 'doc' ? ' on' : '')} title="Keep the document's palette: every pixel takes its nearest colour." onClick={() => setPalette('doc')}>Keep document's</button>
                </div>
                <label className="prop" title="Mix neighbouring colours to fake the ones in between (Floyd-Steinberg)">
                    <span className="lbl">dither</span><input type="checkbox" checked={dither} onChange={e => setDither(e.target.checked)} />
                </label>
                <div className="prop">
                    <span className="spacer" />
                    <button className="btn" onClick={() => P.cancelImport()}>Cancel</button>
                    <button className="btn on" onClick={() => P.finishImport(p, palette, dither)}>Import</button>
                </div>
            </div>
        </div>
    );
}
