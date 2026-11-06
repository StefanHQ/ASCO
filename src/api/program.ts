import type { HardwareAPI } from './api';
import type { Warning } from '../core/budget';

/** Something that runs on the virtual Amiga.
 *  frame() must compute everything from t, so any frame can be rendered in any order (timeline scrubbing). */
export interface Program {
  /** One-off setup: allocate memory, set static registers. Not charged to the frame budget. */
  init(api: HardwareAPI): void;
  /** Runs at the start of frame t (like a vertical blank handler). Charged to the budget. */
  frame(api: HardwareAPI, t: number): void;
  /** Problems the program knows about that the hardware can't see (e.g. flicker below 50 fps). */
  warnings?(t: number): Warning[];
  /** Who spent what in the last frame (per node). */
  breakdown?(): CostLine[];
}

/** One line of the per-node budget: CPU in 68000 cycles, the rest in colour clocks. */
export interface CostLine {
  id: string;
  name: string;
  glyph: string;
  cpu: number;
  blit: number;
  copper: number;
  /** Bitplane / sprite DMA owned by this node. */
  dma: number;
}
