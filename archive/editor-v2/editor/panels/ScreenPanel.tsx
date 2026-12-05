import { useCallback, useEffect, useRef, useState } from 'react';
import { FB_H, FB_W, H0, V0 } from '../../core/constants';
import { LAYER } from '../../core/ocs';
import { hex } from '../../core/regs';
import { engine } from '../engine';
import { useFrame } from '../store';

const layerName = (l: number) =>
  l >= LAYER.SPRITE0 ? `Sprite ${l - LAYER.SPRITE0}${l - LAYER.SPRITE0 >= 8 ? ' (virtual)' : ''}`
  : l === LAYER.PF1 ? 'Playfield 1' : l === LAYER.PF2 ? 'Playfield 2'
  : l === LAYER.PLAYFIELD ? 'Playfield' : l === LAYER.BACKGROUND ? 'Background (COLOR00)' : 'Border';

export function ScreenPanel() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(2);
  const [hover, setHover] = useState<{ fx: number; fy: number } | null>(null);
  const r = useFrame();
  const screenRef = useCallback((c: HTMLCanvasElement | null) => engine.attachScreen(c), []);
  const stripRef = useCallback((c: HTMLCanvasElement | null) => engine.attachStrip(c), []);

  useEffect(() => {
    const el = stageRef.current!;
    const ro = new ResizeObserver(() => {
      const s = Math.min((el.clientWidth - 40) / FB_W, (el.clientHeight - 16) / FB_H);
      setScale(s >= 1 ? Math.floor(s) : Math.max(0.25, s)); // integer scaling when it fits
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const fx = Math.floor(((e.clientX - b.left) / b.width) * FB_W), fy = Math.floor(((e.clientY - b.top) / b.height) * FB_H);
    setHover(fx >= 0 && fx < FB_W && fy >= 0 && fy < FB_H ? { fx, fy } : null);
  };

  let under = '—';
  if (hover) {
    const i = hover.fy * FB_W + hover.fx;
    under = `${layerName(r.layers[i])} · ${hex(r.fb[i], 3)}`;
  }
  const b = r.last?.budget;
  const pct = b ? Math.round(b.totalPct) : 0;
  const tone = b?.verdict === 'over' ? 'var(--bad)' : b?.verdict === 'tight' ? 'var(--warn)' : 'var(--good)';

  return (
    <div className="screen-pnl">
      <div className="stage" ref={stageRef}>
        <canvas
          ref={screenRef}
          width={FB_W}
          height={FB_H}
          style={{ width: FB_W * scale, height: FB_H * scale }}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          aria-label="Emulated PAL display"
        />
        <canvas
          ref={stripRef}
          width={1}
          height={FB_H}
          style={{ width: 10, height: FB_H * scale }}
          title="DMA load per line (green → red at 100%)"
        />
      </div>
      <div className="status">
        <div>Beam <span className="mono">{hover ? `${hex(hover.fy + V0, 3)} / ${hex(hover.fx + H0, 3)}` : '—'}</span></div>
        <div>Screen <span className="mono">{hover ? `${hover.fx + H0 - 0x81}, ${hover.fy + V0 - 0x2c}` : '—'}</span></div>
        <div>Under cursor <span className="mono">{under}</span></div>
        <div className="spacer" />
        <div className="meter" title="Share of one A500 PAL frame">
          Frame budget
          <span className="bar"><i style={{ width: `${Math.min(100, pct)}%`, background: tone }} /></span>
          <span className="mono">{pct}%</span>
        </div>
      </div>
    </div>
  );
}
