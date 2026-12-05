/* Timeline: React for the toolbar and the row names, canvas for the ruler and the tracks. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { allNodes, findNode, FPS, fpsLabel, propPath, type NodeDoc, type SceneDoc } from '../../project/model';
import { keyAt } from '../../project/keys';
import { activeBehaviours, effectiveTicks, isAnimated, nodeTicks, nodeType, propDef, valueOnScreen } from '../../project/nodes';
import { PROP_TYPES, type PropDef } from '../../project/props';
import { openMenu, shortcut, type MenuItem } from '../ContextMenu';
import type { Color } from '../../project/color';
import { scene, settingsSel, useEditor, type KeyRef, type Selection } from '../store';
import type { Ease, ProjectSettings } from '../../project/model';
import { nodeMenu, propMenu, ticksMenu } from '../menus';

const EASE_MENU: [Ease, string][] = [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in-out']];

/** Draw a property's value over time inside a track row: colour strip, number curve, or on/off bar. */
function drawValue(ctx: CanvasRenderingContext2D, s: SceneDoc, n: NodeDoc, d: PropDef, cy: number, fx: (f: number) => number, ppf: number, settings: ProjectSettings, accent: string) {
  const stepF = Math.max(1, Math.ceil(1 / ppf));
  const at = (f: number) => valueOnScreen(s, n, d.key, f, settings);
  if (d.type === 'color') {
    for (let f = 0; f < s.length; f += stepF) {
      ctx.fillStyle = (at(f) as Color).css;
      ctx.fillRect(fx(f) - (ppf * stepF) / 2, cy - 4, ppf * stepF + 0.6, 8);
    }
    ctx.strokeStyle = 'rgba(0,0,0,.6)';
    ctx.strokeRect(fx(0) - ppf / 2 + 0.5, cy - 4.5, (s.length - 1) * ppf + ppf, 9);
    return;
  }
  if (d.type === 'number') {
    const vals: number[] = [];
    for (let f = 0; f < s.length; f += stepF) vals.push(at(f) as number);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const H = 14;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    vals.forEach((v, i) => {
      const x = fx(i * stepF), y = cy + H / 2 - ((v - lo) / (hi - lo)) * H;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
    ctx.lineWidth = 1;
    return;
  }
  if (d.type === 'bool') {
    ctx.fillStyle = accent;
    for (let f = 0; f < s.length; f += stepF) if (at(f)) ctx.fillRect(fx(f) - (ppf * stepF) / 2, cy - 3, ppf * stepF + 0.6, 6);
    return;
  }
  // enum / text: a thin band that changes shade at each new value
  let prev: unknown = undefined, shade = 0;
  for (let f = 0; f < s.length; f += stepF) {
    const v = at(f);
    if (v !== prev) { shade = (shade + 1) % 2; prev = v; }
    ctx.fillStyle = shade ? 'rgba(157,180,216,.55)' : 'rgba(157,180,216,.3)';
    ctx.fillRect(fx(f) - (ppf * stepF) / 2, cy - 3, ppf * stepF + 0.6, 6);
  }
}

const ROW = 22, RUL = 26, X0 = 14, NAMEW = 190, KEY_HIT = 6;
/** A node row, or one of its properties as a track row. */
interface TRow {
  id: string;
  kind: 'node' | 'track';
  label: string;
  nodeId: string;
  prop?: string;
  path?: string;
}

/** Each node, then its animated properties, plus the property being edited. */
function buildRows(s: SceneDoc, sel: Selection): TRow[] {
  const rows: TRow[] = [];
  for (const n of allNodes(s)) {
    rows.push({ id: n.id, kind: 'node', label: n.name, nodeId: n.id });
    for (const d of nodeType(n).props) {
      const focused = sel.kind === 'node' && sel.id === n.id && sel.prop === d.key;
      if (isAnimated(n, d.key) || focused)
        rows.push({ id: `${n.id}.${d.key}`, kind: 'track', label: d.label, nodeId: n.id, prop: d.key, path: propPath(n.id, d.key) });
    }
  }
  return rows;
}

const isFocused = (r: TRow, sel: Selection) => r.kind === 'track' && sel.kind === 'node' && sel.id === r.nodeId && sel.prop === r.prop;

let C: Record<string, string> | null = null;
function colors() {
  if (C) return C;
  const st = getComputedStyle(document.documentElement);
  const g = (n: string) => st.getPropertyValue(n).trim();
  C = { panel: g('--panel'), panel2: g('--panel-2'), line: g('--line'), fg: g('--fg'), muted: g('--muted'), dim: g('--dim'), copper: g('--copper'), key: g('--key'), sel: g('--sel'), prop: g('--prop') };
  return C;
}

function sizeCanvas(c: HTMLCanvasElement, w: number, h: number) {
  const d = window.devicePixelRatio || 1;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
    c.width = Math.round(w * d);
    c.height = Math.round(h * d);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return ctx;
}

/** Frames between ruler labels, so labels stay at least ~56 px apart. */
function labelStep(ppf: number) {
  for (const s of [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]) if (s * ppf >= 56) return s;
  return 10000;
}

export function TimelinePanel() {
  const project = useEditor((s) => s.project);
  const sel = useEditor((s) => s.sel);
  const selKey = useEditor((s) => s.selKey);
  const frame = useEditor((s) => s.frame);
  const ppf = useEditor((s) => s.ppf);
  const s = scene({ project });
  const fl = settingsSel({ project });
  const rows = useMemo(() => buildRows(s, sel), [s, sel]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLCanvasElement>(null);
  const tracksRef = useRef<HTMLCanvasElement>(null);
  const [viewW, setViewW] = useState(800);

  useEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fx = useCallback((f: number) => X0 + f * ppf, [ppf]);
  const width = Math.max(viewW - NAMEW, X0 + (s.length - 1) * ppf + 40);
  const height = Math.max(rows.length * ROW, 3 * ROW);

  // ---------- draw ----------
  useEffect(() => {
    const c = colors();
    const sec = FPS * ppf;
    // ruler
    const rc = rulerRef.current;
    if (rc) {
      const ctx = sizeCanvas(rc, width, RUL);
      ctx.fillStyle = c.panel2;
      ctx.fillRect(0, 0, width, RUL);
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.fillRect(fx(s.length - 1), 0, width, RUL);
      const step = labelStep(ppf), minor = Math.max(1, step / 5);
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textBaseline = 'top';
      for (let f = 0; f < s.length; f += minor) {
        const x = Math.round(fx(f)) + 0.5, major = f % step === 0;
        ctx.strokeStyle = major ? c.muted : c.line;
        ctx.beginPath();
        ctx.moveTo(x, major ? RUL - 10 : RUL - 5);
        ctx.lineTo(x, RUL);
        ctx.stroke();
        if (major) {
          ctx.fillStyle = f % FPS === 0 ? c.fg : c.dim;
          ctx.fillText(f % FPS === 0 ? `${f / FPS}s` : String(f), x + 3, 4);
        }
      }
      ctx.strokeStyle = c.line;
      ctx.beginPath(); ctx.moveTo(0, RUL - 0.5); ctx.lineTo(width, RUL - 0.5); ctx.stroke();
      const px = Math.round(fx(frame)) + 0.5;
      ctx.fillStyle = c.copper;
      ctx.beginPath(); ctx.moveTo(px - 5, RUL - 9); ctx.lineTo(px + 5, RUL - 9); ctx.lineTo(px, RUL - 2); ctx.fill();
    }
    // tracks
    const tc = tracksRef.current;
    if (!tc) return;
    const ctx = sizeCanvas(tc, width, height);
    ctx.fillStyle = c.panel;
    ctx.fillRect(0, 0, width, height);
    rows.forEach((r, i) => {
      const y = i * ROW;
      const selected = isFocused(r, sel);
      ctx.fillStyle = selected ? '#22324a' : i % 2 ? '#171a21' : c.panel;
      ctx.fillRect(0, y, width, ROW);
      ctx.fillStyle = '#1d2029';
      ctx.fillRect(0, y + ROW - 1, width, 1);
    });
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.fillRect(fx(s.length - 1), 0, width, height);
    // second grid
    ctx.strokeStyle = 'rgba(255,255,255,.05)';
    for (let x = X0; x < width; x += sec) { ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, height); ctx.stroke(); }

    const diamond = (x: number, y: number, r: number, fill: string, stroke?: string) => {
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); ctx.lineWidth = 1; }
    };

    rows.forEach((r, i) => {
      const y = i * ROW, cy = y + ROW / 2;
      const n = findNode(s, r.nodeId)!;
      if (r.kind === 'node') {
        // summary: every key of every property of this node
        for (const keys of Object.values(n.tracks)) for (const key of keys) diamond(fx(key.f), cy, 3.5, c.dim);
        return;
      }
      const keys = n.tracks[r.prop!];
      // The value over time, frame by frame, as the Amiga will show it (keys + behaviours + ticks).
      if (isAnimated(n, r.prop!)) drawValue(ctx, s, n, propDef(n, r.prop!), cy, fx, ppf, fl, c.prop);
      if (keys?.length) {
        for (const key of keys) {
          const isSel = selKey?.path === r.path && selKey?.f === key.f;
          diamond(fx(key.f), cy, isSel ? 6.5 : 5, isSel ? c.fg : c.key, isSel ? c.key : '#1d1503');
        }
      }
    });
    // playhead
    const px = Math.round(fx(frame)) + 0.5;
    ctx.strokeStyle = c.copper;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, height); ctx.stroke();
  }, [s, fl, rows, sel, selKey, frame, ppf, width, height, fx]);

  // ---------- interaction ----------
  const drag = useRef<{ mode: 'scrub' } | { mode: 'key'; path: string; cur: number } | null>(null);
  const toFrame = (x: number) => Math.max(0, Math.min(s.length - 1, Math.round((x - X0) / ppf)));
  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const hitKey = (row: TRow | undefined, x: number): KeyRef | null => {
    if (!row || row.kind !== 'track') return null;
    const k = findNode(s, row.nodeId)?.tracks[row.prop!]?.find((key) => Math.abs(fx(key.f) - x) <= KEY_HIT);
    return k ? { path: row.path!, f: k.f } : null;
  };

  const onTracksDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return; // right button: context menu
    const { x, y } = local(e);
    const row = rows[Math.floor(y / ROW)];
    const st = useEditor.getState();
    const k = hitKey(row, x);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (k) {
      st.selectKey(k);
      drag.current = { mode: 'key', path: k.path, cur: k.f };
      return;
    }
    if (row?.kind === 'track') st.select({ kind: 'node', id: row.nodeId, prop: row.prop });
    st.seek(toFrame(x));
    drag.current = { mode: 'scrub' };
  };
  const onTracksMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const { x } = local(e);
    if (!d) {
      const row = rows[Math.floor(local(e).y / ROW)];
      e.currentTarget.style.cursor = hitKey(row, x) ? 'grab' : 'default';
      return;
    }
    const f = toFrame(x);
    if (d.mode === 'scrub') useEditor.getState().seek(f);
    else if (f !== d.cur && useEditor.getState().moveKey(d.path, d.cur, f)) d.cur = f;
  };
  const onUp = () => { drag.current = null; };
  const onTracksDbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const row = rows[Math.floor(y / ROW)];
    if (!row || row.kind !== 'track' || hitKey(row, x)) return;
    const f = toFrame(x);
    useEditor.getState().seek(f);
    useEditor.getState().addKey(row.path!, f);
  };
  const onTracksMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { x, y } = local(e);
    const row = rows[Math.floor(y / ROW)];
    if (!row || row.kind !== 'track') return;
    const st = useEditor.getState();
    const k = hitKey(row, x);
    const paste = (f: number): MenuItem => ({ label: 'Paste', shortcut: shortcut('V'), disabled: !st.canPaste(row.path!), onSelect: () => st.pasteKey(row.path!, f) });

    if (!k) {
      // Empty part of a track: paste at the frame under the cursor.
      const f = toFrame(x);
      st.select({ kind: 'node', id: row.nodeId, prop: row.prop });
      openMenu(e.clientX, e.clientY, [{ label: 'Edit', submenu: [paste(f)] }, ticksMenu(s, row.nodeId, row.prop!)]);
      return;
    }

    st.selectKey(k);
    const key = findNode(s, row.nodeId)?.tracks[row.prop!]?.find((q) => q.f === k.f);
    const interp = key?.i ?? 'normal', ease = key?.e ?? 'linear';
    openMenu(e.clientX, e.clientY, [
      {
        label: 'Edit',
        submenu: [
          { label: 'Cut', shortcut: shortcut('X'), onSelect: () => st.cutKey(k.path, k.f) },
          { label: 'Copy', shortcut: shortcut('C'), onSelect: () => st.copyKey(k.path, k.f) },
          paste(k.f),
          { label: '', separator: true },
          { label: 'Delete', shortcut: 'Del', onSelect: () => st.deleteKey(k.path, k.f) },
        ],
      },
      {
        label: 'Interpolation',
        submenu: [
          { label: 'Normal', checked: interp === 'normal', onSelect: () => st.setInterp(k.path, k.f, 'normal') },
          { label: 'Flicker', checked: interp === 'flicker', onSelect: () => st.setInterp(k.path, k.f, 'flicker') },
        ],
      },
      {
        label: 'Easing',
        submenu: [
          ...EASE_MENU.map(([v, l]): MenuItem => ({ label: l, checked: ease === v, onSelect: () => st.setEase(k.path, k.f, v) })),
          { label: '', separator: true },
          { label: 'Hold', checked: ease === 'hold', onSelect: () => st.setEase(k.path, k.f, 'hold') },
        ],
      },
      { label: '', separator: true },
      ticksMenu(s, row.nodeId, row.prop!),
    ]);
  };
  const onRulerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode: 'scrub' };
    useEditor.getState().seek(toFrame(local(e).x));
  };
  const onRulerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drag.current?.mode === 'scrub') useEditor.getState().seek(toFrame(local(e).x));
  };

  const fit = () => useEditor.getState().setZoom((viewW - NAMEW - X0 - 30) / Math.max(1, s.length - 1));

  return (
    <div className="tl">
      <div className="tl-bar">
        <span className="hint">◆ or double-click: add key · drag key: retime · Del: delete key · drag ruler: scrub</span>
        <div className="spacer" />
        <label className="zoom" htmlFor="in-zoom">Zoom
          <input id="in-zoom" type="range" min={0.5} max={24} step={0.5} value={ppf} onChange={(e) => useEditor.getState().setZoom(+e.target.value)} />
        </label>
        <button className="btn" onClick={fit}>Fit</button>
      </div>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-grid" style={{ gridTemplateColumns: `${NAMEW}px max-content` }}>
          <div className="tl-corner" style={{ height: RUL }}>Node / property</div>
          <canvas ref={rulerRef} className="tl-ruler" onPointerDown={onRulerDown} onPointerMove={onRulerMove} onPointerUp={onUp} onPointerCancel={onUp} />
          <div className="tl-names">
            {rows.map((r) => <NameRow key={r.id} r={r} s={s} frame={frame} sel={sel} />)}
          </div>
          <canvas ref={tracksRef} onPointerDown={onTracksDown} onPointerMove={onTracksMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onTracksDbl} onContextMenu={onTracksMenu} />
        </div>
      </div>
    </div>
  );
}

function NameRow({ r, s, frame, sel }: { r: TRow; s: SceneDoc; frame: number; sel: Selection }) {
  const st = useEditor.getState();
  const settings = useEditor(settingsSel);
  const n: NodeDoc = findNode(s, r.nodeId)!;
  if (r.kind === 'node') {
    const active = sel.kind === 'node' && sel.id === n.id && !sel.prop;
    return (
      <div className={`trow node${active ? ' sel' : ''}`} onClick={() => st.select({ kind: 'node', id: n.id })}
        onContextMenu={(e) => { e.preventDefault(); st.select({ kind: 'node', id: n.id }); openMenu(e.clientX, e.clientY, nodeMenu(s, n)); }}>
        <span className="glyph">{nodeType(n).glyph}</span><span className="tname">{r.label}</span>
        <RateBadge ticks={nodeTicks(s, n)} own={!!n.ticks} />
      </div>
    );
  }
  const d = propDef(n, r.prop!);
  const v = valueOnScreen(s, n, r.prop!, frame, settings);
  const keyed = (n.tracks[r.prop!]?.length ?? 0) > 0;
  const onKey = !!keyAt(n.tracks[r.prop!], frame);
  const tk = effectiveTicks(s, n, r.prop!);
  return (
    <div
      className={`trow prop${isFocused(r, sel) ? ' sel' : ''}`}
      onClick={() => st.select({ kind: 'node', id: n.id, prop: r.prop })}
      onContextMenu={(e) => { e.preventDefault(); st.select({ kind: 'node', id: n.id, prop: r.prop }); openMenu(e.clientX, e.clientY, propMenu(s, n, d)); }}
    >
      {d.animatable ? (
        <button
          className={`kbtn${keyed ? ' track' : ''}${onKey ? ' on' : ''}`}
          onClick={(e) => { e.stopPropagation(); st.toggleKey(r.path!); }}
          aria-label={`Toggle key for ${r.label}`}
          title={onKey ? 'Remove the key at the playhead' : 'Add a key at the playhead'}
        />
      ) : <span style={{ width: 18 }} />}
      {d.type === 'color' && <i className="chip" style={{ background: (v as Color).css }} />}
      <span className="tname pname">{r.label}</span>
      {activeBehaviours(n, r.prop!).length > 0 && <span className="bdot" title="Behaviour">~</span>}
      <RateBadge ticks={tk.ticks} own={tk.from === 'track'} />
      <span className="nv">{d.type === 'color' ? (v as Color).hex : d.type === 'text' ? '…' : PROP_TYPES[d.type].format(v as never)}</span>
    </div>
  );
}

/** Update rate tag: shown when not 50 Hz, or when set here rather than inherited. */
function RateBadge({ ticks, own }: { ticks: number; own: boolean }) {
  if (ticks === 1 && !own) return null;
  return <span className={`rate${own ? ' own' : ''}`} title={own ? 'Set here' : 'Inherited'}>{fpsLabel(ticks)}</span>;
}
