/* Controllers (Cavalry style): global objects that drive registers per line. They blend into the
 * register field in stack order; the sum becomes the copper list. No bitplanes needed. */

import { Color } from '../color';
import { COST } from '../costs';
import { P } from '../props';
import type { NodeType } from '../types';
import { SCREEN_H } from '../frame';
import { BLENDS, COLOR_TARGETS, TARGETS, targetReg, type Blend } from '../regfield';

export const VISIBLE = P.bool('visible', 'Visible', true, { help: 'Key it on and off to sequence demo parts (Hold).' });
export const TARGET_COLOR = P.enum('target', 'Register', 'COLOR00', COLOR_TARGETS, { animatable: false, help: 'Which colour register this controller drives. COLOR00 = background.' });
export const BLEND = (def: Blend) => P.enum('blend', 'Blend', def, BLENDS, { help: 'How it combines with what is below it in the Controllers stack on the same register (per RGB channel for colours).' });

/** Gradient controller: a vertical colour ramp on one colour register, one copper MOVE per band.
 *  Move it (Y), scale it (Height), animate its colours; blend it with other controllers on the same register. */
export const GradientNode: NodeType = {
  type: 'gradient',
  label: 'Gradient',
  glyph: '▤',
  kind: 'controller',
  desc: 'Controller: a vertical colour ramp on one colour register. Move, scale and recolour it; it blends with other controllers on that register.',
  props: [
    VISIBLE,
    TARGET_COLOR,
    BLEND('replace'),
    P.int('y', 'Y', 0, { min: -256, max: 256, unit: 'line', help: 'Top of the ramp. Animate it to move the gradient up and down.' }),
    P.int('height', 'Height', 256, { min: 1, max: 512, unit: 'lines', help: 'Scale: how tall the ramp is.' }),
    P.color('colorA', 'Top colour', '$013'),
    P.color('colorB', 'Bottom colour', '$F84'),
    P.int('steps', 'Bands', 32, { min: 2, max: 128, help: 'Fewer bands = fewer copper MOVEs. 12-bit colour has at most 16 steps per channel anyway.' }),
  ],
  frame(_api, n) {
    if (!n.get<boolean>('visible')) return;
    const reg = targetReg(n.get<string>('target')), mode = n.get<Blend>('blend');
    const A = n.get<Color>('colorA'), B = n.get<Color>('colorB');
    const y = n.get<number>('y'), h = n.get<number>('height'), steps = Math.max(2, n.get<number>('steps'));
    for (let i = 0; i < steps; i++) {
      const a = y + Math.floor((i * h) / steps), b = y + Math.floor(((i + 1) * h) / steps);
      if (b > a) n.fx.field.apply(reg, a, b, A.mix(B, i / (steps - 1)).value, mode);
    }
  },
};

/** Sine deformer: a sine wave down the screen, one value per line, into any register.
 *  On BPLCON1 the bitplanes wobble sideways; on a modulo they stretch; on a colour it adds a shimmer. */
export const SineNode: NodeType = {
  type: 'sine',
  label: 'Sine deformer',
  glyph: '∿',
  kind: 'controller',
  desc: 'Controller: a sine wave down the screen, one copper MOVE per line, into any register. BPLCON1 = wobble, modulo = stretch, colour = shimmer.',
  props: [
    VISIBLE,
    P.enum('target', 'Register', 'BPLCON1', TARGETS, { animatable: false }),
    BLEND('replace'),
    P.int('y', 'Y', 0, { min: -256, max: 256, unit: 'line' }),
    P.int('height', 'Height', 256, { min: 1, max: 512, unit: 'lines' }),
    P.num('amplitude', 'Amplitude', 7, { min: -64, max: 64, step: 0.5, help: 'Scroll pixels, modulo bytes or colour steps.' }),
    P.num('offset', 'Offset', 7, { min: -64, max: 64, step: 0.5, help: 'Added to the wave. BPLCON1 needs 0–15: offset 7 + amplitude 7 swings over the full range.' }),
    P.num('wavelength', 'Wavelength', 64, { min: 2, max: 512, step: 1, unit: 'lines' }),
    P.num('speed', 'Speed', 1, { min: -10, max: 10, step: 0.05, unit: 'waves/s' }),
    P.num('phase', 'Phase', 0, { min: 0, max: 1, step: 0.01 }),
  ],
  moving: (n) => n.get<number>('speed') !== 0,
  frame(api, n) {
    if (!n.get<boolean>('visible')) return;
    const reg = targetReg(n.get<string>('target')), mode = n.get<Blend>('blend');
    const y = n.get<number>('y'), h = n.get<number>('height'), amp = n.get<number>('amplitude'), off = n.get<number>('offset');
    const wl = Math.max(2, n.get<number>('wavelength')), sp = n.get<number>('speed'), ph = n.get<number>('phase');
    const from = Math.max(0, y), to = Math.min(SCREEN_H, y + h);
    for (let l = from; l < to; l++) {
      const v = off + amp * Math.sin(2 * Math.PI * ((l - y) / wl + ph - sp * n.t));
      n.fx.field.apply(reg, l, l + 1, v, mode, 'num');
    }
    api.cpu((to - from) * COST.SINE_LINE);
  },
};

/** Raster bars controller: shaded bars swinging on a sine, on one colour register. */
export const BarsNode: NodeType = {
  type: 'bars',
  label: 'Raster bars',
  glyph: '≡',
  kind: 'controller',
  desc: 'Controller: classic copper bars on a sine path, on one colour register. Cost: one copper MOVE per bar line.',
  props: [
    VISIBLE,
    TARGET_COLOR,
    BLEND('replace'),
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
    const reg = targetReg(n.get<string>('target')), mode = n.get<Blend>('blend');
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
        const l = Math.round(bar.centre - half + k);
        n.fx.field.apply(reg, l, l + 1, c.value, mode);
      }
    }
    api.cpu(count * h * COST.BAR_LINE);
  },
};
