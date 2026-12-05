/* Editor state + commands. Every UI action goes through a command here, so scripts
 * and the AGENT can later call the same functions (and undo/redo can hook in). */

import { create } from 'zustand';
import { DEFAULT_SETTINGS, findNode, groupOf, type Group, propPath, splitPath, type Ease, type Interp, type Key, type ProjectDoc, type ProjectSettings, type PropPath, type SceneDoc } from '../project/model';
import type { Json } from '../project/props';
import { PROP_TYPES } from '../project/props';
import { keyAt, moveKey, removeKey, setEase, setInterp, upsertKey } from '../project/keys';
import { createNode, createTestProject, hasKeys, migrateProject, newNodeId, NODE_TYPES, propDef, propValue } from '../project/nodes';
import { createBehaviour, type BehaviourDoc, type BehaviourType } from '../project/behaviours';
import { sceneProgram } from '../project/program';
import { EXAMPLES } from '../project/examples';
import { engine } from './engine';

const AUTOSAVE_KEY = 'asco.project.v3';
const HISTORY_MAX = 200;
/** Edits with the same key within this time merge into one undo step (slider drags, typing). */
const COALESCE_MS = 800;

export type Selection =
  | { kind: 'project' }
  | { kind: 'scene' }
  /** A node, optionally with one of its properties focused. */
  | { kind: 'node'; id: string; prop?: string };

export interface KeyRef {
  path: PropPath; // "palette.col00"
  f: number;
}

interface EditorState {
  project: ProjectDoc;
  sel: Selection;
  selKey: KeyRef | null;
  /** Copied keyframe (editor clipboard), with the type of property it came from. */
  clipboard: { type: string; key: Key } | null;
  expanded: Record<string, boolean>;
  /** Playhead. */
  frame: number;
  playing: boolean;
  copSpeed: number;
  /** Timeline zoom: pixels per frame. */
  ppf: number;
  /** Bumped (throttled) when the debug panels should refresh. */
  tick: number;

  select(sel: Selection): void;
  selectKey(k: KeyRef | null): void;
  toggleExpand(id: string): void;

  togglePlay(): void;
  seek(f: number): void;
  stepFrames(n: number): void;
  setCopSpeed(v: number): void;
  setZoom(ppf: number): void;

  setProjectName(name: string): void;
  setSceneName(name: string): void;
  setNodeName(id: string, name: string): void;
  setLength(frames: number): void;
  /** Scene update rate in vertical blanks: 1 = 50 fps, 2 = 25, 3 = 16.7, 4 = 12.5. */
  setUpdateEvery(n: number): void;
  /** Set a property (JSON form, e.g. "$F00"). If it is animated, this writes a key at the playhead. */
  setProp(path: PropPath, value: Json): void;
  /** Add a key at the playhead, or remove the one that is there. */
  toggleKey(path: PropPath): void;
  addKey(path: PropPath, f: number): void;
  moveKey(path: PropPath, from: number, to: number): boolean;
  deleteKey(path: PropPath, f: number): void;
  setEase(path: PropPath, f: number, e: Ease): void;
  setInterp(path: PropPath, f: number, i: Interp): void;
  copyKey(path: PropPath, f: number): void;
  cutKey(path: PropPath, f: number): void;
  /** Paste the copied key on a property at frame f. Only onto a property of the same type. */
  pasteKey(path: PropPath, f: number): boolean;
  canPaste(path: PropPath): boolean;
  setFlickerBelow50(v: ProjectSettings['flickerBelow50fps']): void;
  /** Node ticks (VBLs per update); null = inherit from the scene. */
  setNodeTicks(id: string, ticks: number | null): void;
  /** Track ticks; null = inherit from the node. */
  setTrackTicks(path: PropPath, ticks: number | null): void;

  // ---- objects (layer stack) ----
  /** Add an effect object in front of everything; returns its id. */
  addObject(type: string, parent?: string): string;
  deleteNode(id: string): void;
  duplicateNode(id: string): void;
  /** Move an object in the layer stack: -1 = towards the front, +1 = towards the back. */
  moveNode(id: string, dir: -1 | 1): void;

  // ---- behaviours ----
  addBehaviour(path: PropPath, type: BehaviourType): void;
  updateBehaviour(path: PropPath, id: string, patch: Partial<BehaviourDoc>): void;
  removeBehaviour(path: PropPath, id: string): void;

  // ---- history + files ----
  canUndo: boolean;
  canRedo: boolean;
  undo(): void;
  redo(): void;
  /** Replace the whole project (open / import / example). Clears undo history. */
  loadProject(p: ProjectDoc): void;
  newProject(): void;
  openExample(name: string): void;
  /** Parse, check and load project JSON. Throws a readable error if it isn't a project. */
  importJson(text: string): void;
  exportJson(): string;
}

export const scene = (s: { project: ProjectDoc }): SceneDoc => s.project.scenes[0];

function nodeOf(s: SceneDoc, path: PropPath) {
  const [id, prop] = splitPath(path);
  const n = findNode(s, id);
  if (!n) throw new Error(`No node "${id}"`);
  return { n, prop };
}

/** JSON value of a property at frame f. */
const typeOf = (s: SceneDoc, path: PropPath) => { const { n, prop } = nodeOf(s, path); return propDef(n, prop).type; };

/** Project settings (stable reference, safe as a zustand selector). */
export const settingsSel = (st: { project: ProjectDoc }): ProjectSettings => st.project.settings ?? DEFAULT_SETTINGS;

function jsonAt(s: SceneDoc, path: PropPath, f: number): Json {
  const { n, prop } = nodeOf(s, path);
  const T = PROP_TYPES[propDef(n, prop).type];
  return T.serialize(propValue(n, prop, f, f, false) as never);
}

const undoStack: ProjectDoc[] = [];
const redoStack: ProjectDoc[] = [];
let lastEdit = { key: '', at: 0 };

/** Load the autosaved project, if there is one and it reads. */
function initialProject(): ProjectDoc {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) return migrateProject(JSON.parse(raw));
  } catch { /* no storage or bad data: start fresh */ }
  return EXAMPLES.showcase();
}

/** Selection still valid in this project? Else fall back to the scene. */
function validSel(p: ProjectDoc, sel: Selection): Selection {
  if (sel.kind !== 'node') return sel;
  return findNode(p.scenes[0], sel.id) ? sel : { kind: 'scene' };
}

export const useEditor = create<EditorState>((set, get) => {
  /** Apply an edit to a copy of the project, then rebuild the simulation.
   *  key: edits with the same key in quick succession share one undo step. */
  const edit = (fn: (s: SceneDoc, p: ProjectDoc) => void, key = '') => {
    const before = get().project;
    const p = structuredClone(before);
    fn(p.scenes[0], p);
    const now = Date.now();
    if (!(key && key === lastEdit.key && now - lastEdit.at < COALESCE_MS)) {
      undoStack.push(before);
      if (undoStack.length > HISTORY_MAX) undoStack.shift();
    }
    lastEdit = { key, at: now };
    redoStack.length = 0;
    set({ project: p, canUndo: true, canRedo: false });
    engine.length = p.scenes[0].length;
    engine.rebuild();
  };
  /** Swap in a project from history. */
  const restore = (p: ProjectDoc) => {
    lastEdit = { key: '', at: 0 };
    set((st) => ({ project: p, sel: validSel(p, st.sel), selKey: null, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 }));
    engine.length = p.scenes[0].length;
    engine.rebuild();
  };

  return {
    project: initialProject(),
    canUndo: false,
    canRedo: false,
    sel: { kind: 'scene' },
    selKey: null,
    clipboard: null,
    expanded: { project: true, scene: true, globals: true, objects: true },
    frame: 0,
    playing: false,
    copSpeed: 1,
    ppf: 4,
    tick: 0,

    select(sel) { set({ sel, selKey: null }); },
    selectKey(k) {
      set({ selKey: k });
      if (k) {
        const [id, prop] = splitPath(k.path);
        set({ sel: { kind: 'node', id, prop } });
      }
    },
    toggleExpand(id) { set((s) => ({ expanded: { ...s.expanded, [id]: !s.expanded[id] } })); },

    togglePlay() {
      engine.playing = !engine.playing;
      set({ playing: engine.playing });
    },
    seek(f) { engine.seek(f); },
    stepFrames(n) {
      engine.playing = false;
      set({ playing: false });
      engine.seek(engine.frame + n);
    },
    setCopSpeed(v) {
      engine.runner.m.opts.copSpeed = v;
      set({ copSpeed: v });
      engine.renderNow();
    },
    setZoom(ppf) { set({ ppf: Math.max(0.5, Math.min(24, ppf)) }); },

    setProjectName(name) { edit((_, p) => { p.name = name; }, 'pname'); },
    setSceneName(name) { edit((s) => { s.name = name; }, 'sname'); },
    setNodeName(id, name) { edit((s) => { const n = findNode(s, id); if (n) n.name = name; }, `name:${id}`); },
    setLength(frames) {
      edit((s) => { s.length = Math.max(10, Math.min(15000, Math.round(frames))); });
      if (engine.frame >= engine.length) engine.seek(engine.length - 1);
    },
    setUpdateEvery(n) { edit((s) => { s.updateEvery = Math.max(1, Math.min(4, Math.round(n))); }); },
    setProp(path, value) {
      const f = get().frame;
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        if (hasKeys(n, prop)) n.tracks[prop] = upsertKey(n.tracks[prop], f, value);
        else n.props[prop] = value;
      }, `prop:${path}:${f}`);
    },
    toggleKey(path) {
      const f = get().frame;
      const { n, prop } = nodeOf(scene(get()), path);
      if (keyAt(n.tracks[prop], f)) get().deleteKey(path, f);
      else get().addKey(path, f);
    },
    addKey(path, f) {
      const v = jsonAt(scene(get()), path, f);
      edit((s) => { const { n, prop } = nodeOf(s, path); n.tracks[prop] = upsertKey(n.tracks[prop], f, v); });
      get().selectKey({ path, f });
    },
    moveKey(path, from, to) {
      const { n, prop } = nodeOf(scene(get()), path);
      const next = moveKey(n.tracks[prop], from, to);
      if (!next) return false;
      edit((s) => { nodeOf(s, path).n.tracks[prop] = next; });
      const k = get().selKey;
      if (k && k.path === path && k.f === from) set({ selKey: { path, f: to } });
      return true;
    },
    deleteKey(path, f) {
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        const next = removeKey(n.tracks[prop], f);
        if (next.length) n.tracks[prop] = next;
        else {
          // Last key gone: its value becomes the static value.
          const last = keyAt(n.tracks[prop], f);
          if (last) n.props[prop] = last.v;
          delete n.tracks[prop];
        }
      });
      const k = get().selKey;
      if (k && k.path === path && k.f === f) set({ selKey: null });
    },
    setEase(path, f, e) {
      edit((s) => { const { n, prop } = nodeOf(s, path); n.tracks[prop] = setEase(n.tracks[prop], f, e); });
    },
    setInterp(path, f, i) {
      edit((s) => { const { n, prop } = nodeOf(s, path); n.tracks[prop] = setInterp(n.tracks[prop], f, i); });
    },
    copyKey(path, f) {
      const s = scene(get());
      const { n, prop } = nodeOf(s, path);
      const k = keyAt(n.tracks[prop], f);
      if (k) set({ clipboard: { type: typeOf(s, path), key: { ...k } } });
    },
    cutKey(path, f) {
      get().copyKey(path, f);
      get().deleteKey(path, f);
    },
    canPaste(path) {
      const c = get().clipboard;
      return !!c && c.type === typeOf(scene(get()), path);
    },
    pasteKey(path, f) {
      const c = get().clipboard;
      if (!c || !get().canPaste(path)) return false;
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        const others = (n.tracks[prop] ?? []).filter((k) => k.f !== f);
        n.tracks[prop] = [...others, { ...c.key, f }].sort((a, b) => a.f - b.f);
      });
      get().selectKey({ path, f });
      return true;
    },
    setNodeTicks(id, ticks) {
      edit((s) => { const n = findNode(s, id); if (!n) return; if (ticks) n.ticks = ticks; else delete n.ticks; });
    },
    setTrackTicks(path, ticks) {
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        const tt = { ...(n.trackTicks ?? {}) };
        if (ticks) tt[prop] = ticks; else delete tt[prop];
        if (Object.keys(tt).length) n.trackTicks = tt; else delete n.trackTicks;
      });
    },
    setFlickerBelow50(v) { edit((_, p) => { p.settings = { ...p.settings, flickerBelow50fps: v } as ProjectSettings; }); },

    // ---- objects ----
    addObject(type, parent) {
      const T = NODE_TYPES[type];
      if (!T || T.kind === 'global') return '';
      const id = newNodeId(scene(get()), type);
      const group: Group = T.kind === 'controller' ? 'controllers' : T.kind === 'component' ? 'components' : 'objects';
      edit((s) => {
        const n = createNode(type, id, T.label);
        if (T.kind === 'component') n.parent = parent ?? (T.attachTo?.[0] === 'display' ? s.globals.find((g) => g.type === 'display')?.id : undefined) ?? 'display';
        s[group].unshift(n);
        // Playfield effects need bitplanes: switch the display on if it is copper-only.
        const needsPlanes = ['roto', 'scroller', 'stars', 'bob'].includes(type);
        const d = s.globals.find((g) => g.type === 'display');
        if (needsPlanes && d && !hasKeys(d, 'planes') && Number(d.props.planes) === 0) d.props.planes = 4;
      });
      set((st) => ({ sel: { kind: 'node', id }, selKey: null, expanded: { ...st.expanded, [group]: true, ...(parent ? { [parent]: true } : {}) } }));
      return id;
    },
    deleteNode(id) {
      const g = groupOf(scene(get()), id);
      if (!g || g === 'globals') return; // palette and display are part of every scene
      edit((s) => {
        s[g] = s[g].filter((n) => n.id !== id);
        s.components = s.components.filter((c) => c.parent !== id); // components go with their node
      });
      set({ sel: { kind: 'scene' }, selKey: null });
    },
    duplicateNode(id) {
      const s0 = scene(get());
      const g = groupOf(s0, id);
      if (!g || g === 'globals') return;
      const src = findNode(s0, id);
      if (!src) return;
      const nid = newNodeId(s0, src.type);
      edit((s) => {
        const i = s[g].findIndex((n) => n.id === id);
        const copy = structuredClone(s[g][i]);
        copy.id = nid;
        copy.name = `${src.name} copy`;
        s[g].splice(i, 0, copy);
      });
      set({ sel: { kind: 'node', id: nid }, selKey: null });
    },
    moveNode(id, dir) {
      edit((s) => {
        const g = groupOf(s, id);
        if (!g || g === 'globals') return;
        const list = s[g];
        const i = list.findIndex((n) => n.id === id);
        // Components: move within the siblings of the same parent.
        const sib = g === 'components' ? list.filter((n) => n.parent === list[i].parent) : list;
        const si = sib.indexOf(list[i]), sj = si + dir;
        if (si < 0 || sj < 0 || sj >= sib.length) return;
        const a = list.indexOf(sib[si]), b = list.indexOf(sib[sj]);
        [list[a], list[b]] = [list[b], list[a]];
      });
    },

    // ---- behaviours ----
    addBehaviour(path, type) {
      const bid = `b${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        const d = propDef(n, prop);
        const b = createBehaviour(type, bid);
        // Sensible default size: a quarter of the property's range.
        if (d.min !== undefined && d.max !== undefined) b.amplitude = Math.round(((d.max - d.min) / 4) * 100) / 100 || 1;
        n.behaviours = { ...(n.behaviours ?? {}), [prop]: [...(n.behaviours?.[prop] ?? []), b] };
      });
      const [id, prop] = splitPath(path);
      set({ sel: { kind: 'node', id, prop } });
    },
    updateBehaviour(path, bid, patch) {
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        n.behaviours![prop] = n.behaviours![prop].map((b) => (b.id === bid ? { ...b, ...patch } : b));
      }, `beh:${path}:${bid}:${Object.keys(patch).join()}`);
    },
    removeBehaviour(path, bid) {
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        const left = (n.behaviours?.[prop] ?? []).filter((b) => b.id !== bid);
        if (left.length) n.behaviours![prop] = left;
        else delete n.behaviours![prop];
        if (n.behaviours && !Object.keys(n.behaviours).length) delete n.behaviours;
      });
    },

    // ---- history + files ----
    undo() {
      const p = undoStack.pop();
      if (!p) return;
      redoStack.push(get().project);
      restore(p);
    },
    redo() {
      const p = redoStack.pop();
      if (!p) return;
      undoStack.push(get().project);
      restore(p);
    },
    loadProject(p) {
      const proj = migrateProject(structuredClone(p));
      undoStack.length = 0;
      redoStack.length = 0;
      lastEdit = { key: '', at: 0 };
      set({ project: proj, sel: { kind: 'scene' }, selKey: null, canUndo: false, canRedo: false });
      engine.playing = false;
      set({ playing: false });
      engine.length = proj.scenes[0].length;
      engine.frame = 0;
      engine.setProgram(sceneProgram(() => get().project, proj.scenes[0].id));
    },
    newProject() { get().loadProject(createTestProject()); },
    openExample(name) {
      const make = EXAMPLES[name];
      if (make) get().loadProject(make());
    },
    importJson(text) {
      let p: ProjectDoc;
      try { p = JSON.parse(text); } catch { throw new Error('This is not valid JSON.'); }
      if (!p || !Array.isArray(p.scenes) || !p.scenes.length || !Array.isArray(p.scenes[0].globals))
        throw new Error('This JSON is not an ASCO project (it needs "scenes" with "globals").');
      for (const s of p.scenes) for (const n of [...s.globals, ...(s.controllers ?? []), ...(s.objects ?? []), ...(s.components ?? [])])
        if (!NODE_TYPES[n.type]) throw new Error(`Unknown node type "${n.type}" in "${n.name}".`);
      get().loadProject(p);
    },
    exportJson() { return JSON.stringify(get().project, null, 2); },
  };
});

export { propPath };

// Wire the engine to the store.
engine.onFrame = (f) =>
  useEditor.setState((s) => ({ frame: f, tick: !engine.playing || f % 6 === 0 ? s.tick + 1 : s.tick }));
engine.length = scene(useEditor.getState()).length;
engine.setProgram(sceneProgram(() => useEditor.getState().project, scene(useEditor.getState()).id));

/** Re-render on (throttled) frame info; returns the runner for reading stats. */
export function useFrame() {
  useEditor((s) => s.tick);
  return engine.runner;
}

// Autosave the project (per browser), so a reload doesn't lose work.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useEditor.subscribe((st, prev) => {
  if (st.project === prev.project) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(st.project)); } catch { /* storage blocked: no autosave */ }
  }, 500);
});
