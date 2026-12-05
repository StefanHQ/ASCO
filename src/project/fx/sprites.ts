/* Objects that move: hardware sprites and blitter objects (bobs).
 *  Sprite: 16 px wide, 3 colours + transparent, 8 channels. Sprite DMA has its own slots,
 *          so a moving sprite costs the CPU two control words and a pointer per frame.
 *  Bob:    any size and colour count, blitted into the bitplanes (cookie-cut, then erased).
 *          Cost grows with size × bitplanes × count: the classic "how many bobs per frame". */

import { HardwareAPI } from '../../api/api';
import { blitCC, COST } from '../costs';
import { FPS } from '../model';
import { P } from '../props';
import type { NodeContext, NodeType } from '../types';
import { VISIBLE } from './copperfx';

/** Animation frames per image. */
export const ANIM_FRAMES = 8;
const IMAGES: [string, string][] = [['ball', 'Striped ball'], ['coin', 'Spinning coin']];
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Light 0…1 per pixel (−1 = transparent) for one frame of a procedural, looping animation. */
function shape(kind: string, size: number, k: number): Float32Array {
  const out = new Float32Array(size * size).fill(-1);
  const r = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - r) / r, dy = (y + 0.5 - r) / r;
      let v: number;
      if (kind === 'coin') {
        // Width follows |cos| of the turn: 8 frames = half a turn, which looks like a full one.
        const c = Math.max(0.14, Math.abs(Math.cos((Math.PI * k) / ANIM_FRAMES)));
        const ex = dx / c, d2 = ex * ex + dy * dy;
        if (d2 > 1) continue;
        if (c < 0.3) v = 0.45; // edge-on
        else if (d2 > 0.72) v = 0.2; // rim
        else v = Math.abs(ex * 0.8 + dy * 0.6 + 0.25) < 0.16 ? 0.97 : 0.62 - 0.22 * dy; // face + shine
      } else {
        // Shaded ball, light from the top left, with stripes that turn.
        const d2 = dx * dx + dy * dy;
        if (d2 > 1) continue;
        const nz = Math.sqrt(1 - d2);
        const lam = Math.max(0, -0.5 * dx - 0.6 * dy + 0.62 * nz);
        const band = Math.sin(Math.atan2(dx, nz) * 3 - (k / ANIM_FRAMES) * Math.PI * 2) > 0;
        v = lam > 0.95 && band ? 1 : 0.1 + 0.9 * lam * (band ? 1 : 0.5);
      }
      out[y * size + x] = v;
    }
  return out;
}

const cache = new Map<string, Uint8Array[]>();
/** The animation as colour levels 1…levels per pixel (0 = transparent). */
export function shapeFrames(kind: string, size: number, levels: number): Uint8Array[] {
  const id = `${kind}:${size}:${levels}`;
  let frames = cache.get(id);
  if (frames) return frames;
  frames = [];
  for (let k = 0; k < ANIM_FRAMES; k++) {
    const light = shape(kind, size, k), img = new Uint8Array(size * size);
    for (let i = 0; i < light.length; i++) img[i] = light[i] < 0 ? 0 : 1 + Math.min(levels - 1, Math.floor(light[i] * levels));
    frames.push(img);
  }
  cache.set(id, frames);
  return frames;
}

/** Frame shown: start frame + speed × time. Time follows the Frame track's own ticks,
 *  so a sprite can animate at 12.5 fps (Quarter) while it moves at 50 fps. */
function animIndex(n: NodeContext, time = n.propTime('frame')): number {
  return mod(Math.floor(n.get<number>('frame') + n.get<number>('animSpeed') * time), ANIM_FRAMES);
}

const IMAGE = P.enum('image', 'Image', 'ball', IMAGES, { animatable: false });
const FRAME = P.int('frame', 'Frame', 0, {
  min: 0, max: ANIM_FRAMES - 1,
  help: 'Start frame of the animation. Put this track on Quarter ticks (right-click) to animate at 12.5 fps while X / Y move at 50.',
});
const SPEED = P.num('animSpeed', 'Anim speed', 12.5, { min: -50, max: 50, step: 0.5, unit: 'fps', help: 'Animation frames per second. 0 = still.' });

// ---------------------------------------------------------------- hardware sprite

const SPR_H = 16;
/** One frame in chip RAM: POS, CTL, 16 lines × (A, B), end (0, 0). */
const SPR_BLOCK = 4 + SPR_H * 4 + 4;

export const SpriteNode: NodeType = {
  type: 'sprite',
  label: 'Sprite',
  glyph: '◈',
  kind: 'object',
  desc: 'Hardware sprite: 16 px wide, 3 colours, 8 channels. Sprite DMA has its own slots, so moving one costs the CPU almost nothing.',
  props: [
    VISIBLE,
    P.int('x', 'X', 152, { min: -16, max: 336, unit: 'px' }),
    P.int('y', 'Y', 120, { min: -16, max: 272, unit: 'px' }),
    IMAGE,
    FRAME,
    SPEED,
    P.int('channel', 'Channel', 0, {
      min: 0, max: 31,
      help: 'Hardware sprite 0–7. Colour group by pair: 0+1 → COLOR17–19, 2+3 → 21–23, 4+5 → 25–27, 6+7 → 29–31. 8–31 are virtual (god mode, flagged).',
    }),
    P.enum('priority', 'Priority', 'front', [['front', 'In front of playfield'], ['behind', 'Behind playfield']], {
      help: 'BPLCON2 playfield priority for this sprite pair (PF2P). Behind = bitplane pixels ≠ 0 cover the sprite.',
    }),
  ],
  init(api, n) {
    // All frames live in chip RAM; each frame only POS/CTL and the pointer change.
    const frames = shapeFrames(n.get<string>('image'), 16, 3);
    const addr = api.alloc(`sprite: ${n.node.name}`, SPR_BLOCK * ANIM_FRAMES);
    n.state.addr = addr;
    frames.forEach((img, k) => {
      const b = addr + k * SPR_BLOCK;
      api.poke(b, 0); api.poke(b + 2, 0);
      for (let y = 0; y < SPR_H; y++) {
        let a = 0, bb = 0;
        for (let x = 0; x < 16; x++) {
          const c = img[y * 16 + x];
          a |= (c & 1) << (15 - x);
          bb |= ((c >> 1) & 1) << (15 - x);
        }
        api.poke(b + 4 + y * 4, a);
        api.poke(b + 6 + y * 4, bb);
      }
      api.poke(b + 4 + SPR_H * 4, 0); api.poke(b + 6 + SPR_H * 4, 0);
    });
  },
  frame(api, n) {
    const addr = n.state.addr as number | undefined;
    if (!n.get<boolean>('visible') || addr === undefined) return;
    const ch = n.get<number>('channel');
    const other = n.fx.sprites.get(ch);
    if (other) n.fx.warn(`sprite-shared-${ch}`, `${other} and ${n.node.name} both use sprite ${ch}: only one shows. Give each its own Channel.`);
    n.fx.sprites.set(ch, n.node.name);
    const b = addr + animIndex(n) * SPR_BLOCK;
    const [pos, ctl] = HardwareAPI.sprCtl(Math.round(n.get<number>('x')), Math.round(n.get<number>('y')), SPR_H);
    api.poke(b, pos);
    api.poke(b + 2, ctl);
    api.spritePtr(ch, b);
    if (n.get<string>('priority') === 'behind') n.fx.spritesBehind.add(ch >> 1);
  },
  moving: (n) => n.get<number>('animSpeed') !== 0,
};

/** Blitter minterms a bob can use. channels = DMA channels the blit reads/writes. */
const MINTERMS: Record<string, { label: string; channels: number; con0: number }> = {
  cookie: { label: 'Cookie-cut (A mask, B image, C background → D)', channels: 4, con0: 0x0fca },
  or: { label: 'OR (B | C → D)', channels: 3, con0: 0x0dfc },
  xor: { label: 'XOR (B ^ C → D)', channels: 3, con0: 0x0d3c },
  copy: { label: 'Copy (B → D, no transparency)', channels: 2, con0: 0x09f0 },
};

// ---------------------------------------------------------------- bobs

export const BobNode: NodeType = {
  type: 'bob',
  label: 'Bobs',
  glyph: '●',
  kind: 'object',
  desc: 'Blitter objects, drawn into the bitplanes with a cookie-cut blit and erased the next frame. Any size and colours, but every bob costs blitter time: size × bitplanes × count.',
  props: [
    VISIBLE,
    P.int('x', 'X', 144, { min: -64, max: 384, unit: 'px' }),
    P.int('y', 'Y', 112, { min: -64, max: 320, unit: 'px' }),
    IMAGE,
    P.enum('size', 'Size', '16', [['16', '16 × 16'], ['32', '32 × 32']]),
    FRAME,
    SPEED,
    P.int('count', 'Count', 1, { min: 1, max: 64, help: 'Copies that follow the same path, each Delay frames behind the one before (a bob snake).' }),
    P.int('delay', 'Delay', 4, { min: 0, max: 50, unit: 'frames' }),
    P.int('colStart', 'Colours from', 4, { min: 1, max: 28, help: 'Uses 4 shades: this colour and the 3 after it.' }),
    P.enum('minterm', 'Blit', 'cookie', Object.entries(MINTERMS).map(([k, v]) => [k, v.label] as [string, string]), {
      help: 'The blitter logic function (BLTCON0 minterm). Fewer channels = cheaper: copy 2, OR / XOR 3, cookie-cut 4 cc per word.',
    }),
    P.enum('planes', 'Bitplanes', 'all', [['all', 'All'], ['low', 'Planes 1–2 only'], ['high', 'Planes 3–4 only']], {
      help: 'Which bitplanes the bob is blitted into. Fewer planes = cheaper, and the other planes show through (fake transparency / dual-playfield-ish).',
    }),
  ],
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const size = Number(n.get<string>('size'));
    const mt = MINTERMS[n.get<string>('minterm')] ?? MINTERMS.cookie, planeSel = n.get<string>('planes');
    const planeMask = planeSel === 'low' ? 0b11 : planeSel === 'high' ? 0b1100 : 0xff;
    const nPlanes = planeSel === 'all' ? Math.max(1, n.fx.planes) : 2;
    const frames = shapeFrames(n.get<string>('image'), size, 4);
    const count = n.get<number>('count'), delay = n.get<number>('delay'), c0 = n.get<number>('colStart');
    const pf = n.fx.pf, t = n.propTime('frame');
    for (let i = count - 1; i >= 0; i--) {
      // Copy i is where the head was i × delay frames ago. Drawn tail first, so the head is on top.
      const f = n.f - i * delay;
      const x = Math.round(n.at<number>('x', f)), y = Math.round(n.at<number>('y', f));
      const img = frames[animIndex(n, t - (i * delay) / FPS)];
      for (let py = 0; py < size; py++)
        for (let px = 0; px < size; px++) {
          const c = img[py * size + px], sx = x + px, sy = y + py;
          const v = c ? (c0 + c - 1) & planeMask : 0;
          const bg = pf.get(sx, sy);
          // What the minterm does to the bits in the planes we blit into; other planes keep the background.
          const keep = bg & ~planeMask, cur = bg & planeMask;
          const out = n.node.props.minterm === 'copy' ? v : !c ? cur : n.node.props.minterm === 'or' ? cur | v : n.node.props.minterm === 'xor' ? cur ^ v : v;
          pf.set(sx, sy, keep | out);
        }
    }
    pf.uses((c0 + 3) & planeMask, n.node.name);
    // Per bob: the blit (minterm channels) + erase (D only); size/16 + 1 words per line for shifting.
    const words = (size / 16 + 1) * size * nPlanes;
    api.blitCost(count * (blitCC(words, mt.channels) + blitCC(words, 1)));
    api.cpu(count * 2 * COST.BLIT_SETUP);
  },
  moving: (n) => n.get<number>('animSpeed') !== 0,
};
