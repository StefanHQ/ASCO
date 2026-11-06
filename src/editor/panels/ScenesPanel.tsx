import { useMemo } from 'react';
import { SCENES } from '../../scenes';
import { useEditor } from '../store';

const GLYPH: Record<string, string> = { background: '■', bars: '≡', chunky: '▦', ham: '◐', dpf: '⧉', bobs: '●' };

export function ScenesPanel() {
  const { sceneIdx, loadScene } = useEditor();
  const names = useMemo(() => SCENES.map((f) => { const s = f(); return { id: s.id, name: s.name }; }), []);
  return (
    <div className="pnl">
      <ul className="list">
        {names.map((s, i) => (
          <li key={s.id}>
            <button aria-current={i === sceneIdx} onClick={() => loadScene(i)}>
              <span className="glyph">{GLYPH[s.id] ?? '•'}</span>
              {s.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
