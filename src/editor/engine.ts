/* Editor-side engine: owns the Runner, the 50 Hz loop and the canvases.
 * Canvases are drawn here directly (not through React), like a custom-painted widget. */

import { Runner } from '../api/runner';
import type { ParamValue, Scene } from '../api/scene';
import { SCENES } from '../scenes';
import { FB_H, FB_W, V0 } from '../core/constants';
import { RGBA_LUT } from '../core/color';

const FRAME_MS = 20; // PAL 50 Hz

class Engine {
  readonly runner = new Runner();
  playing = true;
  /** Called after frames so React panels can refresh (throttled). */
  onInfo: () => void = () => {};

  private screen: { ctx: CanvasRenderingContext2D; img: ImageData; px: Uint32Array } | null = null;
  private strip: { ctx: CanvasRenderingContext2D; img: ImageData; px: Uint32Array } | null = null;
  private acc = 0;
  private lastT = 0;
  private started = false;

  get scene(): Scene | null {
    return this.runner.scene;
  }

  load(index: number) {
    this.runner.load(SCENES[index]);
    this.step();
  }

  setParam(key: string, value: ParamValue) {
    this.runner.setParam(key, value);
    if (!this.playing) this.step();
  }

  setCopSpeed(v: number) {
    this.runner.m.opts.copSpeed = v;
    if (!this.playing) this.step();
  }

  step() {
    this.runner.step();
    this.draw();
    if (!this.playing || this.runner.m.frame % 6 === 0) this.onInfo();
  }

  attachScreen(c: HTMLCanvasElement | null) {
    this.screen = c ? mk(c, FB_W, FB_H) : null;
    this.draw();
  }
  attachStrip(c: HTMLCanvasElement | null) {
    this.strip = c ? mk(c, 1, FB_H) : null;
    this.draw();
  }

  draw() {
    const r = this.runner;
    if (this.screen) {
      const { ctx, img, px } = this.screen;
      for (let i = 0; i < r.fb.length; i++) px[i] = RGBA_LUT[r.fb[i]];
      ctx.putImageData(img, 0, 0);
    }
    if (this.strip) {
      const { ctx, img, px } = this.strip;
      const load = r.m.st.lineLoad;
      for (let y = 0; y < FB_H; y++) px[y] = loadColor(load[V0 + y]);
      ctx.putImageData(img, 0, 0);
    }
  }

  start() {
    if (this.started) return;
    this.started = true;
    const tick = (t: number) => {
      if (!this.lastT) this.lastT = t;
      this.acc = Math.min(this.acc + (t - this.lastT), 60);
      this.lastT = t;
      if (this.playing && this.runner.scene && this.acc >= FRAME_MS) {
        this.acc -= FRAME_MS;
        this.step();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}

function mk(c: HTMLCanvasElement, w: number, h: number) {
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  return { ctx, img, px: new Uint32Array(img.data.buffer) };
}

/** DMA load per line: green → amber at 60% → red over 100%. */
function loadColor(l: number) {
  const t = Math.min(Math.max(l, 0), 1.2);
  let r: number, g: number, b: number;
  if (t < 0.6) { r = 40 + t * 200; g = 150; b = 90; }
  else if (t < 1) { r = 230; g = 180 - (t - 0.6) * 250; b = 60; }
  else { r = 232; g = 70; b = 60; }
  return (0xff000000 | (b << 16) | ((g | 0) << 8) | (r | 0)) >>> 0;
}

export const engine = new Engine();
