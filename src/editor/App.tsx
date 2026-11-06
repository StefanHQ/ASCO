import { useCallback, useEffect, useRef } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type DockviewTheme, type IDockviewPanelProps } from 'dockview';
import { TopBar } from './TopBar';
import { ScenesPanel } from './panels/ScenesPanel';
import { ScreenPanel } from './panels/ScreenPanel';
import { InspectorPanel } from './panels/InspectorPanel';
import { BudgetPanel } from './panels/BudgetPanel';
import { CopperPanel } from './panels/CopperPanel';
import { RegistersPanel } from './panels/RegistersPanel';
import { MemoryPanel } from './panels/MemoryPanel';
import { useEditor } from './store';

const theme: DockviewTheme = { name: 'asco', className: 'dockview-theme-asco', gap: 6 };

const components: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  scenes: ScenesPanel,
  screen: ScreenPanel,
  inspector: InspectorPanel,
  budget: BudgetPanel,
  copper: CopperPanel,
  registers: RegistersPanel,
  memory: MemoryPanel,
};

const LAYOUT_KEY = 'asco.layout.v1';

function defaultLayout(api: DockviewApi) {
  api.clear();
  api.addPanel({ id: 'screen', component: 'screen', title: 'Screen' });
  api.addPanel({ id: 'scenes', component: 'scenes', title: 'Scenes', position: { referencePanel: 'screen', direction: 'left' }, initialWidth: 220 });
  api.addPanel({ id: 'inspector', component: 'inspector', title: 'Inspector', position: { referencePanel: 'screen', direction: 'right' }, initialWidth: 320 });
  api.addPanel({ id: 'budget', component: 'budget', title: 'Budget', position: { referencePanel: 'inspector', direction: 'below' } });
  api.addPanel({ id: 'copper', component: 'copper', title: 'Copper', position: { referencePanel: 'screen', direction: 'below' }, initialHeight: 230 });
  api.addPanel({ id: 'registers', component: 'registers', title: 'Registers', position: { referencePanel: 'copper', direction: 'within' } });
  api.addPanel({ id: 'memory', component: 'memory', title: 'Memory', position: { referencePanel: 'copper', direction: 'within' } });
  api.getPanel('copper')?.api.setActive();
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

  // Keyboard: Space = play/pause, → = next frame.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea')) return;
      if (e.code === 'Space') { e.preventDefault(); useEditor.getState().togglePlay(); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); useEditor.getState().stepFrame(); }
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
    </div>
  );
}
