/* V1 use case: the simplest possible effect. Set COLOR00 and see it on screen. */

import type { Scene } from '../api/scene';

export const background = (): Scene => ({
  id: 'background',
  name: 'Background colour',
  desc: 'The smallest Amiga program there is: write a colour to COLOR00 ($DFF180). No bitplanes, no copper list. Use case for the whole pipeline.',
  controls: [
    { type: 'range', id: 'r', label: 'Red', min: 0, max: 15, step: 1 },
    { type: 'range', id: 'g', label: 'Green', min: 0, max: 15, step: 1 },
    { type: 'range', id: 'b', label: 'Blue', min: 0, max: 15, step: 1 },
  ],
  params: { r: 15, g: 0, b: 0 },
  init(api) {
    api.w('DMACON', 0x7fff); // all DMA off: the display just shows COLOR00
  },
  frame(api) {
    const { r, g, b } = this.params as { r: number; g: number; b: number };
    api.w('COLOR00', (r << 8) | (g << 4) | b);
    this.note = `move.w #$0${((r << 8) | (g << 4) | b).toString(16).toUpperCase().padStart(3, '0')},$DFF180`;
  },
});
