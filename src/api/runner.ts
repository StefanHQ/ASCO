/* Runner: owns one virtual Amiga, one program and the output buffers. Headless. */

import { FB_H, FB_W } from '../core/constants';
import { OCS, newStats } from '../core/ocs';
import { budget, warnings, type Budget, type Warning } from '../core/budget';
import { HardwareAPI } from './api';
import type { CostLine, Program } from './program';

/** COLOR00 as a word index into the register file. */
const COLOR_FIRST = 0x180 >> 1;

export interface FrameResult {
  frame: number;
  budget: Budget;
  warnings: Warning[];
  breakdown: CostLine[];
}

export class Runner {
  readonly m = new OCS();
  readonly api = new HardwareAPI(this.m);
  /** 12-bit colour per pixel, FB_W × FB_H. */
  readonly fb = new Uint16Array(FB_W * FB_H);
  /** LAYER id per pixel (what produced it). */
  readonly layers = new Uint8Array(FB_W * FB_H);
  /** Custom registers as the program left them, before the copper changed them during the frame. */
  readonly regs = new Uint16Array(256);
  program: Program | null = null;
  last: FrameResult | null = null;

  /** Reset the machine and run the program's init(). */
  load(p: Program) {
    this.m.reset();
    this.api.cpuR.set(this.m.R);
    this.program = p;
    this.api.charging = false;
    p.init(this.api);
    this.api.charging = true;
  }

  /** Run the program for frame t and render it. Frames can be rendered in any order. */
  render(t: number): FrameResult {
    const m = this.m;
    m.st = newStats();
    m.frame = t;
    // Colours start as the CPU set them: copper changes from another frame never leak in,
    // so every frame renders the same whatever order you scrub in.
    m.R.set(this.api.cpuR.subarray(COLOR_FIRST, COLOR_FIRST + 32), COLOR_FIRST);
    this.api.charging = true;
    this.program?.frame(this.api, t);
    this.regs.set(m.R);
    m.render(this.fb, this.layers);
    const b = budget(m.st);
    this.last = {
      frame: t,
      budget: b,
      warnings: [...warnings(m, b), ...(this.program?.warnings?.(t) ?? [])],
      breakdown: this.program?.breakdown?.() ?? [],
    };
    return this.last;
  }
}
