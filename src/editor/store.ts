/* Editor state + commands. Every UI action goes through a command here, so scripts
 * and the AGENT can later call the same functions (and undo/redo can hook in). */

import { create } from 'zustand';
import { colorPath, createTestProject, type Ease, type ProjectDoc, type PropPath, type SceneDoc } from '../project/model';
import { keyAt, moveKey, removeKey, setEase, upsertKey } from '../project/keys';
import { colorAt, isColorAnimated, sceneProgram } from '../project/program';
import { engine } from './engine';

export type Selection =
  | { kind: 'project' }
  | { kind: 'scene' }
  | { kind: 'palette' }
  | { kind: 'color'; index: number };

export interface KeyRef {
  path: PropPath;
  f: number;
}

interface EditorState {
  project: ProjectDoc;
  sel: Selection;
  selKey: KeyRef | null;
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
  setLength(frames: number): void;
  /** Set a palette colour. If the colour is animated, this writes a key at the playhead. */
  setColor(index: number, value: number): void;
  /** Add a key at the playhead, or remove the one that is there. */
  toggleKey(path: PropPath): void;
  addKey(path: PropPath, f: number): void;
  moveKey(path: PropPath, from: number, to: number): boolean;
  deleteKey(path: PropPath, f: number): void;
  setEase(path: PropPath, f: number, e: Ease): void;
}

export const scene = (s: { project: ProjectDoc }): SceneDoc => s.project.scenes[0];

/** Current value of a property at frame f (only palette colours exist so far). */
function valueOf(s: SceneDoc, path: PropPath, f: number): number {
  const m = /^palette\/(\d+)\/value$/.exec(path);
  if (!m) throw new Error(`Unknown property "${path}"`);
  return colorAt(s, +m[1], f);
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
    sel: { kind: 'color', index: 0 },
    selKey: null,
    expanded: { project: true, scene: true, globals: true, palette: true },
    frame: 0,
    playing: false,
    copSpeed: 1,
    ppf: 4,
    tick: 0,

    select(sel) { set({ sel, selKey: null }); },
    selectKey(k) {
      set({ selKey: k });
      const m = k && /^palette\/(\d+)\/value$/.exec(k.path);
      if (m) set({ sel: { kind: 'color', index: +m[1] } });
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
    setLength(frames) {
      edit((s) => { s.length = Math.max(10, Math.min(15000, Math.round(frames))); });
      if (engine.frame >= engine.length) engine.seek(engine.length - 1);
    },
    setColor(index, value) {
      const f = get().frame;
      edit((s) => {
        const path = colorPath(index);
        if (isColorAnimated(s, index)) s.tracks[path] = upsertKey(s.tracks[path], f, value & 0xfff);
        else s.globals.palette.colors[index] = value & 0xfff;
      });
    },
    toggleKey(path) {
      const f = get().frame, s0 = scene(get());
      if (keyAt(s0.tracks[path], f)) {
        get().deleteKey(path, f);
        return;
      }
      get().addKey(path, f);
    },
    addKey(path, f) {
      const v = valueOf(scene(get()), path, f);
      edit((s) => { s.tracks[path] = upsertKey(s.tracks[path], f, v); });
      get().selectKey({ path, f });
    },
    moveKey(path, from, to) {
      const next = moveKey(scene(get()).tracks[path], from, to);
      if (!next) return false;
      edit((s) => { s.tracks[path] = next; });
      const k = get().selKey;
      if (k && k.path === path && k.f === from) set({ selKey: { path, f: to } });
      return true;
    },
    deleteKey(path, f) {
      edit((s) => {
        const next = removeKey(s.tracks[path], f);
        if (next.length) s.tracks[path] = next;
        else {
          // Last key gone: keep its value as the static colour.
          const m = /^palette\/(\d+)\/value$/.exec(path);
          const last = s.tracks[path]?.find((k) => k.f === f);
          if (m && last) s.globals.palette.colors[+m[1]] = last.v;
          delete s.tracks[path];
        }
      });
      const k = get().selKey;
      if (k && k.path === path && k.f === f) set({ selKey: null });
    },
    setEase(path, f, e) { edit((s) => { s.tracks[path] = setEase(s.tracks[path], f, e); }); },
  };
});

// Wire the engine to the store.
engine.onFrame = (f) =>
  useEditor.setState((s) => ({ frame: f, tick: !engine.playing || f % 6 === 0 ? s.tick + 1 : s.tick }));
engine.length = scene(useEditor.getState()).length;
engine.setProgram(sceneProgram(() => scene(useEditor.getState())));

/** Re-render on (throttled) frame info; returns the runner for reading stats. */
export function useFrame() {
  useEditor((s) => s.tick);
  return engine.runner;
}
