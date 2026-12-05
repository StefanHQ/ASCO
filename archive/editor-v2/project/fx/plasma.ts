/* Plasma: the classic sum-of-sines field. Two techniques with very different costs:
 *  - copper: "copper chunky" — a row of MOVEs to COLOR00 on every line, 8-px wide cells, no bitplanes.
 *  - chunky: chunky pixels into the playfield + C2P, palette indices. */

import { Color } from '../color';
import { COST } from '../costs';
import { COPPER_ROW_H } from '../frame';
import { P } from '../props';
import type { NodeType } from '../types';
import { VISIBLE } from './copperfx';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Plasma field 0…1 at screen position (u, v), time t. */
export function plasmaAt(u: number, v: number, t: number, s: number) {
  return (
    (Math.sin(u * 0.06 * s + t) +
      Math.sin(v * 0.05 * s - t * 1.3) +
      Math.sin((u + v) * 0.04 * s + t * 0.7) +
      Math.sin(Math.hypot(u - 160, v - 128) * 0.05 * s - t * 1.1)) / 8 + 0.5
  );
}

export const PlasmaNode: NodeType = {
  type: 'plasma',
  label: 'Plasma',
  glyph: '◍',
  kind: 'component',
  attachTo: ['display'],
  desc: 'Sum-of-sines plasma. Copper: 8-px cells via COLOR00, no bitplanes. Chunky: palette indices + C2P.',
  props: [
    VISIBLE,
    P.enum('technique', 'Technique', 'copper', [['copper', 'Copper chunky'], ['chunky', 'Chunky + C2P']], {
      help: 'Copper: cells are 8 px wide and cost copper DMA on every line. Chunky: needs bitplanes, costs CPU per pixel.',
    }),
    P.int('x', 'X', 0, { min: 0, max: 319, unit: 'px' }),
    P.int('y', 'Y', 0, { min: 0, max: 255, unit: 'px' }),
    P.int('w', 'Width', 320, { min: 8, max: 320, unit: 'px' }),
    P.int('h', 'Height', 256, { min: 4, max: 256, unit: 'px' }),
    P.int('cell', 'Cell / block', 4, { min: 1, max: 16, unit: 'px', help: 'Copper: cell height in lines (width is always 8). Chunky: block size.' }),
    P.num('scale', 'Scale', 1, { min: 0.1, max: 4, step: 0.05 }),
    P.num('speed', 'Speed', 1.5, { min: -6, max: 6, step: 0.05 }),
    P.color('colorA', 'Colour A', '$103'),
    P.color('colorB', 'Colour B', '$C2A'),
    P.color('colorC', 'Colour C', '$FD4'),
    P.int('colStart', 'Chunky colours from', 1, { min: 1, max: 31 }),
    P.int('colCount', 'Chunky colours', 15, { min: 2, max: 31 }),
  ],
  moving: (n) => n.get<number>('speed') !== 0,
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const x = n.get<number>('x'), y = n.get<number>('y'), w = n.get<number>('w'), h = n.get<number>('h');
    const scale = n.get<number>('scale'), t = n.t * n.get<number>('speed');
    if (n.get<string>('technique') === 'copper') {
      const A = n.get<Color>('colorA'), B = n.get<Color>('colorB'), C = n.get<Color>('colorC');
      const grad = (v: number) => (v < 0.5 ? A.mix(B, v * 2) : B.mix(C, (v - 0.5) * 2)).value;
      const cx0 = Math.floor(x / 8), cols = clamp(Math.floor(w / 8), 1, 40 - cx0);
      const cellH = Math.max(1, n.get<number>('cell'));
      const hpos = COPPER_ROW_H + cx0 * 4;
      let cells = 0;
      for (let r = 0; r * cellH < h; r++) {
        const moves: [number, number][] = [];
        for (let c = 0; c < cols; c++) moves.push([0x180, grad(plasmaAt((cx0 + c) * 8 + 4, y + r * cellH + cellH / 2, t, scale))]);
        cells += cols;
        // The CPU writes each cell once; the copper repeats the row on every line of the cell (copper DMA only).
        for (let k = 0; k < cellH && r * cellH + k < h; k++) n.fx.copper.row(y + r * cellH + k, hpos, moves, 0x180, k === 0);
      }
      api.cpu(cells * COST.PLASMA_CELL);
      return;
    }
    // chunky
    const b = Math.max(1, n.get<number>('cell'));
    const c0 = n.get<number>('colStart'), cn = n.get<number>('colCount');
    const cw = Math.ceil(w / b), ch = Math.ceil(h / b);
    for (let j = 0; j < ch; j++)
      for (let i = 0; i < cw; i++) {
        const v = plasmaAt(x + i * b + b / 2, y + j * b + b / 2, t, scale);
        n.fx.pf.block(x + i * b, y + j * b, Math.min(b, x + w - (x + i * b)), Math.min(b, y + h - (y + j * b)), c0 + (Math.floor(v * cn * 2) % cn));
      }
    n.fx.pf.uses(c0 + cn - 1, n.node.name);
    api.cpu(cw * ch * COST.PLASMA_CELL + w * ch * Math.max(1, n.fx.planes) * COST.C2P_PIXEL_PLANE);
  },
};
