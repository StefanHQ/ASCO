/* Menu builders shared by the menu bar, outliner, inspector and timeline. */

import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { findNode, fpsLabel, isGlobal, propPath, TICK_OPTIONS, type NodeDoc, type SceneDoc } from '../project/model';
import { keyAt } from '../project/keys';
import { nodeTicks } from '../project/nodes';
import { objectTypes } from '../project/registry';
import type { PropDef } from '../project/props';
import { EXAMPLE_LABELS } from '../project/examples';
import { shortcut, type MenuItem } from './ContextMenu';
import { scene, useEditor } from './store';

const SEP: MenuItem = { label: '', separator: true };

/** Ticks submenu for a property track: Inherit (from the node) or its own rate. */
export function ticksMenu(s: SceneDoc, nodeId: string, prop: string): MenuItem {
  const st = useEditor.getState();
  const n = findNode(s, nodeId)!;
  const own = n.trackTicks?.[prop];
  const path = propPath(nodeId, prop);
  return {
    label: 'Ticks',
    submenu: [
      { label: `Inherit (${fpsLabel(nodeTicks(s, n))} fps)`, checked: !own, onSelect: () => st.setTrackTicks(path, null) },
      SEP,
      ...TICK_OPTIONS.map(([t, l]): MenuItem => ({ label: `${l} (${fpsLabel(t)} fps)`, checked: own === t, onSelect: () => st.setTrackTicks(path, t) })),
    ],
  };
}

/** Right-click on a property (inspector, outliner, timeline name). */
export function propMenu(s: SceneDoc, n: NodeDoc, d: PropDef): MenuItem[] {
  const st = useEditor.getState();
  const path = propPath(n.id, d.key);
  const onKey = !!keyAt(n.tracks[d.key], st.frame);
  const items: MenuItem[] = [];
  if (d.animatable) items.push({ label: onKey ? 'Remove key at playhead' : 'Add key at playhead', onSelect: () => st.toggleKey(path) });
  if (d.animatable && d.type === 'number')
    items.push({
      label: 'Add behaviour',
      submenu: [
        { label: '∿ Oscillator', onSelect: () => st.addBehaviour(path, 'oscillator') },
        { label: '≈ Noise', onSelect: () => st.addBehaviour(path, 'noise') },
      ],
    });
  if (d.animatable) items.push(ticksMenu(s, n.id, d.key));
  if (!items.length) items.push({ label: 'Not animatable', disabled: true });
  return items;
}

/** Right-click on a node (outliner, timeline node row). */
export function nodeMenu(s: SceneDoc, n: NodeDoc): MenuItem[] {
  const st = useEditor.getState();
  if (isGlobal(s, n.id)) return [{ label: `${n.name} is part of every scene`, disabled: true }];
  const i = s.objects.findIndex((o) => o.id === n.id);
  return [
    { label: 'Duplicate', shortcut: shortcut('D'), onSelect: () => st.duplicateNode(n.id) },
    { label: 'Delete', shortcut: 'Del', onSelect: () => st.deleteNode(n.id) },
    SEP,
    { label: 'Move towards front', disabled: i <= 0, onSelect: () => st.moveNode(n.id, -1) },
    { label: 'Move towards back', disabled: i >= s.objects.length - 1, onSelect: () => st.moveNode(n.id, 1) },
  ];
}

/** Moving objects first (sprites, bobs), then the effects. */
const MOVERS = ['sprite', 'bob'];
export function addMenu(): MenuItem[] {
  const item = (t: ReturnType<typeof objectTypes>[number]): MenuItem => ({ label: `${t.glyph}  ${t.label}`, onSelect: () => useEditor.getState().addObject(t.type) });
  const all = objectTypes();
  return [...all.filter((t) => MOVERS.includes(t.type)).map(item), { label: '', separator: true }, ...all.filter((t) => !MOVERS.includes(t.type)).map(item)];
}

// ---------------------------------------------------------------- menu bar

interface UiState {
  modal: 'json' | null;
  openModal(m: 'json' | null): void;
}
export const useUi = create<UiState>((set) => ({ modal: null, openModal: (modal) => set({ modal }) }));

export function menuBar(onResetLayout: () => void): [string, () => MenuItem[]][] {
  const st = () => useEditor.getState();
  return [
    ['File', () => [
      { label: 'New project', onSelect: () => st().newProject() },
      { label: 'Open example', submenu: EXAMPLE_LABELS.map(([k, l]) => ({ label: l, onSelect: () => st().openExample(k) })) },
      SEP,
      { label: 'Project JSON… (import / export)', onSelect: () => useUi.getState().openModal('json') },
    ]],
    ['Edit', () => {
      const s = scene(st());
      const sel = st().sel;
      const obj = sel.kind === 'node' && !isGlobal(s, sel.id) ? sel.id : null;
      return [
        { label: 'Undo', shortcut: shortcut('Z'), disabled: !st().canUndo, onSelect: () => st().undo() },
        { label: 'Redo', shortcut: `⇧${shortcut('Z')}`, disabled: !st().canRedo, onSelect: () => st().redo() },
        SEP,
        { label: 'Duplicate object', shortcut: shortcut('D'), disabled: !obj, onSelect: () => obj && st().duplicateNode(obj) },
        { label: 'Delete object', disabled: !obj, onSelect: () => obj && st().deleteNode(obj) },
      ];
    }],
    ['Add', addMenu],
    ['View', () => [{ label: 'Reset layout', onSelect: onResetLayout }]],
  ];
}

// ---------------------------------------------------------------- project JSON dialog

export function ProjectModal() {
  const modal = useUi((s) => s.modal);
  useEffect(() => {
    if (!modal) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') useUi.getState().openModal(null); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [modal]);
  return modal === 'json' ? <JsonModal /> : null;
}

/** Mounted fresh each time it opens, so the text is the project as it is right now. */
function JsonModal() {
  const close = () => useUi.getState().openModal(null);
  const [text, setText] = useState(() => useEditor.getState().exportJson());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = (t: string) => {
    try { useEditor.getState().importJson(t); setMsg({ ok: true, text: 'Project loaded.' }); close(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setMsg({ ok: true, text: 'Copied to the clipboard.' }); }
    catch { const ta = document.getElementById('in-json') as HTMLTextAreaElement | null; ta?.select(); setMsg({ ok: true, text: 'Selected: press Ctrl/⌘ + C to copy.' }); }
  };
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="json-title" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal-card">
        <h2 id="json-title">Project JSON</h2>
        <p className="hint">This is the whole project as plain JSON: copy it to save or share, or paste / open a file to load one. Loading replaces the current project.</p>
        <textarea id="in-json" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} />
        {msg && <p className={`hint ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</p>}
        <div className="actions">
          <button className="btn" onClick={() => fileRef.current?.click()}>Open file…</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const r = new FileReader();
            r.onload = () => { setText(String(r.result)); load(String(r.result)); };
            r.readAsText(f);
          }} />
          <span className="spacer" />
          <button className="btn" onClick={copy}>Copy</button>
          <button className="btn primary" onClick={() => load(text)}>Load this</button>
          <button className="btn" onClick={close}>Close</button>
        </div>
      </div>
    </div>
  );
}
