/* Playfield effects: they draw colour indices into the shared chunky playfield.
 * Each charges what a real A500 would spend (CPU and/or blitter) for its technique. */

import { blitCC, COST } from '../costs';
import { SCREEN_H, SCREEN_W } from '../frame';
import { P } from '../props';
import type { NodeType } from '../types';
import { VISIBLE } from './copperfx';
import { glyphBit } from './font';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const mod = (a: number, n: number) => ((a % n) + n) % n;

// ---------------------------------------------------------------- rotozoomer

const TEX = 64;
const texCache = new Map<string, Float32Array>();
/** Procedural 64×64 textures, values 0…1. */
function texture(kind: string): Float32Array {
  let t = texCache.get(kind);
  if (t) return t;
  t = new Float32Array(TEX * TEX);
  for (let y = 0; y < TEX; y++)
    for (let x = 0; x < TEX; x++) {
      let v: number;
      if (kind === 'xor') v = ((x ^ y) & 63) / 63;
      else if (kind === 'rings') v = (Math.sin(Math.hypot(x - 32, y - 32) * 0.55) + 1) / 2;
      else if (kind === 'bricks') {
        const row = y >> 3, bx = (x + (row & 1) * 8) & 15;
        v = (y & 7) === 0 || bx === 0 ? 0.1 : 0.45 + ((x * 7 + y * 13) % 5) * 0.1;
      } else v = (((x >> 3) + (y >> 3)) & 1) ? 0.85 : 0.2 + (((x & 7) + (y & 7)) / 14) * 0.3; // shaded checker
      t[y * TEX + x] = v;
    }
  texCache.set(kind, t);
  return t;
}

export const RotozoomNode: NodeType = {
  type: 'roto',
  label: 'Rotozoomer',
  glyph: '⟲',
  kind: 'component',
  attachTo: ['display'],
  desc: 'Rotating, zooming texture. Chunky pixels + C2P: low block sizes are very expensive on a 68000.',
  props: [
    VISIBLE,
    P.int('x', 'X', 64, { min: 0, max: 319, unit: 'px' }),
    P.int('y', 'Y', 64, { min: 0, max: 255, unit: 'px' }),
    P.int('w', 'Width', 192, { min: 8, max: 320, unit: 'px' }),
    P.int('h', 'Height', 128, { min: 8, max: 256, unit: 'px' }),
    P.enum('block', 'Block size', '4', [['1', '1×1'], ['2', '2×2'], ['4', '4×4'], ['8', '8×8']], { help: 'Chunky pixel size. 1×1 is far beyond an A500.' }),
    P.num('angle', 'Angle', 0, { min: -3600, max: 3600, step: 1, unit: '°' }),
    P.num('spin', 'Spin', 45, { min: -720, max: 720, step: 1, unit: '°/s' }),
    P.num('zoom', 'Zoom', 1, { min: 0.1, max: 8, step: 0.01 }),
    P.num('cx', 'Texture X', 0, { min: -512, max: 512, step: 1, unit: 'px' }),
    P.num('cy', 'Texture Y', 0, { min: -512, max: 512, step: 1, unit: 'px' }),
    P.enum('texture', 'Texture', 'checker', [['checker', 'Checker'], ['xor', 'XOR'], ['rings', 'Rings'], ['bricks', 'Bricks']]),
    P.int('colStart', 'Colours from', 1, { min: 1, max: 31 }),
    P.int('colCount', 'Colours', 8, { min: 2, max: 31 }),
  ],
  moving: (n) => n.get<number>('spin') !== 0,
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const x = n.get<number>('x'), y = n.get<number>('y'), w = n.get<number>('w'), h = n.get<number>('h');
    const b = Number(n.get<string>('block')) || 4;
    const ang = ((n.get<number>('angle') + n.get<number>('spin') * n.t) * Math.PI) / 180;
    const zoom = Math.max(0.01, n.get<number>('zoom'));
    const cx = n.get<number>('cx'), cy = n.get<number>('cy');
    const c0 = n.get<number>('colStart'), cn = n.get<number>('colCount');
    const tex = texture(n.get<string>('texture'));
    const ca = Math.cos(ang) / zoom, sa = Math.sin(ang) / zoom;
    const mx = x + w / 2, my = y + h / 2;
    const cw = Math.ceil(w / b), ch = Math.ceil(h / b);
    for (let j = 0; j < ch; j++)
      for (let i = 0; i < cw; i++) {
        const sx = x + i * b + b / 2 - mx, sy = y + j * b + b / 2 - my;
        const u = mod(Math.floor(sx * ca - sy * sa + cx), TEX), v = mod(Math.floor(sx * sa + sy * ca + cy), TEX);
        n.fx.pf.block(x + i * b, y + j * b, Math.min(b, x + w - (x + i * b)), Math.min(b, y + h - (y + j * b)), c0 + Math.min(cn - 1, Math.floor(tex[v * TEX + u] * cn)));
      }
    n.fx.pf.uses(c0 + cn - 1, n.node.name);
    api.cpu(cw * ch * COST.ROTO_PIXEL + w * ch * Math.max(1, n.fx.planes) * COST.C2P_PIXEL_PLANE);
  },
};

// ---------------------------------------------------------------- sine scroller

export const ScrollerNode: NodeType = {
  type: 'scroller',
  label: 'Sine scroller',
  glyph: '∿',
  kind: 'component',
  attachTo: ['display'],
  desc: 'Scroll text bent by a sine wave. Blitter scrolls the buffer, then one blit per sine column.',
  props: [
    VISIBLE,
    P.text('text', 'Text', 'ASCO ... AMIGA CREATOR STUDIO ... GREETINGS TO ALL OCS SCENERS ...      '),
    P.int('y', 'Y', 200, { min: 0, max: 255, unit: 'px' }),
    P.num('speed', 'Speed', 90, { min: -400, max: 400, step: 1, unit: 'px/s' }),
    P.num('amplitude', 'Wave height', 14, { min: 0, max: 100, step: 1, unit: 'px' }),
    P.num('wavelength', 'Wave length', 180, { min: 8, max: 640, step: 1, unit: 'px' }),
    P.num('waveSpeed', 'Wave speed', 0.6, { min: -4, max: 4, step: 0.05, unit: 'Hz' }),
    P.int('scale', 'Pixel size', 2, { min: 1, max: 4 }),
    P.int('color', 'Colour', 15, { min: 1, max: 31 }),
    P.enum('column', 'Sine column', '2', [['1', '1 px'], ['2', '2 px'], ['4', '4 px'], ['8', '8 px'], ['16', '16 px']], {
      help: 'Width of each blitted sine column. Narrow = smoother wave, many more blits.',
    }),
  ],
  moving: (n) => n.get<number>('speed') !== 0 || n.get<number>('waveSpeed') !== 0,
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const text = (n.get<string>('text') || ' ').toUpperCase();
    const s = Math.max(1, n.get<number>('scale')), adv = 6 * s, gh = 7 * s;
    const y0 = n.get<number>('y'), amp = n.get<number>('amplitude'), wl = Math.max(1, n.get<number>('wavelength'));
    const col = Math.max(1, Number(n.get<string>('column')) || 2), colour = n.get<number>('color');
    const tw = text.length * adv, span = tw + SCREEN_W;
    // Text starts at the left edge at t = 0, scrolls left, and wraps back in from the right.
    const sx = mod(-n.get<number>('speed') * n.t + tw, span) - tw, wph = n.get<number>('waveSpeed') * n.t * Math.PI * 2;
    for (let X = 0; X < SCREEN_W; X++) {
      const tx = X - sx;
      if (tx < 0 || tx >= tw) continue;
      const ci = Math.floor(tx / adv), gx = Math.floor((tx % adv) / s);
      const cxw = Math.floor(X / col) * col;
      const yo = Math.round(amp * Math.sin((cxw / wl) * Math.PI * 2 + wph));
      for (let r = 0; r < gh; r++) if (glyphBit(text[ci], gx, Math.floor(r / s))) n.fx.pf.set(X, y0 + yo + r, colour);
    }
    n.fx.pf.uses(colour, n.node.name);
    // Blitter: shift the 1-plane scroll buffer (A→D), then one masked blit per sine column (A,B,C,D).
    const cols = Math.ceil(SCREEN_W / col);
    api.blitCost(blitCC(22 * gh, 2) + COST.BLIT_START_CC + cols * (blitCC(gh, 4) + COST.BLIT_START_CC));
    api.cpu((cols + 1) * COST.BLIT_SETUP + COST.SCROLL_GLYPH);
  },
};

// ---------------------------------------------------------------- starfield

function rnd(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
}

export const StarsNode: NodeType = {
  type: 'stars',
  label: 'Starfield',
  glyph: '✦',
  kind: 'component',
  attachTo: ['display'],
  desc: 'Parallax or zooming stars plotted by the CPU into the playfield.',
  props: [
    VISIBLE,
    P.enum('mode', 'Mode', 'horizontal', [['horizontal', 'Horizontal'], ['vertical', 'Vertical'], ['zoom', '3D zoom']]),
    P.int('count', 'Stars', 120, { min: 1, max: 600 }),
    P.num('speed', 'Speed', 60, { min: -400, max: 400, step: 1, unit: 'px/s' }),
    P.int('layers', 'Layers', 3, { min: 1, max: 4, help: 'Parallax layers; layer n uses colour from + n.' }),
    P.int('colStart', 'Colours from', 12, { min: 1, max: 31 }),
    P.int('seed', 'Seed', 1, { min: 1, max: 9999, animatable: false }),
  ],
  moving: (n) => n.get<number>('speed') !== 0,
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const count = n.get<number>('count'), speed = n.get<number>('speed'), layers = clamp(n.get<number>('layers'), 1, 4);
    const c0 = n.get<number>('colStart'), mode = n.get<string>('mode'), t = n.t;
    const r = rnd(n.get<number>('seed') * 7919);
    for (let k = 0; k < count; k++) {
      const x0 = r() * SCREEN_W, y0 = r() * SCREEN_H, z0 = r(), layer = k % layers;
      if (mode === 'zoom') {
        const z = 1 - mod(z0 + (speed / 400) * t, 1); // 1 far … 0 near
        if (z < 0.02) continue;
        const px = 160 + ((x0 - 160) * 0.35) / z, py = 128 + ((y0 - 128) * 0.35) / z;
        const c = c0 + Math.min(layers - 1, Math.floor((1 - z) * layers));
        n.fx.pf.set(Math.round(px), Math.round(py), c);
        if (z < 0.25) n.fx.pf.set(Math.round(px) + 1, Math.round(py), c);
      } else {
        const v = (speed * t * (layer + 1)) / layers;
        const px = mode === 'vertical' ? x0 : mod(x0 - v, SCREEN_W), py = mode === 'vertical' ? mod(y0 + v, SCREEN_H) : y0;
        n.fx.pf.set(Math.floor(px), Math.floor(py), c0 + layer);
      }
    }
    n.fx.pf.uses(c0 + layers - 1, n.node.name);
    api.cpu(count * (mode === 'zoom' ? COST.STAR_ZOOM : COST.STAR_2D));
  },
};
