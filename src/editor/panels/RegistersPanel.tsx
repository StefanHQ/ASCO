import { hex, REG } from '../../core/regs';
import { useFrame } from '../store';

const WORDS = ['DMACONR', 'BPLCON0', 'BPLCON1', 'BPLCON2', 'BPL1MOD', 'BPL2MOD', 'DIWSTRT', 'DIWSTOP', 'DDFSTRT', 'DDFSTOP', 'BLTCON0', 'BLTCON1', 'BLTSIZE', 'BLTAFWM', 'BLTALWM'];
const PTRS = ['COP1LC', 'BPL1PT', 'BPL2PT', 'BPL3PT', 'BPL4PT', 'BPL5PT', 'BPL6PT', 'SPR0PT', 'SPR1PT', 'SPR2PT', 'SPR3PT', 'BLTAPT', 'BLTBPT', 'BLTCPT', 'BLTDPT'];

export function RegistersPanel() {
  const r = useFrame();
  const R = r.regs;
  return (
    <div className="pnl">
      <div className="sec">
        <h3>Custom registers <em>$DFF000 + offset · as set by the scene, before the copper</em></h3>
        <div className="regs">
          {WORDS.map((n) => (
            <div key={n}><span>{n}</span><span>{hex(R[REG[n] >> 1])}</span></div>
          ))}
          {PTRS.map((n) => {
            const o = REG[n + 'H'] >> 1;
            return <div key={n}><span>{n}</span><span>{hex(((R[o] << 16) | R[o + 1]) >>> 0, 6)}</span></div>;
          })}
        </div>
      </div>
    </div>
  );
}
