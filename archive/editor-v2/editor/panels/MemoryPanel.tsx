import { A500_CHIP } from '../../core/constants';
import { hex } from '../../core/regs';
import { useFrame } from '../store';

export function MemoryPanel() {
  const r = useFrame();
  const used = r.m.top;
  const scaleMax = Math.max(A500_CHIP * 1.25, used * 1.1);
  const over = used > A500_CHIP;
  return (
    <div className="pnl">
      <div className="sec">
        <h3>Chip RAM <em>{Math.round(used / 1024)} KB used · A500 has 512 KB</em></h3>
        <div className="stack" style={{ height: 12 }}>
          <i style={{ width: `${(used / scaleMax) * 100}%`, background: over ? 'var(--bad)' : 'var(--c-bpl)' }} />
          <span className="mark" style={{ left: `${(A500_CHIP / scaleMax) * 100}%` }} />
        </div>
        <div className="memlist">
          {r.m.allocs.map((a) => (
            <div key={a.addr} style={{ display: 'contents' }}>
              <b>{a.name}</b>
              <span>{hex(a.addr, 6)}</span>
              <span>{a.size >= 1024 ? `${(a.size / 1024).toFixed(1)} KB` : `${a.size} B`}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
