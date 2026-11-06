import { Fragment } from 'react';
import type { NodeDoc, SceneDoc } from '../../project/model';
import { isAnimated, nodeType, valueOnScreen } from '../../project/nodes';
import type { Color } from '../../project/color';
import { scene, settingsSel, useEditor, type Selection } from '../store';

const sameSel = (a: Selection, b: Selection) =>
  a.kind === b.kind && (a.kind !== 'node' || (b.kind === 'node' && a.id === b.id));

function Caret({ id }: { id: string }) {
  const open = useEditor((s) => !!s.expanded[id]);
  return (
    <button className="caret" onClick={() => useEditor.getState().toggleExpand(id)} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open}>
      {open ? '▾' : '▸'}
    </button>
  );
}

function ItemRow({ depth, id, label, glyph, sel }: { depth: number; id: string; label: string; glyph: string; sel: Selection }) {
  const cur = useEditor((s) => s.sel);
  const active = sameSel(sel, cur) && !(cur.kind === 'node' && cur.prop);
  const inPath = sameSel(sel, cur);
  return (
    <li className={`tree-row${active ? ' sel' : inPath ? ' sel-soft' : ''}`} style={{ paddingLeft: 4 + depth * 14 }}>
      <Caret id={id} />
      <button className="tree-name" onClick={() => useEditor.getState().select(sel)} aria-current={active}>
        <span className="glyph">{glyph}</span><span>{label}</span>
      </button>
    </li>
  );
}

/** Properties are shown in their own colour, so they never read as child nodes. */
function PropRows({ s, n, depth, frame }: { s: SceneDoc; n: NodeDoc; depth: number; frame: number }) {
  const cur = useEditor((s) => s.sel);
  const fl = useEditor(settingsSel);
  return (
    <>
      {nodeType(n).props.map((p) => {
        const active = cur.kind === 'node' && cur.id === n.id && cur.prop === p.key;
        const c = valueOnScreen<Color>(s, n, p.key, frame, fl);
        return (
          <li key={p.key} className={`tree-row prop${active ? ' sel' : ''}`} style={{ paddingLeft: 4 + depth * 14 }}>
            <span className="caret" />
            <button className="tree-name" onClick={() => useEditor.getState().select({ kind: 'node', id: n.id, prop: p.key })} aria-current={active}>
              <i className="chip" style={{ background: c.css }} />
              <span className="pname">{p.label}</span>
              <span className="pval">{c.hex}</span>
            </button>
            {isAnimated(n, p.key) && <span className="animated" title="Animated">◆</span>}
          </li>
        );
      })}
    </>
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
        <ItemRow depth={0} id="project" label={project.name} glyph="▣" sel={{ kind: 'project' }} />
        {ex.project && (
          <>
            <ItemRow depth={1} id="scene" label={s.name} glyph="▶" sel={{ kind: 'scene' }} />
            {ex.scene && (
              <>
                <li className="tree-row group" style={{ paddingLeft: 4 + 2 * 14 }}>
                  <Caret id="globals" />
                  <span className="tree-name">Globals</span>
                </li>
                {ex.globals &&
                  s.globals.map((n) => (
                    <Fragment key={n.id}>
                      <ItemRow depth={3} id={n.id} label={n.name} glyph={nodeType(n).glyph} sel={{ kind: 'node', id: n.id }} />
                      {ex[n.id] && <PropRows s={s} n={n} depth={4} frame={frame} />}
                    </Fragment>
                  ))}
              </>
            )}
          </>
        )}
      </ul>
    </div>
  );
}
