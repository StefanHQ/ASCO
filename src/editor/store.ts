/* Editor state + commands. Every UI action goes through a command here, so scripts
 * and the AGENT can later call the same functions (and undo/redo can hook in). */

import { create } from 'zustand';
import { DEFAULT_SETTINGS, findNode, propPath, splitPath, type Ease, type Interp, type Key, type ProjectDoc, type ProjectSettings, type PropPath, type SceneDoc } from '../project/model';
import type { Json } from '../project/props';
import { PROP_TYPES } from '../project/props';
import { keyAt, moveKey, removeKey, setEase, setInterp, upsertKey } from '../project/keys';
import { createTestProject, isAnimated, propDef, propValue } from '../project/nodes';
import { sceneProgram } from '../project/program';
import { engine } from './engine';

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

export const useEditor = create<EditorState>((set, get) => {
  /** Apply an edit to a copy of the project, then rebuild the simulation. */
  const edit = (fn: (s: SceneDoc, p: ProjectDoc) => void) => {
    const p = structuredClone(get().project);
    fn(p.scenes[0], p);
    set({ project: p });
    engine.length = p.scenes[0].length;
    engine.rebuild();
  };

  return {
    project: createTestProject(),
    sel: { kind: 'node', id: 'palette', prop: 'col00' },
    selKey: null,
    clipboard: null,
    expanded: { project: true, scene: true, globals: true, palette: true },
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

    setProjectName(name) { edit((_, p) => { p.name = name; }); },
    setSceneName(name) { edit((s) => { s.name = name; }); },
    setNodeName(id, name) { edit((s) => { const n = findNode(s, id); if (n) n.name = name; }); },
    setLength(frames) {
      edit((s) => { s.length = Math.max(10, Math.min(15000, Math.round(frames))); });
      if (engine.frame >= engine.length) engine.seek(engine.length - 1);
    },
    setUpdateEvery(n) { edit((s) => { s.updateEvery = Math.max(1, Math.min(4, Math.round(n))); }); },
    setProp(path, value) {
      const f = get().frame;
      edit((s) => {
        const { n, prop } = nodeOf(s, path);
        if (isAnimated(n, prop)) n.tracks[prop] = upsertKey(n.tracks[prop], f, value);
        else n.props[prop] = value;
      });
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
