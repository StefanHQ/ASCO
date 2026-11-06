/* Copper effects: colour changes by beam position. No bitplanes needed. */

import { Color } from '../color';
import { COST } from '../costs';
import { P } from '../props';
import type { NodeContext, NodeType } from '../types';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const VISIBLE = P.bool('visible', 'Visible', true, { help: 'Key it on and off to sequence demo parts (Hold).' });
export const REG = P.int('reg', 'Colour register', 0, { min: 0, max: 31, help: 'Which COLORnn the copper writes. 0 = background.' });
const regOf = (n: NodeContext) => 0x180 + clamp(n.get<number>('reg'), 0, 31) * 2;

/** Copper gradient: a vertical colour ramp, one copper MOVE per band. The classic sky. */
export const GradientNode: NodeType = {
  type: 'gradient',
  label: 'Copper gradient',
  glyph: '▤',
  kind: 'object',
  desc: 'Vertical colour ramp made by the copper: one MOVE per band, no bitplanes.',
  props: [
    VISIBLE,
    REG,
    P.color('top', 'Top', '$013'),
    P.color('bottom', 'Bottom', '$F84'),
    P.int('from', 'From line', 0, { min: 0, max: 255, unit: 'line' }),
    P.int('to', 'To line', 256, { min: 1, max: 256, unit: 'line' }),
    P.int('steps', 'Bands', 32, { min: 2, max: 128, help: 'Fewer bands = fewer copper MOVEs. 12-bit colour has at most 16 steps per channel anyway.' }),
  ],
  frame(_api, n) {
    if (!n.get<boolean>('visible')) return;
    const reg = regOf(n);
    const top = n.get<Color>('top'), bottom = n.get<Color>('bottom');
    const from = n.get<number>('from'), to = n.get<number>('to'), steps = Math.max(2, n.get<number>('steps'));
    const span = to - from;
    if (span <= 0) return;
    for (let i = 0; i < steps; i++) {
      const a = from + Math.floor((i * span) / steps), b = from + Math.floor(((i + 1) * span) / steps);
      if (b > a) n.fx.copper.setRange(reg, a, b, top.mix(bottom, i / (steps - 1)).value);
    }
  },
};

/** Raster bars: shaded bars swinging on a sine, drawn with the copper on one colour register. */
export const BarsNode: NodeType = {
  type: 'bars',
  label: 'Raster bars',
  glyph: '≡',
  kind: 'object',
  desc: 'Classic copper bars on a sine path. Cost: one copper MOVE per bar line.',
  props: [
    VISIBLE,
    REG,
    P.int('count', 'Bars', 5, { min: 1, max: 16 }),
    P.int('y', 'Centre', 128, { min: 0, max: 255, unit: 'line' }),
    P.int('spread', 'Swing', 80, { min: 0, max: 128, unit: 'lines' }),
    P.int('height', 'Height', 14, { min: 2, max: 48, unit: 'lines' }),
    P.num('spacing', 'Spacing', 30, { min: 0, max: 360, step: 1, unit: '°', help: 'Phase between bars.' }),
    P.num('speed', 'Speed', 120, { min: -720, max: 720, step: 1, unit: '°/s' }),
    P.num('phase', 'Phase', 0, { min: 0, max: 360, step: 1, unit: '°' }),
    P.color('colorA', 'Colour A', '$F40'),
    P.color('colorB', 'Colour B', '$48F'),
  ],
  moving: (n) => n.get<number>('speed') !== 0,
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const reg = regOf(n);
    const count = n.get<number>('count'), y = n.get<number>('y'), spread = n.get<number>('spread'), h = n.get<number>('height');
    const spacing = n.get<number>('spacing'), speed = n.get<number>('speed'), phase = n.get<number>('phase');
    const A = n.get<Color>('colorA'), B = n.get<Color>('colorB');
    const white = Color.hex('$FFF'), black = Color.hex('$000');
    const bars = Array.from({ length: count }, (_, i) => {
      const ang = ((phase + speed * n.t + i * spacing) * Math.PI) / 180;
      return { i, centre: y + spread * Math.sin(ang), depth: Math.cos(ang) };
    }).sort((a, b) => a.depth - b.depth); // far bars first, near bars overwrite them
    for (const bar of bars) {
      const col = count > 1 ? A.mix(B, bar.i / (count - 1)) : A;
      const half = (h - 1) / 2;
      for (let k = 0; k < h; k++) {
        const d = half ? Math.abs(k - half) / half : 0; // 0 middle … 1 edge
        const c = d < 0.3 ? col.mix(white, ((0.3 - d) / 0.3) * 0.6) : col.mix(black, ((d - 0.3) / 0.7) * 0.85);
        n.fx.copper.setLine(reg, Math.round(bar.centre - half + k), c.value);
      }
    }
    api.cpu(count * h * COST.BAR_LINE);
  },
};
