/* Frame budget and real-hardware warnings. Pure functions of one frame's stats. */

import { A500_CHIP, A500_CHIP_1MB, COPPER_MAX_PER_LINE, FRAME_CC, LINES, SYS_PER_LINE } from './constants';
import type { FrameStats, OCS } from './ocs';

export type BudgetKey = 'bpl' | 'cop' | 'spr' | 'blt' | 'cpu' | 'sys';

export const BUDGET_PARTS: { key: BudgetKey; label: string }[] = [
  { key: 'bpl', label: 'Bitplane DMA' },
  { key: 'cop', label: 'Copper' },
  { key: 'spr', label: 'Sprite DMA' },
  { key: 'blt', label: 'Blitter' },
  { key: 'cpu', label: 'CPU (est.)' },
  { key: 'sys', label: 'Refresh/audio/disk' },
];

export interface Budget {
  /** Colour clocks per part. */
  cc: Record<BudgetKey, number>;
  /** Share of one A500 PAL frame per part, in % (100 = one full frame). */
  pct: Record<BudgetKey, number>;
  totalPct: number;
  verdict: 'ok' | 'tight' | 'over';
}

export function budget(st: FrameStats): Budget {
  const cc: Record<BudgetKey, number> = {
    bpl: st.bpl,
    cop: st.copInstr * 2,
    spr: st.spr,
    blt: st.blitCC,
    cpu: st.cpu / 2, // 2 CPU cycles per colour clock
    sys: SYS_PER_LINE * LINES,
  };
  const pct = {} as Record<BudgetKey, number>;
  let total = 0;
  for (const { key } of BUDGET_PARTS) {
    pct[key] = (cc[key] / FRAME_CC) * 100;
    total += cc[key];
  }
  const totalPct = (total / FRAME_CC) * 100;
  return { cc, pct, totalPct, verdict: totalPct > 100 ? 'over' : totalPct > 85 ? 'tight' : 'ok' };
}

export type WarnLevel = 'bad' | 'warn' | 'info';
export interface Warning {
  level: WarnLevel;
  /** Stable id, so the UI and AGENT can react to specific problems. */
  code: string;
  text: string;
}

export function warnings(m: OCS, b: Budget): Warning[] {
  const st = m.st, w: Warning[] = [];
  const pct = Math.round(b.totalPct);
  if (pct > 100) w.push({ level: 'bad', code: 'frame-over', text: `Frame load ${pct}%. A real A500 can't do all of this in one frame (it would drop to 25 fps or tear).` });
  else if (pct > 85) w.push({ level: 'warn', code: 'frame-tight', text: `Frame load ${pct}%. Tight: little room left for music or game logic.` });
  if (b.pct.blt > 60) w.push({ level: 'warn', code: 'blitter-busy', text: `Blitter is busy for ${Math.round(b.pct.blt)}% of the frame on its own.` });
  if (st.virtSpr > 8) w.push({ level: 'bad', code: 'virtual-sprites', text: `${st.virtSpr} sprite channels in use. OCS has 8; channels 8–${st.virtSpr - 1} are virtual.` });
  const chip = m.top;
  if (chip > A500_CHIP_1MB) w.push({ level: 'bad', code: 'chip-over-1mb', text: `Chip RAM ${Math.round(chip / 1024)} KB used. Even a 1 MB Agnus A500 can't hold this.` });
  else if (chip > A500_CHIP) w.push({ level: 'warn', code: 'chip-over-512k', text: `Chip RAM ${Math.round(chip / 1024)} KB used. Stock A500 has 512 KB chip.` });
  if (st.copOverflow) w.push({ level: 'bad', code: 'copper-overflow', text: `Copper ran past the end of a line ${st.copOverflow}× (lines spill into the next). At real speed a MOVE takes 8 pixels.` });
  if (st.copRunaway) w.push({ level: 'bad', code: 'copper-runaway', text: 'Copper list has no end: the copper was still running at the end of the frame. Missing the $FFFF,$FFFE wait?' });
  if (m.opts.copSpeed !== 1) w.push({ level: 'info', code: 'copper-godmode', text: `Copper running at ${m.opts.copSpeed ? m.opts.copSpeed + '×' : 'instant'} speed. Real copper: 1 MOVE per 8 lowres pixels.` });
  if (st.copLineMax > COPPER_MAX_PER_LINE && m.opts.copSpeed !== 1) w.push({ level: 'warn', code: 'copper-line-full', text: `Up to ${st.copLineMax} copper instructions on one line. Real copper fits about ${COPPER_MAX_PER_LINE}.` });
  if (st.maxPlanes > 6) w.push({ level: 'bad', code: 'too-many-planes', text: 'More than 6 bitplanes requested. OCS lowres stops at 6.' });
  if (st.hires) w.push({ level: 'info', code: 'hires-unsupported', text: 'Hires bit set: not simulated yet, rendered as lowres.' });
  if (st.lineMode) w.push({ level: 'info', code: 'blit-line-unsupported', text: `Blitter line mode used ${st.lineMode}×: not simulated yet.` });
  if (st.danger) w.push({ level: 'warn', code: 'copper-danger', text: `Copper wrote ${st.danger}× to registers below $040 (needs the COPCON danger bit on real hardware).` });
  if (st.blitOff) w.push({ level: 'warn', code: 'blitter-dma-off', text: 'Blits started with blitter DMA off. A real blitter would not run.' });
  return w;
}
