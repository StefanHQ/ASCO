import { Fragment } from 'react';
import type { Color } from '../../project/color';
import { propPath, type NodeDoc, type SceneDoc } from '../../project/model';
import { activeBehaviours, hasKeys, nodeType, valueOnScreen } from '../../project/nodes';
import { PROP_TYPES, type PropDef } from '../../project/props';
import { openMenu } from '../ContextMenu';
import { addMenu, nodeMenu, propMenu } from '../menus';
import { scene, settingsSel, useEditor, type Selection } from '../store';

function Caret({ id }: { id: string }) {
  const open = useEditor((s) => !!s.expanded[id]);
  return (
    <button className="caret" onClick={() => useEditor.getState().toggleExpand(id)} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open}>
      {open ? '▾' : '▸'}
    </button>
  );
}

function ItemRow(props: { depth: number; id: string; label: string; glyph: string; sel: Selection; onMenu?: (e: React.MouseEvent) => void; extra?: React.ReactNode; dim?: boolean }) {
  const { depth, id, label, glyph, sel, onMenu, extra, dim } = props;
  const cur = useEditor((s) => s.sel);
  const same = sel.kind === cur.kind && (sel.kind !== 'node' || (cur.kind === 'node' && sel.id === cur.id));
  const active = same && !(cur.kind === 'node' && cur.prop);
  return (
    <li className={`tree-row${active ? ' sel' : same ? ' sel-soft' : ''}${dim ? ' dim' : ''}`} style={{ paddingLeft: 4 + depth * 14 }} onContextMenu={onMenu}>
      <Caret id={id} />
      <button className="tree-name" onClick={() => useEditor.getState().select(sel)} aria-current={active}>
        <span className="glyph">{glyph}</span><span className="tname-t">{label}</span>
      </button>
      {extra}
    </li>
  );
}

/** Properties in their own colour, so they never read as child nodes. */
function PropRows({ s, n, depth, frame }: { s: SceneDoc; n: NodeDoc; depth: number; frame: number }) {
  const cur = useEditor((st) => st.sel);
  const settings = useEditor(settingsSel);
  return (
    <>
      {nodeType(n).props.map((d: PropDef) => {
        const active = cur.kind === 'node' && cur.id === n.id && cur.prop === d.key;
        const v = valueOnScreen(s, n, d.key, frame, settings);
        const text = d.type === 'color' ? (v as Color).hex : d.type === 'text' ? '“…”' : PROP_TYPES[d.type].format(v as never);
        return (
          <li key={d.key} className={`tree-row prop${active ? ' sel' : ''}`} style={{ paddingLeft: 4 + depth * 14 }}
            onContextMenu={(e) => { e.preventDefault(); useEditor.getState().select({ kind: 'node', id: n.id, prop: d.key }); openMenu(e.clientX, e.clientY, propMenu(s, n, d)); }}>
            <span className="caret" />
            <button className="tree-name" onClick={() => useEditor.getState().select({ kind: 'node', id: n.id, prop: d.key })} aria-current={active} title={propPath(n.id, d.key)}>
              {d.type === 'color' && <i className="chip" style={{ background: (v as Color).css }} />}
              <span className="pname">{d.label}</span>
              <span className="pval">{text}</span>
            </button>
            {activeBehaviours(n, d.key).length > 0 && <span className="bdot" title="Behaviour">~</span>}
            {hasKeys(n, d.key) && <span className="animated" title="Keyframes">◆</span>}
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
  const settings = useEditor(settingsSel);
  const s = scene({ project });
  const menuFor = (n: NodeDoc) => (e: React.MouseEvent) => { e.preventDefault(); useEditor.getState().select({ kind: 'node', id: n.id }); openMenu(e.clientX, e.clientY, nodeMenu(s, n)); };

  const nodeRows = (list: NodeDoc[], depth: number, objects: boolean) =>
    list.map((n) => {
      const visible = objects ? valueOnScreen<boolean>(s, n, 'visible', frame, settings) : true;
      return (
        <Fragment key={n.id}>
          <ItemRow
            depth={depth} id={n.id} label={n.name} glyph={nodeType(n).glyph} sel={{ kind: 'node', id: n.id }} onMenu={menuFor(n)} dim={!visible}
            extra={objects && (
              <button className="mini eye" title={visible ? 'Hide (writes a key if Visible is animated)' : 'Show'} aria-label={visible ? 'Hide' : 'Show'}
                onClick={() => useEditor.getState().setProp(propPath(n.id, 'visible'), !visible)}>{visible ? '◉' : '○'}</button>
            )}
          />
          {ex[n.id] && <PropRows s={s} n={n} depth={depth + 1} frame={frame} />}
        </Fragment>
      );
    });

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
                {ex.globals && nodeRows(s.globals, 3, false)}
                <li className="tree-row group" style={{ paddingLeft: 4 + 2 * 14 }} onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY, addMenu()); }}>
                  <Caret id="objects" />
                  <span className="tree-name">Objects <span className="count">{s.objects.length}</span></span>
                  <button className="mini add" title="Add an effect" aria-label="Add an effect"
                    onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 2, addMenu()); }}>+</button>
                </li>
                {ex.objects && (s.objects.length
                  ? nodeRows(s.objects, 3, true)
                  : <li className="tree-empty">No objects yet. Use + or the Add menu.</li>)}
              </>
            )}
          </>
        )}
      </ul>
    </div>
  );
}
