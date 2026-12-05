import type { Color } from '../color';
import type { NodeType } from '../types';

const pad2 = (i: number) => String(i).padStart(2, '0');

/** Palette from the Copperline editor prototype. */
export const DEFAULT_PALETTE = [
  '$113', '$000', '$444', '$888', '$CCC', '$FFF', '$400', '$800', '$C20', '$F60', '$FA0', '$FE8',
  '$013', '$036', '$06A', '$0AF', '$6DF', '$BFF', '$030', '$070', '$3B0', '$8F4', '$303', '$707',
  '$B2B', '$F6F', '$430', '$860', '$CA2', '$FF6', '$0F8', '$F08',
];

/** Palette: the 32 colour registers. Static colours are set once; animated ones cost one move.w per tick. */
export const PaletteNode: NodeType = {
  type: 'palette',
  label: 'Palette',
  glyph: '▦',
  kind: 'global',
  desc: 'The 32 colour registers COLOR00–COLOR31.',
  props: DEFAULT_PALETTE.map((d, i) => ({ key: `col${pad2(i)}`, label: `col${pad2(i)}`, type: 'color', default: d, animatable: true, hw: `COLOR${pad2(i)}` })),
  init(api, n) {
    for (let i = 0; i < 32; i++) {
      const p = `col${pad2(i)}`;
      if (!n.animated(p)) api.w(0x180 + i * 2, n.get<Color>(p).value);
    }
  },
  frame(api, n) {
    for (let i = 0; i < 32; i++) {
      const p = `col${pad2(i)}`;
      if (!n.animated(p)) continue;
      const write = () => api.w(0x180 + i * 2, n.get<Color>(p).value); // move.w #$RGB,COLORnn
      if (n.ticks(p)) write();
      else api.uncharged(write);
    }
  },
};
