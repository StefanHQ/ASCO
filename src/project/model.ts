/* Project data: what the user builds. Plain JSON, so it can be saved, diffed and edited by an AGENT.
 * Hierarchy: Project › Scene › Globals › Palette › Color NN › value */

export const FPS = 50; // PAL

export type Ease = 'linear' | 'hold';

/** A keyframe: value v at frame f; e = how to move from this key to the next one. */
export interface Key {
  f: number;
  v: number;
  e: Ease;
}

/** Address of an animatable property, e.g. "palette/0/value". */
export type PropPath = string;

export interface PaletteDoc {
  /** 32 colour registers COLOR00–COLOR31, 12-bit $RGB. Values used when not animated. */
  colors: number[];
}

export interface SceneDoc {
  id: string;
  name: string;
  /** Length in frames (50 per second). */
  length: number;
  /** Scene-level hardware resources shared by everything on screen. */
  globals: { palette: PaletteDoc };
  /** Keyframe tracks by property path. A property with keys is animated. */
  tracks: Record<PropPath, Key[]>;
}

export interface ProjectDoc {
  name: string;
  scenes: SceneDoc[];
}

export const colorPath = (i: number): PropPath => `palette/${i}/value`;

/** Palette from the Copperline editor prototype. */
export const DEFAULT_PALETTE = [
  0x113, 0x000, 0x444, 0x888, 0xccc, 0xfff, 0x400, 0x800, 0xc20, 0xf60, 0xfa0, 0xfe8,
  0x013, 0x036, 0x06a, 0x0af, 0x6df, 0xbff, 0x030, 0x070, 0x3b0, 0x8f4, 0x303, 0x707,
  0xb2b, 0xf6f, 0x430, 0x860, 0xca2, 0xff6, 0x0f8, 0xf08,
];

export function createTestProject(): ProjectDoc {
  return {
    name: 'Testproject',
    scenes: [
      {
        id: 'scene-1',
        name: 'Color anim',
        length: 250,
        globals: { palette: { colors: DEFAULT_PALETTE.slice() } },
        tracks: {},
      },
    ],
  };
}
