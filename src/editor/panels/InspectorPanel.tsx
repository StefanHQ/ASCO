import type { Control } from '../../api/scene';
import { css12 } from '../../core/color';
import { hex, R_ } from '../../core/regs';
import { useEditor, useFrame } from '../store';

function ControlView({ c }: { c: Control }) {
  const r = useFrame();
  const setParam = useEditor((s) => s.setParam);
  const v = r.scene!.params[c.id];
  const id = `ctl-${r.scene!.id}-${c.id}`;
  if (c.type === 'range') {
    const n = v as number;
    return (
      <div className="ctl">
        <div className="row">
          <label htmlFor={id}>{c.label}</label>
          <span className="val">{n}</span>
        </div>
        <input id={id} type="range" min={c.min} max={c.max} step={c.step} value={n} onChange={(e) => setParam(c.id, +e.target.value)} />
        <span className="flag">{c.flag?.(n) ?? ''}</span>
      </div>
    );
  }
  if (c.type === 'seg') {
    return (
      <div className="ctl">
        <span className="lbl">{c.label}</span>
        <div className="seg" role="group" aria-label={c.label}>
          {c.options.map(([val, label]) => (
            <button key={val} aria-pressed={v === val} onClick={() => setParam(c.id, val)}>{label}</button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="ctl">
      <label className="row" htmlFor={id}>
        <span>{c.label}</span>
        <input id={id} type="checkbox" checked={!!v} onChange={(e) => setParam(c.id, e.target.checked)} />
      </label>
    </div>
  );
}

export function InspectorPanel() {
  const r = useFrame();
  const s = r.scene;
  if (!s) return <div className="pnl" />;
  const R = r.regs, c0 = R[R_.BPLCON0], np = (c0 >> 12) & 7;
  let mode = 'Normal', cols: string | number = 1 << np;
  if (np === 0) { mode = 'No bitplanes'; cols = 'COLOR00 / copper'; }
  else if (c0 & 0x400) { mode = 'Dual playfield'; cols = '7 + 7 + background'; }
  else if (c0 & 0x800 && np >= 5) { mode = 'HAM' + np; cols = 4096; }
  else if (np === 6) { mode = 'Extra Half-Brite'; cols = 64; }
  const pal: number[] = [];
  for (let i = 0; i < 32; i++) pal.push(R[R_.COLOR00 + i]);
  const ehb = np === 6 && !(c0 & 0xc00) ? pal.map((c) => (c >> 1) & 0x777) : [];

  return (
    <div className="pnl">
      <div className="sec">
        <h3>Scene <em>{s.name}</em></h3>
        <p className="hint">{s.desc}</p>
        {s.controls.map((c) => <ControlView key={c.id} c={c} />)}
        {s.note && <p className="hint mono" style={{ marginTop: 10, color: 'var(--fg)' }}>{s.note}</p>}
      </div>
      <div className="sec">
        <h3>Display <em>{mode}</em></h3>
        <dl className="kv">
          <dt>Bitplanes</dt><dd>{np}</dd>
          <dt>Colours</dt><dd>{cols}</dd>
          <dt>BPLCON0</dt><dd>{hex(c0)}</dd>
          <dt>Window</dt><dd>{hex(R[R_.DIWSTRT])} → {hex(R[R_.DIWSTOP])}</dd>
          <dt>Fetch</dt><dd>{hex(R[R_.DDFSTRT], 2)} → {hex(R[R_.DDFSTOP], 2)}</dd>
        </dl>
        <div className="pal">
          {[...pal, ...ehb].map((c, i) => (
            <i key={i} title={`${i < 32 ? 'COLOR' + String(i).padStart(2, '0') : 'EHB ' + i} ${hex(c, 3)}`} style={{ background: css12(c) }} />
          ))}
        </div>
      </div>
    </div>
  );
}
