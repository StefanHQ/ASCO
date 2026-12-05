/* Scene API ("HAL"): what an effect calls. Each call maps 1:1 to real 68000 code,
 * and charges a rough 68000 cycle cost to the frame (the CPU part of the budget). */

import { OCS } from '../core/ocs';
import { regOff, type RegRef } from '../core/regs';
import { toAmigaColor } from '../core/color';

/** Rough 68000 cycle costs for the instruction each call stands for. */
export const CPU_COST = {
  moveW: 12, // move.w #x,REG(a6)
  moveL: 24, // move.l #x,REG(a6)  (pointer pair)
  poke: 8, // move.w dn,(an)+
} as const;

export interface BlitOptions {
  con0: number;
  con1?: number;
  afwm?: number;
  alwm?: number;
  a?: number; b?: number; c?: number; d?: number;
  amod?: number; bmod?: number; cmod?: number; dmod?: number;
  adat?: number; bdat?: number; cdat?: number;
  /** Width in words, height in lines. */
  w: number;
  h: number;
}

export interface CopperList {
  readonly addr: number;
  /** Write a MOVE; returns the address of its data word, so you can poke new values per frame. */
  move(reg: RegRef, val: number): number;
  /** WAIT for beam line v (0–311) at h. Crossing line 255 inserts the standard $FFDF wait. */
  wait(v: number, h?: number): void;
  end(): void;
  reset(): void;
  readonly len: number;
}

export interface ScreenSetup {
  ddfs?: number;
  ddfe?: number;
  mod1?: number;
  mod2?: number;
  con2?: number;
}

export class HardwareAPI {
  /** False while a scene runs init(): setup work is not charged to the frame budget. */
  charging = true;
  /** Registers as the CPU last wrote them (the copper's changes are not in here).
   *  The copper list starts from these, and colours are reset to them every frame. */
  readonly cpuR = new Uint16Array(256);

  constructor(readonly m: OCS) {}

  // ---------- registers ----------
  w(reg: RegRef, val: number) {
    if (this.charging) this.m.st.cpu += CPU_COST.moveW;
    const off = regOff(reg);
    this.m.w(off, val);
    this.cpuR[off >> 1] = this.m.R[off >> 1];
  }
  setPtr(reg: RegRef, addr: number) {
    if (this.charging) this.m.st.cpu += CPU_COST.moveL;
    this.m.setPtr(regOff(reg), addr);
  }
  /** Set a palette entry (0–31) from '#F00', '#ff0000' or $F00. */
  color(index: number, c: string | number) {
    this.w(0x180 + (index & 31) * 2, toAmigaColor(c));
  }

  // ---------- memory ----------
  poke(addr: number, val: number) {
    if (this.charging) this.m.st.cpu += CPU_COST.poke;
    this.m.wr(addr, val);
  }
  peek(addr: number) {
    return this.m.rd(addr);
  }
  alloc(name: string, bytes: number) {
    return this.m.alloc(name, bytes);
  }
  /** Run fn without charging the budget: e.g. re-applying a register that on real hardware just keeps its value. */
  uncharged(fn: () => void) {
    const c = this.charging;
    this.charging = false;
    try { fn(); } finally { this.charging = c; }
  }

  /** Charge blitter time for work the simulator does in software (colour clocks). */
  blitCost(cc: number) {
    if (!this.charging || cc <= 0) return;
    this.m.st.blitCC += cc;
    this.m.st.blits++;
  }

  /** Charge CPU work that has no register side effect (maths, table lookups). In 68000 cycles. */
  cpu(cycles: number) {
    if (this.charging) this.m.st.cpu += cycles;
  }

  // ---------- sprites ----------
  /** Point sprite channel n at sprite data. Channels 8–31 are virtual (god mode). */
  spritePtr(n: number, addr: number) {
    if (n < 8) this.setPtr(0x120 + n * 4, addr);
    else {
      if (this.charging) this.m.st.cpu += CPU_COST.moveL;
      this.m.ext[n] = addr;
    }
  }
  /** Screen-relative x,y and height → sprite POS/CTL control words. */
  static sprCtl(x: number, y: number, h: number): [number, number] {
    const hs = x + 0x80, vs = y + 0x2c, ve = vs + h;
    const pos = ((vs & 0xff) << 8) | ((hs >> 1) & 0xff);
    const ctl = ((ve & 0xff) << 8) | (((vs >> 8) & 1) << 2) | (((ve >> 8) & 1) << 1) | (hs & 1);
    return [pos, ctl];
  }

  // ---------- blitter ----------
  blit(o: BlitOptions) {
    this.w('BLTCON0', o.con0);
    this.w('BLTCON1', o.con1 ?? 0);
    this.w('BLTAFWM', o.afwm ?? 0xffff);
    this.w('BLTALWM', o.alwm ?? 0xffff);
    if (o.a !== undefined) { this.setPtr('BLTAPTH', o.a); this.w('BLTAMOD', (o.amod ?? 0) & 0xffff); }
    if (o.b !== undefined) { this.setPtr('BLTBPTH', o.b); this.w('BLTBMOD', (o.bmod ?? 0) & 0xffff); }
    if (o.c !== undefined) { this.setPtr('BLTCPTH', o.c); this.w('BLTCMOD', (o.cmod ?? 0) & 0xffff); }
    if (o.d !== undefined) { this.setPtr('BLTDPTH', o.d); this.w('BLTDMOD', (o.dmod ?? 0) & 0xffff); }
    if (o.adat !== undefined) this.w('BLTADAT', o.adat);
    if (o.bdat !== undefined) this.w('BLTBDAT', o.bdat);
    if (o.cdat !== undefined) this.w('BLTCDAT', o.cdat);
    this.w('BLTSIZE', ((o.h & 0x3ff) << 6) | (o.w & 0x3f));
  }

  // ---------- copper ----------
  copper(name: string, maxInstr = 4096): CopperList {
    const m = this.m;
    const base = m.alloc(name, maxInstr * 4);
    let p = base, crossed = false;
    const put = (a: number, b: number) => { m.wr(p, a); m.wr(p + 2, b); p += 4; };
    return {
      addr: base,
      move(reg, val) {
        put(regOff(reg), val & 0xffff);
        return p - 2;
      },
      wait(v, h = 0x07) {
        if (v >= 256 && !crossed) {
          // Wait for end of line 255, then 2 NOOPs so the next WAIT is fetched on line 256.
          put(0xffdf, 0xfffe);
          put(0x1fe, 0);
          put(0x1fe, 0);
          crossed = true;
        }
        put(((v & 0xff) << 8) | (h & 0xfe) | 1, 0xfffe);
      },
      end() {
        put(0xffff, 0xfffe);
      },
      reset() {
        p = base;
        crossed = false;
      },
      get len() {
        return (p - base) >> 2;
      },
    };
  }

  // ---------- display ----------
  /** Standard PAL lowres screen: window $2C81–$2CC1, fetch $38–$D0, all DMA on. */
  screen(bplcon0: number, { ddfs = 0x38, ddfe = 0xd0, mod1 = 0, mod2 = 0, con2 = 0x24 }: ScreenSetup = {}) {
    this.w('DIWSTRT', 0x2c81);
    this.w('DIWSTOP', 0x2cc1);
    this.w('DDFSTRT', ddfs);
    this.w('DDFSTOP', ddfe);
    this.w('BPLCON0', bplcon0);
    this.w('BPLCON1', 0);
    this.w('BPLCON2', con2);
    this.w('BPL1MOD', mod1 & 0xffff);
    this.w('BPL2MOD', mod2 & 0xffff);
    this.w('DMACON', 0x83e0); // SET | DMAEN | BPLEN | COPEN | BLTEN | SPREN
  }

  // ---------- asset conversion (done offline on a real project: never charged) ----------
  /** Chunky pixels (one colour index per byte) → bitplanes at dst. */
  planar(ch: Uint8Array, w: number, h: number, np: number, dst: number, interleaved = false) {
    const m = this.m, bpr = w >> 3;
    for (let p = 0; p < np; p++)
      for (let y = 0; y < h; y++) {
        const row = interleaved ? dst + (y * np + p) * bpr : dst + p * bpr * h + y * bpr;
        for (let xw = 0; xw < w >> 4; xw++) {
          let word = 0;
          const o = y * w + xw * 16;
          for (let b = 0; b < 16; b++) word = (word << 1) | ((ch[o + b] >> p) & 1);
          m.wr(row + xw * 2, word);
        }
      }
  }
}
