import { css12 } from '../../core/color';
import { hex, R_ } from '../../core/regs';
import { colorPath, FPS, type Ease, type SceneDoc } from '../../project/model';
import { keyAt } from '../../project/keys';
import { colorAt, isColorAnimated } from '../../project/program';
import { scene, useEditor, useFrame } from '../store';

const pad2 = (i: number) => String(i).padStart(2, '0');
const EASES: [Ease, string][] = [['linear', 'Linear'], ['hold', 'Hold']];

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="sec">
      <h3>{title}{note && <em>{note}</em>}</h3>
      {children}
    </div>
  );
}

function ProjectInspector() {
  const name = useEditor((s) => s.project.name);
  return (
    <Section title="Project" note="PAL · 50 fps">
      <div className="prow">
        <span />
        <label className="plab" htmlFor="in-pname">Name</label>
        <input id="in-pname" className="field ui" value={name} onChange={(e) => useEditor.getState().setProjectName(e.target.value)} />
      </div>
    </Section>
  );
}

function SceneInspector({ s }: { s: SceneDoc }) {
  const { setSceneName, setLength } = useEditor.getState();
  return (
    <Section title="Scene" note={s.name}>
      <div className="prow">
        <span />
        <label className="plab" htmlFor="in-sname">Name</label>
        <input id="in-sname" className="field ui" value={s.name} onChange={(e) => setSceneName(e.target.value)} />
      </div>
      <div className="prow">
        <span />
        <label className="plab" htmlFor="in-slen">Length</label>
        <input id="in-slen" className="field" type="number" min={10} value={s.length} onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v)) setLength(v); }} />
      </div>
      <p className="hint" style={{ marginLeft: 102 }}>{(s.length / FPS).toFixed(2)} s at 50 Hz</p>
    </Section>
  );
}

function PaletteInspector({ s, frame }: { s: SceneDoc; frame: number }) {
  const select = useEditor((st) => st.select);
  return (
    <Section title="Palette" note="Globals · 32 colour registers">
      <p className="hint">COLOR00–COLOR31 ($DFF180–$DFF1BE). Scene-level: shared by everything on screen. Click a colour to edit or animate it.</p>
      <div className="pal8">
        {s.globals.palette.colors.map((_, i) => {
          const c = colorAt(s, i, frame);
          return (
            <button key={i} style={{ background: css12(c) }} title={`Color ${pad2(i)} ${hex(c, 3)}`} onClick={() => select({ kind: 'color', index: i })}>
              <span>{i}</span>
              {isColorAnimated(s, i) && <b>◆</b>}
            </button>
          );
        })}
      </div>
    </Section>
  );
}

function ColorInspector({ s, index, frame }: { s: SceneDoc; index: number; frame: number }) {
  const selKey = useEditor((st) => st.selKey);
  const { setColor, toggleKey, setEase, deleteKey, moveKey } = useEditor.getState();
  const path = colorPath(index);
  const keys = s.tracks[path];
  const animated = isColorAnimated(s, index);
  const v = colorAt(s, index, frame);
  const onKey = !!keyAt(keys, frame);
  const sk = selKey && selKey.path === path ? keyAt(keys, selKey.f) : undefined;

  return (
    <>
      <Section title={`Color ${pad2(index)}`} note={`COLOR${pad2(index)} · ${hex(0xdff180 + index * 2, 6)}`}>
        <div className="prow">
          <button
            className={`kbtn${animated ? ' track' : ''}${onKey ? ' on' : ''}`}
            onClick={() => toggleKey(path)}
            title={onKey ? 'Remove the key at the playhead' : 'Add a key at the playhead'}
            aria-label={`Toggle key for Color ${pad2(index)} value`}
          />
          <span className="plab">Value</span>
          <span className="swatch"><i style={{ background: css12(v) }} />{hex(v, 3)}</span>
        </div>
        {(['R', 'G', 'B'] as const).map((n, k) => {
          const sh = 8 - k * 4, cv = (v >> sh) & 15;
          return (
            <div className="rgb" key={n}>
              <label htmlFor={`in-c-${n}`}>{n}</label>
              <input id={`in-c-${n}`} type="range" min={0} max={15} value={cv} onChange={(e) => setColor(index, (v & ~(15 << sh)) | (+e.target.value << sh))} />
              <span className="mono">{cv.toString(16).toUpperCase()}</span>
            </div>
          );
        })}
        <p className="hint" style={{ marginTop: 10 }}>
          {animated
            ? 'Animated. Changing the value writes a key at the playhead. On the Amiga the CPU writes this register every frame (move.w, 12 cycles).'
            : 'Static. Set once at start-up, free per frame. Click ◆ to add a key and animate it.'}
        </p>
      </Section>
      {sk && (
        <Section title="Selected key" note={`frame ${sk.f}`}>
          <div className="prow">
            <span />
            <label className="plab" htmlFor="in-kf">Frame</label>
            <input id="in-kf" className="field" type="number" min={0} max={s.length - 1} value={sk.f}
              onChange={(e) => { const f = parseInt(e.target.value); if (!isNaN(f)) moveKey(path, sk.f, Math.max(0, Math.min(s.length - 1, f))); }} />
          </div>
          <div className="prow">
            <span />
            <span className="plab">To next key</span>
            <div className="seg" role="group" aria-label="Ease to next key">
              {EASES.map(([e, l]) => (
                <button key={e} aria-pressed={sk.e === e} onClick={() => setEase(path, sk.f, e)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="actions">
            <button className="btn danger" onClick={() => deleteKey(path, sk.f)}>Delete key</button>
          </div>
        </Section>
      )}
    </>
  );
}

function DisplayInfo() {
  const r = useFrame();
  const R = r.regs, c0 = R[R_.BPLCON0], np = (c0 >> 12) & 7;
  const dma = r.m.dmacon;
  return (
    <Section title="Display" note={np ? `${np} bitplanes` : 'No bitplanes'}>
      <dl className="kv">
        <dt>BPLCON0</dt><dd>{hex(c0)}</dd>
        <dt>DMACON</dt><dd>{hex(dma)}</dd>
        <dt>Shows</dt><dd>{np ? `${1 << np} colours` : 'COLOR00 only'}</dd>
      </dl>
    </Section>
  );
}

export function InspectorPanel() {
  const sel = useEditor((s) => s.sel);
  const project = useEditor((s) => s.project);
  const frame = useEditor((s) => s.frame);
  const s = scene({ project });
  return (
    <div className="pnl">
      {sel.kind === 'project' && <ProjectInspector />}
      {sel.kind === 'scene' && <SceneInspector s={s} />}
      {sel.kind === 'palette' && <PaletteInspector s={s} frame={frame} />}
      {sel.kind === 'color' && <ColorInspector s={s} index={sel.index} frame={frame} />}
      <DisplayInfo />
    </div>
  );
}
