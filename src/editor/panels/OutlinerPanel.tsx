import { css12 } from '../../core/color';
import { colorAt, isColorAnimated } from '../../project/program';
import { scene, useEditor, type Selection } from '../store';

const same = (a: Selection, b: Selection) =>
  a.kind === b.kind && (a.kind !== 'color' || (b.kind === 'color' && a.index === b.index));

function Row(props: { depth: number; id?: string; label: string; glyph?: React.ReactNode; sel?: Selection; extra?: React.ReactNode; group?: boolean }) {
  const { depth, id, label, glyph, sel, extra, group } = props;
  const cur = useEditor((s) => s.sel);
  const open = useEditor((s) => (id ? !!s.expanded[id] : false));
  const { select, toggleExpand } = useEditor.getState();
  const active = sel ? same(sel, cur) : false;
  return (
    <li className={`tree-row${active ? ' sel' : ''}${group ? ' group' : ''}`} style={{ paddingLeft: 4 + depth * 14 }}>
      {id ? (
        <button className="caret" onClick={() => toggleExpand(id)} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open}>{open ? '▾' : '▸'}</button>
      ) : <span className="caret" />}
      {sel ? (
        <button className="tree-name" onClick={() => select(sel)} aria-current={active}>
          {glyph}<span>{label}</span>
        </button>
      ) : (
        <span className="tree-name">{glyph}<span>{label}</span></span>
      )}
      {extra}
    </li>
  );
}

export function OutlinerPanel() {
  const project = useEditor((s) => s.project);
  const frame = useEditor((s) => s.frame);
  const ex = useEditor((s) => s.expanded);
  const s = scene({ project });

  return (
    <div className="pnl">
      <ul className="tree">
        <Row depth={0} id="project" label={project.name} glyph={<span className="glyph">▣</span>} sel={{ kind: 'project' }} />
        {ex.project && (
          <>
            <Row depth={1} id="scene" label={s.name} glyph={<span className="glyph">▶</span>} sel={{ kind: 'scene' }} />
            {ex.scene && (
              <>
                <Row depth={2} id="globals" label="Globals" group />
                {ex.globals && (
                  <>
                    <Row depth={3} id="palette" label="Palette" glyph={<span className="glyph">▦</span>} sel={{ kind: 'palette' }} />
                    {ex.palette &&
                      s.globals.palette.colors.map((_, i) => (
                        <Row
                          key={i}
                          depth={4}
                          label={`Color ${String(i).padStart(2, '0')}`}
                          glyph={<i className="chip" style={{ background: css12(colorAt(s, i, frame)) }} />}
                          sel={{ kind: 'color', index: i }}
                          extra={isColorAnimated(s, i) ? <span className="animated" title="Animated">◆</span> : null}
                        />
                      ))}
                  </>
                )}
              </>
            )}
          </>
        )}
      </ul>
    </div>
  );
}
