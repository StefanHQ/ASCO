/* Example projects, built only from the framework's own nodes (everything stays editable). */

import { createBehaviour } from './behaviours';
import { createNode, createTestProject } from './nodes';
import { DEFAULT_SETTINGS, type Ease, type Key, type NodeDoc, type ProjectDoc } from './model';
import type { Json } from './props';

const key = (f: number, v: Json, e: Ease = 'linear', flicker = false): Key => (flicker ? { f, v, e, i: 'flicker' } : { f, v, e });
const hold = (...pairs: [number, Json][]) => pairs.map(([f, v]) => key(f, v, 'hold'));

function obj(type: string, id: string, name: string, props: Record<string, Json>, extra: Partial<NodeDoc> = {}): NodeDoc {
  const n = createNode(type, id, name);
  Object.assign(n.props, props);
  return Object.assign(n, extra);
}

/** A 12-second, three-part demo: copper (sky, bars, stars, bob snake) → copper plasma → rotozoomer,
 *  with a sine scroller and a hardware sprite on top.
 *  Shows layers, keys with easing, Hold keys to sequence parts, behaviours, flicker and asynchronous ticks. */
export function showcase(): ProjectDoc {
  const palette = createNode('palette', 'palette');
  const shades = ['$000', '$FC4', '$102', '$314', '$526', '$838', '$B4A', '$E66', '$F94', '$FD8', '$000', '$000', '$335', '$77A', '$CCF', '$FFF'];
  shades.forEach((c, i) => (palette.props[`col${String(i).padStart(2, '0')}`] = c));
  Object.assign(palette.props, { col17: '$730', col18: '$DA2', col19: '$FF9' }); // sprites 0+1: gold
  // Scroller colour: a slow fade with flicker = smoother than 16 steps per channel.
  palette.tracks.col01 = [key(0, '$FC4', 'linear', true), key(300, '$4CF', 'linear', true), key(599, '$FC4')];

  const display = createNode('display', 'display');
  display.tracks.planes = hold([0, 4], [200, 1], [400, 4]); // part B only needs one plane for the scroller

  const scroller = obj('scroller', 'scroller', 'Sine scroller', {
    text: 'ASCO FRAMEWORK V2 ... COPPER, BLITTER AND BITPLANES IN YOUR BROWSER ... EVERY EFFECT IS A NODE WITH AN A500 COST MODEL ... KEYS, BEHAVIOURS AND TICKS ON EVERY PROPERTY ... GREETINGS TO ALL OCS SCENERS ...        ',
    y: 212, speed: 100, amplitude: 12, wavelength: 200, waveSpeed: 0.6, scale: 2, color: 1, column: '2',
  });
  scroller.behaviours = { amplitude: [{ ...createBehaviour('oscillator', 'amp-breathe'), amplitude: 6, frequency: 0.3 }] };

  // A hardware sprite flies a Lissajous path the whole demo: position at 50 fps, animation at 12.5 (Quarter ticks).
  const coin = obj('sprite', 'coin', 'Coin sprite', { x: 152, y: 96, image: 'coin', animSpeed: 12.5, channel: 0 });
  coin.trackTicks = { frame: 4 };
  coin.behaviours = {
    x: [{ ...createBehaviour('oscillator', 'coin-x'), amplitude: 130, frequency: 0.23 }],
    y: [{ ...createBehaviour('oscillator', 'coin-y'), amplitude: 60, frequency: 0.37, phase: 0.25 }],
  };

  // Part A: a snake of 8 blitter bobs, each 5 frames behind the one before.
  const snake = obj('bob', 'snake', 'Bob snake', { x: 152, y: 44, image: 'ball', size: '16', animSpeed: 10, count: 8, delay: 5, colStart: 5 });
  snake.tracks.visible = hold([0, true], [200, false]);
  snake.behaviours = {
    x: [{ ...createBehaviour('oscillator', 'snake-x'), amplitude: 120, frequency: 0.3 }],
    y: [{ ...createBehaviour('oscillator', 'snake-y'), amplitude: 26, frequency: 0.6 }],
  };

  const roto = obj('roto', 'roto', 'Rotozoomer', {
    visible: false, x: 88, y: 52, w: 144, h: 104, block: '4', spin: 0, zoom: 1.2, texture: 'xor', colStart: 2, colCount: 8,
  }, { ticks: 2 }); // 25 fps: on an A500 the rotozoomer runs at half rate while the scroller stays at 50
  roto.tracks.visible = hold([0, false], [400, true]);
  roto.tracks.angle = [key(400, 0, 'inout'), key(599, 360)];
  roto.behaviours = { zoom: [{ ...createBehaviour('oscillator', 'zoom-pulse'), amplitude: 0.6, frequency: 0.4 }] };

  const stars = obj('stars', 'stars', 'Starfield', { count: 90, speed: 50, layers: 3, colStart: 12, mode: 'horizontal' });
  stars.tracks.visible = hold([0, true], [200, false]); // part C: the wobble takes the stars' budget

  const bars = obj('bars', 'bars', 'Raster bars', { count: 6, y: 110, spread: 70, height: 12, speed: 140, spacing: 28, colorA: '$F40', colorB: '$4AF' });
  bars.tracks.visible = hold([0, true], [200, false]);
  bars.behaviours = { spread: [{ ...createBehaviour('oscillator', 'swing'), amplitude: 30, frequency: 0.2 }] };

  const plasma = obj('plasma', 'plasma', 'Copper plasma', {
    visible: false, technique: 'copper', y: 0, h: 192, cell: 8, speed: 1.6, scale: 1, colorA: '$102', colorB: '$A2C', colorC: '$FE6',
  }, { ticks: 2 });
  plasma.tracks.visible = hold([0, false], [200, true], [400, false]);

  for (const c of [scroller, roto, stars, plasma]) c.parent = 'display';
  const sky = obj('gradient', 'sky', 'Copper sky', { colorA: '$002', colorB: '$C46', steps: 32 });
  sky.tracks.colorB = hold([0, '$C46'], [400, '$36C']);
  // A second gradient ADDED on top of the sky, moving up and down: two controllers, one COLOR00 copper list.
  const glow = obj('gradient', 'glow', 'Sun glow (add)', { blend: 'add', colorA: '$000', colorB: '$420', y: 60, height: 120, steps: 12 });
  glow.behaviours = { y: [{ ...createBehaviour('oscillator', 'glow-y'), amplitude: 50, frequency: 0.15 }] };
  // Part C: the whole playfield wobbles: a sine deformer on BPLCON1 (fine scroll), one copper MOVE per line.
  const wobble = obj('sine', 'wobble', 'Wobble (BPLCON1)', { visible: false, target: 'BPLCON1', amplitude: 7, offset: 7, wavelength: 90, speed: 0.8 });
  wobble.tracks.visible = hold([0, false], [400, true]);
  // A script on the coin: Unity-style component driving its Y from code.
  const bounce = obj('script', 'bounce', 'Bounce script', { code: "// abs(sin) = a bouncing ball\nset('y', 170 - 110 * Math.abs(Math.sin(t * 2.5)));" }, { parent: 'coin' });
  coin.behaviours = { x: coin.behaviours!.x };

  return {
    name: 'ASCO showcase',
    settings: { ...DEFAULT_SETTINGS },
    scenes: [{
      id: 'showcase', name: 'Showcase', length: 600, updateEvery: 1,
      globals: [palette, display],
      controllers: [wobble, bars, glow, sky], // index 0 = top of the stack
      objects: [coin, snake], // index 0 = front
      components: [scroller, roto, stars, plasma, bounce], // attached by `parent`
    }],
  };
}

export const EXAMPLES: Record<string, () => ProjectDoc> = {
  showcase,
  testproject: createTestProject,
};

export const EXAMPLE_LABELS: [string, string][] = [['showcase', 'Showcase (3-part demo)'], ['testproject', 'Testproject (one colour)']];
