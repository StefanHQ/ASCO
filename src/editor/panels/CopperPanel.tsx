import { COPPER_MAX_PER_LINE } from '../../core/constants';
import { hex, REGNAME } from '../../core/regs';
import { useFrame } from '../store';

const MAX_SHOWN = 120;

export function CopperPanel() {
  const r = useFrame();
  const m = r.m, R = r.regs;
  const lines: React.ReactNode[] = [];
  if ((m.dmacon & 0x280) !== 0x280) lines.push(<span key="off">Copper DMA is off.</span>);
  else {
    let pc = ((R[0x40] << 16) | R[0x41]) >>> 0;
    for (let i = 0; i < MAX_SHOWN; i++) {
      const a = m.rd(pc), b = m.rd(pc + 2);
      const addr = hex(pc, 6);
      if (!(a & 1)) {
        lines.push(<div key={i}>{addr}  <span className="op">MOVE</span>  <span className="rg">{hex(b)}</span> → {REGNAME[a & 0x1fe] ?? hex(a & 0x1fe, 3)}</div>);
      } else if (!(b & 1)) {
        if (a === 0xffff && b === 0xfffe) { lines.push(<div key={i}>{addr}  <span className="op">WAIT</span>  end of list</div>); break; }
        lines.push(<div key={i}>{addr}  <span className="op">WAIT</span>  line {hex(a >> 8, 2)}  h {hex(a & 0xfe, 2)}</div>);
      } else {
        lines.push(<div key={i}>{addr}  <span className="op">SKIP</span>  line {hex(a >> 8, 2)}  h {hex(a & 0xfe, 2)}</div>);
      }
      pc += 4;
      if (i === MAX_SHOWN - 1) lines.push(<div key="more">… list continues</div>);
    }
  }
  const st = m.st;
  return (
    <div className="pnl">
      <div className="sec">
        <h3>
          Copper list
          <em>
            {st.copInstr.toLocaleString()} instr / frame · max {st.copLineMax} / line (real ≈ {COPPER_MAX_PER_LINE})
          </em>
        </h3>
        <div className="code">{lines}</div>
      </div>
    </div>
  );
}
