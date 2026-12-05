import { Fragment } from 'react';
import type { Color } from '../../project/color';
import { componentsOf, propPath, type Group, type NodeDoc, type SceneDoc } from '../../project/model';
import { componentTypesFor } from '../../project/registry';
import { activeBehaviours, hasKeys, nodeType, valueOnScreen } from '../../project/nodes';
import { PROP_TYPES, type PropDef } from '../../project/props';
import { openMenu } from '../ContextMenu';
import { addMenuFor, nodeMenu, propMenu } from '../menus';
import { scene, settingsSel, useEditor, type Selection } from '../store';

function Caret({ id }: { id: string }) {
  const open = useEditor((s) => !!s.expanded[id]);
  return (
    <button className="caret" onClick={() => useEditor.getState().toggleExpand(id)} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open}>
      {open ? '▾' : '▸'}
    </button>
  );
}

function ItemRow(props: { depth: number; id: string; label: string; glyph: string; sel: Selection; onMenu?: (e: React.MouseEvent) => void; extra?: React.ReactNode; dim?: boolean; component?: boolean }) {
  const { depth, id, label, glyph, sel, onMenu, extra, dim, component } = props;
  const cur = useEditor((s) => s.sel);
  const same = sel.kind === cur.kind && (sel.kind !== 'node' || (cur.kind === 'node' && sel.id === cur.id));
  const active = same && !(cur.kind === 'node' && cur.prop);
  return (
    <li className={`tree-row${active ? ' sel' : same ? ' sel-soft' : ''}${dim ? ' dim' : ''}${component ? ' comp' : ''}`} style={{ paddingLeft: 4 + depth * 14 }} onContextMenu={onMenu}>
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

const GROUP_INFO: Record<Exclude<Group, 'components'>, { label: string; title: string }> = {
  globals: { label: 'Globals', title: 'Registers: palette and display, part of every scene' },
  controllers: { label: 'Controllers', title: 'Drive registers per line (gradients, bars, sine). Top of the stack blends last. The sum = the copper list.' },
  objects: { label: 'Objects', title: 'Sprites and bobs. Top = front.' },
};

export function OutlinerPanel() {
  const project = useEditor((s) => s.project);
  const frame = useEditor((s) => s.frame);
  const ex = useEditor((s) => s.expanded);
  const settings = useEditor(settingsSel);
  const s = scene({ project });
  const menuFor = (n: NodeDoc) => (e: React.MouseEvent) => { e.preventDefault(); useEditor.getState().select({ kind: 'node', id: n.id }); openMenu(e.clientX, e.clientY, nodeMenu(s, n)); };
  const addBtn = (group: Group, parent?: string, title = 'Add') => (
    <button className="mini add" title={title} aria-label={title}
      onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 2, addMenuFor(group, parent)); }}>+</button>
  );

  const nodeRows = (list: NodeDoc[], depth: number, group: Group): React.ReactNode =>
    list.map((n) => {
      const hasVisible = nodeType(n).props.some((d) => d.key === 'visible');
      const visible = hasVisible ? valueOnScreen<boolean>(s, n, 'visible', frame, settings) : true;
      const comps = componentsOf(s, n.id);
      const canHaveComps = componentTypesFor(n.type).length > 0;
      return (
        <Fragment key={n.id}>
          <ItemRow
            depth={depth} id={n.id} label={n.name} glyph={nodeType(n).glyph} sel={{ kind: 'node', id: n.id }} onMenu={menuFor(n)} dim={!visible} component={group === 'components'}
            extra={<>
              {canHaveComps && addBtn('components', n.id, 'Add component')}
              {hasVisible && (
                <button className="mini eye" title={visible ? 'Hide (writes a key if Visible is animated)' : 'Show'} aria-label={visible ? 'Hide' : 'Show'}
                  onClick={() => useEditor.getState().setProp(propPath(n.id, 'visible'), !visible)}>{visible ? '◉' : '○'}</button>
              )}
            </>}
          />
          {ex[n.id] && (
            <>
              {comps.length > 0 && nodeRows(comps, depth + 1, 'components')}
              <PropRows s={s} n={n} depth={depth + 1} frame={frame} />
            </>
          )}
        </Fragment>
      );
    });

  const groupRow = (g: Exclude<Group, 'components'>) => (
    <Fragment key={g}>
      <li className="tree-row group" style={{ paddingLeft: 4 + 2 * 14 }} title={GROUP_INFO[g].title}
        onContextMenu={g === 'globals' ? undefined : (e) => { e.preventDefault(); openMenu(e.clientX, e.clientY, addMenuFor(g)); }}>
        <Caret id={g} />
        <span className="tree-name">{GROUP_INFO[g].label} {g !== 'globals' && <span className="count">{s[g].length}</span>}</span>
        {g !== 'globals' && addBtn(g, undefined, `Add ${g === 'controllers' ? 'controller' : 'object'}`)}
      </li>
      {ex[g] && (s[g].length
        ? nodeRows(s[g], 3, g)
        : <li className="tree-empty">{g === 'controllers' ? 'No controllers. + adds a gradient, bars or a sine deformer.' : 'No objects. + adds a sprite or bobs.'}</li>)}
    </Fragment>
  );

  return (
    <div className="pnl">
      <ul className="tree">
        <ItemRow depth={0} id="project" label={project.name} glyph="▣" sel={{ kind: 'project' }} />
        {ex.project && (
          <>
            <ItemRow depth={1} id="scene" label={s.name} glyph="▶" sel={{ kind: 'scene' }} />
            {ex.scene && (['globals', 'controllers', 'objects'] as const).map(groupRow)}
          </>
        )}
      </ul>
    </div>
  );
}
