import { useEffect, useState } from 'react';
import { hex, R_ } from '../../core/regs';
import { Color } from '../../project/color';
import { findNode, FPS, fpsLabel, propPath, settingsOf, TICK_OPTIONS, type Ease, type NodeDoc, type SceneDoc } from '../../project/model';
import { keyAt } from '../../project/keys';
import { effectiveTicks, isAnimated, nodeType, valueOnScreen } from '../../project/nodes';
import type { PropDef } from '../../project/props';
import { scene, settingsSel, useEditor, useFrame } from '../store';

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
        <input id="in-slen" className="field" type="number" min={10} value={s.length} onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v)) setLength(v); }} />
      </div>
      <p className="hint" style={{ marginLeft: 108 }}>{s.length} frames = {(s.length / FPS).toFixed(2)} s at 50 Hz</p>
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

function PropRow({ s, n, d, frame, open }: { s: SceneDoc; n: NodeDoc; d: PropDef; frame: number; open: boolean }) {
  const { select, toggleKey } = useEditor.getState();
  const path = propPath(n.id, d.key);
  const animated = isAnimated(n, d.key);
  const tk = effectiveTicks(s, n, d.key);
  const onKey = !!keyAt(n.tracks[d.key], frame);
  const c = valueOnScreen<Color>(s, n, d.key, frame, useEditor(settingsSel));
  return (
    <>
      <div className={`prop-row${open ? ' open' : ''}`}>
        <button
          className={`kbtn${animated ? ' track' : ''}${onKey ? ' on' : ''}`}
          onClick={() => toggleKey(path)}
          title={onKey ? 'Remove the key at the playhead' : 'Add a key at the playhead'}
          aria-label={`Toggle key for ${d.label}`}
        />
        <button className="prop-main" onClick={() => select({ kind: 'node', id: n.id, prop: open ? undefined : d.key })} aria-expanded={open}>
          <span className="pname">{d.label}</span>
          <span className="swatch"><i style={{ background: c.css }} />{c.hex}</span>
        </button>
      </div>
      {open && (
        <>
          <ColorEditor path={path} c={c} />
          <p className="hint" style={{ margin: '0 0 10px 24px' }}>
            {d.hw} · {hex(0xdff180 + (+d.key.slice(3)) * 2, 6)} ·{' '}
            {animated
              ? `animated at ${fpsLabel(tk.ticks)} fps (${tk.from === 'track' ? 'set on this track' : `inherited from ${tk.from}`}): the CPU writes it on each tick (move.w, 12 cycles). Edits write a key at the playhead. Right-click its track for Ticks.`
              : 'static: set once at start-up, free per frame. Click ◆ to animate.'}
          </p>
        </>
      )}
    </>
  );
}

function NodeInspector({ n, prop, frame }: { n: NodeDoc; prop?: string; frame: number }) {
  const selKey = useEditor((s) => s.selKey);
  const { setNodeName, setEase, deleteKey, moveKey } = useEditor.getState();
  const T = nodeType(n);
  const s = useEditor((st) => scene(st));
  let keyInfo: { path: string; f: number; e: Ease; label: string } | null = null;
  if (selKey) {
    const [id, p] = selKey.path.split('.');
    const k = id === n.id ? keyAt(n.tracks[p], selKey.f) : undefined;
    if (k) keyInfo = { path: selKey.path, f: k.f, e: k.e, label: p };
  }
  return (
    <>
      <Section title={T.label} note="Globals · node">
        <NameField id="in-nname" value={n.name} onChange={(v) => setNodeName(n.id, v)} />
        <div className="prow">
          <span />
          <label className="plab" htmlFor="in-nticks" title="How often this node updates, in vertical blanks. Tracks can override it.">Ticks</label>
          <select id="in-nticks" className="sel" value={n.ticks ?? 0} onChange={(e) => useEditor.getState().setNodeTicks(n.id, +e.target.value || null)}>
            <option value={0}>Inherit ({fpsLabel(Math.max(1, s.updateEvery || 1))} fps)</option>
            {TICK_OPTIONS.map(([t, l]) => <option key={t} value={t}>{l} ({fpsLabel(t)} fps)</option>)}
          </select>
        </div>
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
            <input id="in-kf" className="field" type="number" min={0} max={s.length - 1} value={keyInfo.f}
              onChange={(e) => { const f = parseInt(e.target.value); if (!isNaN(f)) moveKey(keyInfo!.path, keyInfo!.f, Math.max(0, Math.min(s.length - 1, f))); }} />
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
    <Section title="Display" note={np ? `${np} bitplanes` : 'No bitplanes'}>
      <dl className="kv">
        <dt>BPLCON0</dt><dd>{hex(c0)}</dd>
        <dt>DMACON</dt><dd>{hex(r.m.dmacon)}</dd>
        <dt>Shows</dt><dd>{np ? `${1 << np} colours` : 'col00 only'}</dd>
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
