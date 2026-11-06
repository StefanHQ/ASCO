/* Editor state + commands. Every UI action goes through a command here, so scripts
 * and the AGENT can later call the same functions (and undo/redo can hook in). */

import { create } from 'zustand';
import type { ParamValue } from '../api/scene';
import { engine } from './engine';

interface EditorState {
  sceneIdx: number;
  playing: boolean;
  copSpeed: number;
  /** Bumped when the engine has new frame info for panels. */
  tick: number;
  loadScene(i: number): void;
  togglePlay(): void;
  stepFrame(): void;
  setCopSpeed(v: number): void;
  setParam(key: string, value: ParamValue): void;
}

export const useEditor = create<EditorState>((set, get) => ({
  sceneIdx: 0,
  playing: true,
  copSpeed: 1,
  tick: 0,
  loadScene(i) {
    engine.load(i);
    set({ sceneIdx: i });
  },
  togglePlay() {
    engine.playing = !get().playing;
    set({ playing: engine.playing });
  },
  stepFrame() {
    engine.playing = false;
    set({ playing: false });
    engine.step();
  },
  setCopSpeed(v) {
    engine.setCopSpeed(v);
    set({ copSpeed: v });
  },
  setParam(key, value) {
    engine.setParam(key, value);
    set((s) => ({ tick: s.tick + 1 }));
  },
}));

engine.onInfo = () => useEditor.setState((s) => ({ tick: s.tick + 1 }));

/** Re-render on frame info; returns the runner for reading stats. */
export function useFrame() {
  useEditor((s) => s.tick);
  return engine.runner;
}
