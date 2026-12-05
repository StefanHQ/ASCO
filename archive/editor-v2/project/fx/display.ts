import { P } from '../props';
import type { NodeType } from '../types';

/** Display: how many bitplanes the shared playfield uses. The program reads it; the node itself does no work. */
export const DisplayNode: NodeType = {
  type: 'display',
  label: 'Display',
  glyph: '▭',
  kind: 'global',
  desc: 'Bitplanes for the playfield. 0 = copper only (no bitplane DMA).',
  props: [
    P.int('planes', 'Bitplanes', 0, {
      min: 0, max: 5,
      help: '1–5 bitplanes = 2–32 colours for chunky effects, scrollers and stars. Each plane costs 20 DMA slots per line (≈7% of the frame).',
    }),
  ],
  frame() {},
};
