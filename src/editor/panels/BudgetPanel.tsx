import { BUDGET_PARTS } from '../../core/budget';
import { FRAME_CC } from '../../core/constants';
import { useEditor, useFrame } from '../store';

const SCALE = 150; // bar shows 0–150 %, with a mark at 100 %
const VERDICT = { ok: ['ok', 'Fits an A500'], tight: ['warn', 'Tight on an A500'], over: ['bad', 'Over A500 budget'] } as const;

export function BudgetPanel() {
  const r = useFrame();
  const res = r.last;
  if (!res) return <div className="pnl" />;
  const b = res.budget;
  const [tone, label] = VERDICT[b.verdict];
  const issues = res.warnings.filter((w) => w.level !== 'info').length;

  return (
    <div className="pnl">
      <div className="sec">
        <h3>Frame budget <em>% of one PAL frame</em></h3>
        <div className="total">
          <span className={`big ${b.verdict === 'ok' ? '' : tone}`}>{Math.round(b.totalPct)}%</span>
          <span className={`pill ${tone}`}>{label}</span>
        </div>
        <div className="stack">
          {BUDGET_PARTS.map((p) => (
            <i key={p.key} title={p.label} style={{ width: `${(b.pct[p.key] / SCALE) * 100}%`, background: `var(--c-${p.key})` }} />
          ))}
          <span className="mark" style={{ left: `${(100 / SCALE) * 100}%` }} />
        </div>
        <div className="scale"><span>0%</span><span>50%</span><span>100%</span><span>150%</span></div>
        <div className="legend">
          {BUDGET_PARTS.map((p) => (
            <div key={p.key}>
              <s style={{ background: `var(--c-${p.key})` }} />
              <span>{p.label}</span>
              <span className="mono">{b.pct[p.key].toFixed(1)}%</span>
            </div>
          ))}
        </div>
      </div>
      <div className="sec">
        <h3>Per node <em>who spends the frame</em></h3>
        <ul className="nodecost">
          {res.breakdown
            .map((l) => ({ ...l, pct: ((l.cpu / 2 + l.blit + l.copper + l.dma) / FRAME_CC) * 100 }))
            .filter((l) => l.pct >= 0.05)
            .sort((a, b) => b.pct - a.pct)
            .map((l) => (
              <li key={l.id} onClick={() => useEditor.getState().select({ kind: 'node', id: l.id })} title={`CPU ${Math.round(l.cpu)} cycles · blitter ${Math.round(l.blit)} cc · copper ${l.copper} cc · DMA ${l.dma} cc`}>
                <span className="glyph">{l.glyph}</span>
                <span className="nm">{l.name}</span>
                <span className="bar"><i style={{ width: `${Math.min(100, l.pct)}%` }} /></span>
                <span className="mono">{l.pct.toFixed(1)}%</span>
              </li>
            ))}
          {!res.breakdown.some((l) => (l.cpu / 2 + l.blit + l.copper + l.dma) / FRAME_CC >= 0.0005) && <li className="none">Nothing costs anything this frame (all static).</li>}
        </ul>
      </div>
      <div className="sec">
        <h3>Real-hardware check <em>{issues ? `${issues} issue${issues > 1 ? 's' : ''}` : 'clean'}</em></h3>
        <ul className="warns">
          {res.warnings.length ? (
            res.warnings.map((w) => <li key={w.code} className={w.level}><span>{w.text}</span></li>)
          ) : (
            <li className="ok"><span>Everything in this frame is possible on a stock A500.</span></li>
          )}
        </ul>
      </div>
    </div>
  );
}
