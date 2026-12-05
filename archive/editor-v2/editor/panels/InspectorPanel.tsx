import { useEffect, useState } from 'react';
import { hex, R_ } from '../../core/regs';
import { Color } from '../../project/color';
import { componentsOf, findNode, groupOf, FPS, fpsLabel, isGlobal, propPath, settingsOf, TICK_OPTIONS, type Ease, type NodeDoc, type SceneDoc } from '../../project/model';
import { keyAt } from '../../project/keys';
import { activeBehaviours, baseValue, effectiveTicks, hasKeys, isAnimated, nodeType, valueOnScreen } from '../../project/nodes';
import type { PropDef } from '../../project/props';
import type { BehaviourDoc, BehaviourMode, Wave } from '../../project/behaviours';
import { scene, settingsSel, useEditor, useFrame } from '../store';
import { openMenu } from '../ContextMenu';
import { propMenu } from '../menus';

const EASES: [Ease, string][] = [['linear', 'Linear'], ['in', 'In'], ['out', 'Out'], ['inout', 'In-out'], ['hold', 'Hold']];

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="sec">
      <h3>{title}{note && <em>{note}</em>}</h3>
      {children}
    </div>
  );
}

function NameField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="prow">
      <span />
      <label className="plab" htmlFor={id}>Name</label>
      <input id={id} className="field ui" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Number input that lets you type freely and commits valid numbers. */
function NumberField({ id, value, step, min, max, onChange, width }: { id?: string; value: number; step?: number; min?: number; max?: number; onChange: (v: number) => void; width?: number }) {
  const [text, setText] = useState(String(round(value)));
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setText(String(round(value))); }, [value, focus]);
  return (
    <input
      id={id}
      className="field num"
      style={width ? { width } : undefined}
      type="number"
      value={text}
      step={step}
      min={min}
      max={max}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      onChange={(e) => { setText(e.target.value); const v = parseFloat(e.target.value); if (!isNaN(v)) onChange(v); }}
    />
  );
}
const round = (v: number) => Math.round(v * 1000) / 1000;

function ProjectInspector() {
  const name = useEditor((s) => s.project.name);
  const fl = useEditor((s) => settingsOf(s.project).flickerBelow50fps);
  return (
    <Section title="Project" note="PAL · 50 Hz">
      <NameField id="in-pname" value={name} onChange={(v) => useEditor.getState().setProjectName(v)} />
      <div className="prow">
        <span />
        <span className="plab" title="Flicker (optical blending) only works at 50 fps">Flicker &lt; 50 fps</span>
        <div className="seg" role="group" aria-label="Flicker below 50 fps">
          <button aria-pressed={fl === 'warn'} onClick={() => useEditor.getState().setFlickerBelow50('warn')}>Keep + warn</button>
          <button aria-pressed={fl === 'off'} onClick={() => useEditor.getState().setFlickerBelow50('off')}>Turn off</button>
        </div>
      </div>
      <p className="hint" style={{ marginLeft: 108 }}>Flicker needs 50 fps. In scenes running slower, keep it and get a warning, or play flicker keys as normal fades.</p>
    </Section>
  );
}

function SceneInspector({ s }: { s: SceneDoc }) {
  const { setSceneName, setLength } = useEditor.getState();
  return (
    <Section title="Scene" note={s.name}>
      <NameField id="in-sname" value={s.name} onChange={setSceneName} />
      <div className="prow">
        <span />
        <label className="plab" htmlFor="in-slen">Length</label>
        <NumberField id="in-slen" value={s.length} min={10} step={1} onChange={(v) => setLength(v)} />
      </div>
      <p className="hint" style={{ marginLeft: 108 }}>{s.length} frames = {(s.length / FPS).toFixed(2)} s at 50 Hz</p>
      <p className="hint" style={{ marginTop: 8 }}>{s.controllers.length} controller{s.controllers.length === 1 ? '' : 's'} · {s.objects.length} object{s.objects.length === 1 ? '' : 's'} · {s.components.length} component{s.components.length === 1 ? '' : 's'}. Add more with the <b>Add</b> menu or the + in the Outliner.</p>
    </Section>
  );
}

/** Editor for one colour property: hex field, R/G/B sliders, HSV readout. */
function ColorEditor({ path, c }: { path: string; c: Color }) {
  const setProp = useEditor((s) => s.setProp);
  const [text, setText] = useState(c.hex);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(c.hex); setBad(false); }, [c.hex]);
  const commit = (t: string) => {
    try { setProp(path, Color.hex(t).hex); setBad(false); } catch { setBad(true); }
  };
  const hsv = c.hsv;
  return (
    <div className="peditor">
      <div className="prow">
        <span />
        <label className="plab" htmlFor="in-hex">Hex</label>
        <input id="in-hex" className={`field${bad ? ' bad' : ''}`} value={text} spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }} />
      </div>
      {bad && <p className="hint bad-text">Use $RGB, #RGB or #RRGGBB.</p>}
      {(['r', 'g', 'b'] as const).map((ch) => (
        <div className="rgb" key={ch}>
          <label htmlFor={`in-c-${ch}`}>{ch.toUpperCase()}</label>
          <input id={`in-c-${ch}`} type="range" min={0} max={15} value={c[ch]} onChange={(e) => setProp(path, c.with({ [ch]: +e.target.value }).hex)} />
          <span className="mono">{c[ch].toString(16).toUpperCase()}</span>
        </div>
      ))}
      <p className="hint mono" style={{ marginTop: 8 }}>
        hsv {Math.round(hsv.h)}° {Math.round(hsv.s * 100)}% {Math.round(hsv.v * 100)}% · vs black {c.contrast('$000').toFixed(1)}:1
      </p>
    </div>
  );
}

const WAVES: [Wave, string][] = [['sine', 'Sine'], ['triangle', 'Triangle'], ['square', 'Square'], ['saw', 'Saw']];
const MODES: [BehaviourMode, string][] = [['add', 'Add'], ['multiply', 'Multiply'], ['replace', 'Replace']];

/** One behaviour card (Cavalry style). */
function BehaviourCard({ path, b }: { path: string; b: BehaviourDoc }) {
  const { updateBehaviour, removeBehaviour } = useEditor.getState();
  const up = (patch: Partial<BehaviourDoc>) => updateBehaviour(path, b.id, patch);
  const field = (label: string, key: keyof BehaviourDoc, step: number, unit = '') => (
    <label className="bfield">
      <span>{label}</span>
      <NumberField value={(b[key] as number) ?? 0} step={step} onChange={(v) => up({ [key]: v })} />
      {unit && <em>{unit}</em>}
    </label>
  );
  return (
    <div className={`bcard${b.enabled === false ? ' off' : ''}`}>
      <div className="bhead">
        <input type="checkbox" checked={b.enabled !== false} onChange={(e) => up({ enabled: e.target.checked })} aria-label="Enabled" />
        <b>{b.type === 'noise' ? '≈ Noise' : '∿ Oscillator'}</b>
        <select className="sel" value={b.mode} onChange={(e) => up({ mode: e.target.value as BehaviourMode })} aria-label="Mode">
          {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="mini" onClick={() => removeBehaviour(path, b.id)} title="Remove behaviour" aria-label="Remove behaviour">✕</button>
      </div>
      <div className="bgrid">
        {b.type === 'oscillator' && (
          <label className="bfield">
            <span>Wave</span>
            <select className="sel" value={b.wave ?? 'sine'} onChange={(e) => up({ wave: e.target.value as Wave })}>
              {WAVES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        )}
        {field('Amplitude', 'amplitude', 0.1)}
        {field('Frequency', 'frequency', 0.05, 'Hz')}
        {b.type === 'oscillator' ? field('Phase', 'phase', 0.05, 'cycle') : field('Seed', 'seed', 1)}
        {field('Offset', 'offset', 0.1)}
      </div>
    </div>
  );
}

/** Value control for one property, by type. Edits the keyed / static value (behaviours come on top). */
function PropControl({ n, d, path, frame, shown }: { n: NodeDoc; d: PropDef; path: string; frame: number; shown: unknown }) {
  const setProp = useEditor((s) => s.setProp);
  const select = useEditor((s) => s.select);
  const base = baseValue(n, d.key, frame);
  const id = `in-${n.id}-${d.key}`;
  switch (d.type) {
    case 'color': {
      const c = shown as Color;
      return (
        <button className="swatch btnlike" onClick={() => select({ kind: 'node', id: n.id, prop: d.key })} aria-label={`Edit ${d.label}`}>
          <i style={{ background: c.css }} />{c.hex}
        </button>
      );
    }
    case 'number': {
      const v = base as number;
      const out = shown as number;
      const ranged = d.min !== undefined && d.max !== undefined;
      return (
        <div className="numctl">
          {ranged && <input type="range" min={d.min} max={d.max} step={d.step ?? (d.int ? 1 : 0.01)} value={v} onChange={(e) => setProp(path, d.int ? Math.round(+e.target.value) : +e.target.value)} aria-label={d.label} />}
          <NumberField id={id} value={v} step={d.step ?? (d.int ? 1 : 0.01)} min={d.min} max={d.max} width={64} onChange={(x) => setProp(path, d.int ? Math.round(x) : x)} />
          {activeBehaviours(n, d.key).length > 0 && <span className="arrow" title="Value after behaviours">→ {round(out)}</span>}
          {d.unit && <em className="unit">{d.unit}</em>}
        </div>
      );
    }
    case 'bool':
      return <input id={id} type="checkbox" checked={base as boolean} onChange={(e) => setProp(path, e.target.checked)} />;
    case 'enum':
      return (
        <select id={id} className="sel" value={base as string} onChange={(e) => setProp(path, e.target.value)}>
          {(d.options ?? []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      );
    default:
      if (d.key === 'code')
        return <textarea id={id} className="field code" value={base as string} spellCheck={false} rows={Math.min(14, Math.max(4, String(base).split('\n').length + 1))}
          onChange={(e) => setProp(path, e.target.value)} onKeyDown={(e) => { if (e.key === 'Tab') { e.preventDefault(); const t = e.currentTarget, a = t.selectionStart; setProp(path, t.value.slice(0, a) + '  ' + t.value.slice(t.selectionEnd)); requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2)); } }} />;
      return <input id={id} className="field ui" value={base as string} onChange={(e) => setProp(path, e.target.value)} />;
  }
}

function PropRow({ s, n, d, frame, open }: { s: SceneDoc; n: NodeDoc; d: PropDef; frame: number; open: boolean }) {
  const { select, toggleKey, addBehaviour } = useEditor.getState();
  const settings = useEditor(settingsSel);
  const path = propPath(n.id, d.key);
  const animated = isAnimated(n, d.key);
  const keyed = hasKeys(n, d.key);
  const behaviours = n.behaviours?.[d.key] ?? [];
  const tk = effectiveTicks(s, n, d.key);
  const onKey = !!keyAt(n.tracks[d.key], frame);
  const shown = valueOnScreen(s, n, d.key, frame, settings);
  return (
    <>
      <div className={`prop-row${open ? ' open' : ''}`} onContextMenu={(e) => { e.preventDefault(); select({ kind: 'node', id: n.id, prop: d.key }); openMenu(e.clientX, e.clientY, propMenu(s, n, d)); }}>
        {d.animatable ? (
          <button
            className={`kbtn${keyed ? ' track' : ''}${onKey ? ' on' : ''}`}
            onClick={() => toggleKey(path)}
            title={onKey ? 'Remove the key at the playhead' : 'Add a key at the playhead'}
            aria-label={`Toggle key for ${d.label}`}
          />
        ) : <span />}
        <button className="pname-btn" onClick={() => select({ kind: 'node', id: n.id, prop: open ? undefined : d.key })} aria-expanded={open} title={d.help ?? d.label}>
          <span className="pname">{d.label}</span>
          {behaviours.length > 0 && <span className="bdot" title={`${behaviours.length} behaviour(s)`}>~</span>}
          {tk.from === 'track' && <span className="rate own" title="This track has its own ticks (update rate)">{fpsLabel(tk.ticks)}</span>}
        </button>
        <div className="pctl"><PropControl n={n} d={d} path={path} frame={frame} shown={shown} /></div>
      </div>
      {open && (
        <div className="popen">
          {d.type === 'color' && <ColorEditor path={path} c={shown as Color} />}
          {d.help && <p className="hint">{d.help}</p>}
          {d.type === 'number' && d.animatable && (
            <div className="behaviours">
              {behaviours.map((b) => <BehaviourCard key={b.id} path={path} b={b} />)}
              <div className="actions">
                <button className="btn" onClick={() => addBehaviour(path, 'oscillator')}>+ Oscillator</button>
                <button className="btn" onClick={() => addBehaviour(path, 'noise')}>+ Noise</button>
              </div>
            </div>
          )}
          <p className="hint">
            {d.hw ? `${d.hw} · ${hex(0xdff180 + (+d.key.slice(3)) * 2, 6)} · ` : ''}
            {animated
              ? `Animated at ${fpsLabel(tk.ticks)} fps (${tk.from === 'track' ? 'set on this track' : `inherited from ${tk.from}`}). ${keyed ? 'Edits write a key at the playhead.' : ''} Right-click for keys, behaviours and ticks.`
              : d.animatable ? `Static: set once at start-up, free per frame. Click ◆ to key it, or add a behaviour.${tk.from === 'track' ? ` Track ticks: ${fpsLabel(tk.ticks)} fps.` : ''}` : 'Not animatable.'}
          </p>
        </div>
      )}
    </>
  );
}

function NodeInspector({ n, prop, frame }: { n: NodeDoc; prop?: string; frame: number }) {
  const selKey = useEditor((s) => s.selKey);
  const { setNodeName, setEase, deleteKey, moveKey, duplicateNode, deleteNode, moveNode } = useEditor.getState();
  const T = nodeType(n);
  const s = useEditor((st) => scene(st));
  const global = isGlobal(s, n.id);
  let keyInfo: { path: string; f: number; e: Ease; label: string } | null = null;
  if (selKey) {
    const [id, p] = selKey.path.split('.');
    const k = id === n.id ? keyAt(n.tracks[p], selKey.f) : undefined;
    if (k) keyInfo = { path: selKey.path, f: k.f, e: k.e, label: p };
  }
  const g = groupOf(s, n.id) ?? 'objects';
  const list = g === 'components' ? componentsOf(s, n.parent ?? '') : s[g];
  const idx = list.findIndex((o) => o.id === n.id);
  const parent = n.parent ? findNode(s, n.parent) : undefined;
  const note = global ? 'Globals · registers'
    : g === 'controllers' ? `Controller · ${idx + 1} of ${list.length} (top blends last)`
    : g === 'components' ? `Component of ${parent?.name ?? n.parent} · ${idx + 1} of ${list.length}`
    : `Object · layer ${idx + 1} of ${list.length}`;
  return (
    <>
      <Section title={T.label} note={note}>
        <p className="hint" style={{ marginBottom: 8 }}>{T.desc}</p>
        <NameField id="in-nname" value={n.name} onChange={(v) => setNodeName(n.id, v)} />
        <div className="prow">
          <span />
          <label className="plab" htmlFor="in-nticks" title="How often this node updates, in vertical blanks. Tracks can override it.">Ticks</label>
          <select id="in-nticks" className="sel" value={n.ticks ?? 0} onChange={(e) => useEditor.getState().setNodeTicks(n.id, +e.target.value || null)}>
            <option value={0}>Inherit ({fpsLabel(Math.max(1, s.updateEvery || 1))} fps)</option>
            {TICK_OPTIONS.map(([t, l]) => <option key={t} value={t}>{l} ({fpsLabel(t)} fps)</option>)}
          </select>
        </div>
        {!global && (
          <div className="actions" style={{ marginLeft: 24 }}>
            <button className="btn" onClick={() => moveNode(n.id, -1)} disabled={idx <= 0} title={g === 'controllers' ? 'Up the stack' : 'Towards the front / later'}>▲</button>
            <button className="btn" onClick={() => moveNode(n.id, 1)} disabled={idx >= list.length - 1} title={g === 'controllers' ? 'Down the stack' : 'Towards the back / earlier'}>▼</button>
            <button className="btn" onClick={() => duplicateNode(n.id)}>Duplicate</button>
            <button className="btn danger" onClick={() => deleteNode(n.id)}>Delete</button>
          </div>
        )}
      </Section>
      <Section title="Properties" note={`at frame ${frame}`}>
        <div className="props">
          {T.props.map((d) => <PropRow key={d.key} s={s} n={n} d={d} frame={frame} open={prop === d.key} />)}
        </div>
      </Section>
      {keyInfo && (
        <Section title="Selected key" note={`${keyInfo.label} · frame ${keyInfo.f}`}>
          <div className="prow">
            <span />
            <label className="plab" htmlFor="in-kf">Frame</label>
            <NumberField id="in-kf" value={keyInfo.f} min={0} max={s.length - 1} step={1}
              onChange={(f) => moveKey(keyInfo!.path, keyInfo!.f, Math.max(0, Math.min(s.length - 1, Math.round(f))))} />
          </div>
          <div className="prow">
            <span />
            <span className="plab">To next key</span>
            <div className="seg" role="group" aria-label="Ease to next key">
              {EASES.map(([e, l]) => (
                <button key={e} aria-pressed={keyInfo!.e === e} onClick={() => setEase(keyInfo!.path, keyInfo!.f, e)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="actions">
            <button className="btn danger" onClick={() => deleteKey(keyInfo!.path, keyInfo!.f)}>Delete key</button>
          </div>
        </Section>
      )}
    </>
  );
}

function DisplayInfo() {
  const r = useFrame();
  const c0 = r.regs[R_.BPLCON0], np = (c0 >> 12) & 7;
  return (
    <Section title="Hardware now" note={np ? `${np} bitplanes` : 'No bitplanes'}>
      <dl className="kv">
        <dt>BPLCON0</dt><dd>{hex(c0)}</dd>
        <dt>DMACON</dt><dd>{hex(r.m.dmacon)}</dd>
        <dt>Shows</dt><dd>{np ? `${1 << np} colours + copper` : 'copper colours only'}</dd>
      </dl>
    </Section>
  );
}

export function InspectorPanel() {
  const sel = useEditor((s) => s.sel);
  const project = useEditor((s) => s.project);
  const frame = useEditor((s) => s.frame);
  const s = scene({ project });
  const n = sel.kind === 'node' ? findNode(s, sel.id) : undefined;
  return (
    <div className="pnl">
      {sel.kind === 'project' && <ProjectInspector />}
      {sel.kind === 'scene' && <SceneInspector s={s} />}
      {n && <NodeInspector n={n} prop={sel.kind === 'node' ? sel.prop : undefined} frame={frame} />}
      <DisplayInfo />
    </div>
  );
}
