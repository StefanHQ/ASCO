import { useCallback, useEffect, useRef } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type DockviewTheme, type IDockviewPanelProps } from 'dockview';
import { TopBar } from './TopBar';
import { OutlinerPanel } from './panels/OutlinerPanel';
import { ScreenPanel } from './panels/ScreenPanel';
import { InspectorPanel } from './panels/InspectorPanel';
import { TimelinePanel } from './panels/TimelinePanel';
import { BudgetPanel } from './panels/BudgetPanel';
import { CopperPanel } from './panels/CopperPanel';
import { RegistersPanel } from './panels/RegistersPanel';
import { MemoryPanel } from './panels/MemoryPanel';
import { scene, useEditor } from './store';
import { ContextMenuHost, useMenu } from './ContextMenu';
import { ProjectModal, useUi } from './menus';
import { isGlobal } from '../project/model';

const theme: DockviewTheme = { name: 'asco', className: 'dockview-theme-asco', gap: 6 };

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  outliner: OutlinerPanel,
  screen: ScreenPanel,
  inspector: InspectorPanel,
  timeline: TimelinePanel,
  budget: BudgetPanel,
  copper: CopperPanel,
  registers: RegistersPanel,
  memory: MemoryPanel,
};

const LAYOUT_KEY = 'asco.layout.v3';

function defaultLayout(api: DockviewApi) {
  api.clear();
  api.addPanel({ id: 'screen', component: 'screen', title: 'Screen' });
  api.addPanel({ id: 'outliner', component: 'outliner', title: 'Outliner', position: { referencePanel: 'screen', direction: 'left' }, initialWidth: 230 });
  api.addPanel({ id: 'inspector', component: 'inspector', title: 'Inspector', position: { referencePanel: 'screen', direction: 'right' }, initialWidth: 320 });
  api.addPanel({ id: 'budget', component: 'budget', title: 'Budget', position: { referencePanel: 'inspector', direction: 'below' } });
  api.addPanel({ id: 'copper', component: 'copper', title: 'Copper', position: { referencePanel: 'budget', direction: 'within' } });
  api.addPanel({ id: 'registers', component: 'registers', title: 'Registers', position: { referencePanel: 'budget', direction: 'within' } });
  api.addPanel({ id: 'memory', component: 'memory', title: 'Memory', position: { referencePanel: 'budget', direction: 'within' } });
  api.addPanel({ id: 'timeline', component: 'timeline', title: 'Timeline', position: { referencePanel: 'screen', direction: 'below' }, initialHeight: 240 });
  api.getPanel('budget')?.api.setActive();
  api.getPanel('screen')?.api.setActive();
}

export function App() {
  const apiRef = useRef<DockviewApi | null>(null);

  const onReady = useCallback((e: DockviewReadyEvent) => {
    apiRef.current = e.api;
    let restored = false;
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved) { e.api.fromJSON(JSON.parse(saved)); restored = true; }
    } catch { restored = false; }
    if (!restored) defaultLayout(e.api);
    e.api.onDidLayoutChange(() => {
      try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(e.api.toJSON())); } catch { /* storage blocked: layout just isn't remembered */ }
    });
  }, []);

  const resetLayout = useCallback(() => { if (apiRef.current) defaultLayout(apiRef.current); }, []);

  // Keyboard: Space play/pause · ←/→ one frame (Shift = 10) · Home/End · Delete removes the selected key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea') || useMenu.getState().menu || useUi.getState().modal) return;
      const st = useEditor.getState();
      const n = e.shiftKey ? 10 : 1;
      const mod = e.metaKey || e.ctrlKey;
      const selObj = st.sel.kind === 'node' && !isGlobal(scene(st), st.sel.id) ? st.sel.id : null;
      if (mod && e.code === 'KeyZ') { if (e.shiftKey) st.redo(); else st.undo(); e.preventDefault(); return; }
      if (mod && e.code === 'KeyY') { st.redo(); e.preventDefault(); return; }
      if (mod && e.code === 'KeyD' && selObj) { st.duplicateNode(selObj); e.preventDefault(); return; }
      if ((e.code === 'Delete' || e.code === 'Backspace') && !st.selKey && selObj && !(st.sel.kind === 'node' && st.sel.prop)) { st.deleteNode(selObj); e.preventDefault(); return; }
      if (e.code === 'Space') st.togglePlay();
      else if (e.code === 'ArrowRight') st.stepFrames(n);
      else if (e.code === 'ArrowLeft') st.stepFrames(-n);
      else if (e.code === 'Home') st.seek(0);
      else if (e.code === 'End') st.seek(scene(st).length - 1);
      else if ((e.code === 'Delete' || e.code === 'Backspace') && st.selKey) st.deleteKey(st.selKey.path, st.selKey.f);
      else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyC' && st.selKey) st.copyKey(st.selKey.path, st.selKey.f);
      else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyX' && st.selKey) st.cutKey(st.selKey.path, st.selKey.f);
      else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyV' && st.sel.kind === 'node' && st.sel.prop)
        st.pasteKey(`${st.sel.id}.${st.sel.prop}`, st.frame); // paste at the playhead on the focused property
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <TopBar onResetLayout={resetLayout} />
      <div className="dock">
        <DockviewReact components={components} onReady={onReady} theme={theme} />
      </div>
      <ContextMenuHost />
      <ProjectModal />
    </div>
  );
}
