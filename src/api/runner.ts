/* Runner: owns one virtual Amiga, one scene and the output buffers. Headless. */

import { FB_H, FB_W } from '../core/constants';
import { OCS, newStats } from '../core/ocs';
import { budget, warnings, type Budget, type Warning } from '../core/budget';
import { SceneAPI } from './api';
import type { ParamValue, Scene, SceneFactory } from './scene';

export interface FrameResult {
  frame: number;
  budget: Budget;
  warnings: Warning[];
}

export class Runner {
  readonly m = new OCS();
  readonly api = new SceneAPI(this.m);
  /** 12-bit colour per pixel, FB_W × FB_H. */
  readonly fb = new Uint16Array(FB_W * FB_H);
  /** LAYER id per pixel (what produced it). */
  readonly layers = new Uint8Array(FB_W * FB_H);
  /** Custom registers as the scene left them, before the copper changed them during the frame. */
  readonly regs = new Uint16Array(256);
  scene: Scene | null = null;
  last: FrameResult | null = null;

  load(factory: SceneFactory) {
    this.m.reset();
    const s = factory();
    this.scene = s;
    this.api.charging = false;
    s.init(this.api);
    this.api.charging = true;
    return s;
  }

  setParam(key: string, value: ParamValue) {
    const s = this.scene;
    if (!s) return;
    s.params[key] = value;
    if (s.onParam) {
      this.api.charging = false;
      s.onParam(this.api, key);
      this.api.charging = true;
    }
  }

  /** Run the scene for one frame and render it. */
  step(): FrameResult {
    const m = this.m;
    m.st = newStats();
    this.api.charging = true;
    this.scene?.frame(this.api, m.frame);
    this.regs.set(m.R);
    m.render(this.fb, this.layers);
    const b = budget(m.st);
    this.last = { frame: m.frame, budget: b, warnings: warnings(m, b) };
    m.frame++;
    return this.last;
  }
}
