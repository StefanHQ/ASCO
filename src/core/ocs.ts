/* Virtual OCS chip core.
 * Beam-accurate per scanline, not cycle-exact. Headless: no DOM.
 * Output: 12-bit colour framebuffer + per-pixel layer ids + per-frame stats. */

import { CHIP_MAX, FB_H, FB_W, H0, LINES, LINE_CC, SYS_PER_LINE, V0 } from './constants';
import { R_, s16 } from './regs';

/** What produced each visible pixel. Lets the editor answer "what is under the cursor?" */
export const LAYER = {
  BORDER: 0, // outside the display window
  BACKGROUND: 1, // COLOR00 inside the window
  PLAYFIELD: 2, // single playfield (normal / EHB / HAM)
  PF1: 3, // dual playfield, playfield 1 (odd planes)
  PF2: 4, // dual playfield, playfield 2 (even planes)
  SPRITE0: 16, // 16 + channel (0..31)
} as const;

export interface FrameStats {
  cpu: number; // estimated 68000 cycles charged by the scene API
  blitCC: number; // blitter colour clocks
  blits: number;
  copInstr: number; // copper instructions executed
  copLineMax: number; // most instructions on one line
  copOverflow: number; // lines whose copper work spilled into the next line
  copRunaway: number; // copper list with no end
  bpl: number; // bitplane DMA slots
  spr: number; // sprite DMA slots
  lineLoad: Float32Array; // DMA load per beam line, 1.0 = full line
  copLine: Uint16Array; // copper instructions per beam line
  danger: number; // copper writes below $040
  lineMode: number; // blitter line-mode requests (not simulated yet)
  virtSpr: number; // highest sprite channel used + 1 (>8 = virtual)
  maxPlanes: number;
  hires: number;
  blitOff: number; // blits started with blitter DMA off
}

export function newStats(): FrameStats {
  return {
    cpu: 0, blitCC: 0, blits: 0, copInstr: 0, copLineMax: 0, copOverflow: 0, copRunaway: 0,
    bpl: 0, spr: 0, lineLoad: new Float32Array(LINES), copLine: new Uint16Array(LINES),
    danger: 0, lineMode: 0, virtSpr: 0, maxPlanes: 0, hires: 0, blitOff: 0,
  };
}

export interface Alloc {
  name: string;
  addr: number;
  size: number;
}

interface SpriteCh {
  ch: number;
  ptr: number;
  ph: number; // 0 off, 1 fetch control words, 2 wait for start line, 3 active, 4 done
  vs: number;
  ve: number;
  hs: number;
  att: number;
  a: number;
  b: number;
  skip: boolean;
  ev: SpriteCh | null; // even partner for attached sprites
}

interface CopWait {
  v: number;
  h: number;
  vm: number;
  hm: number;
}

export interface OcsOptions {
  /** 1 = real speed, 4 = 4x faster, 0 = instant. */
  copSpeed: number;
}

export class OCS {
  readonly mem = new Uint8Array(CHIP_MAX);
  readonly R = new Uint16Array(256); // custom registers, word-indexed (offset / 2)
  readonly ext = new Uint32Array(32); // virtual sprite pointers for channels 8–31 (god mode only)
  dmacon = 0;
  allocs: Alloc[] = [];
  top = 0x1000;
  frame = 0;
  st: FrameStats = newStats();
  opts: OcsOptions = { copSpeed: 1 };

  private lineData = Array.from({ length: 6 }, () => new Uint16Array(64));
  private sp: SpriteCh[] = Array.from({ length: 32 }, (_, ch) => ({
    ch, ptr: 0, ph: 0, vs: 0, ve: 0, hs: 0, att: 0, a: 0, b: 0, skip: false, ev: null,
  }));
  private act: SpriteCh[] = new Array(32);
  private nAct = 0;
  private ev: number[] = [];
  private copPC = 0;
  private copWait: CopWait | null = null;
  private copH = 0;
  private lineInstr = 0;

  constructor() {
    this.reset();
  }

  reset() {
    this.mem.fill(0);
    this.R.fill(0);
    this.ext.fill(0);
    this.dmacon = 0;
    this.allocs = [];
    this.top = 0x1000;
    this.frame = 0;
    this.copPC = 0;
    this.copWait = null;
    this.copH = 0;
    this.st = newStats();
  }

  // ---------------- chip memory (big-endian words) ----------------
  rd(a: number): number {
    a &= CHIP_MAX - 2;
    return (this.mem[a] << 8) | this.mem[a + 1];
  }
  wr(a: number, v: number) {
    a &= CHIP_MAX - 2;
    this.mem[a] = (v >> 8) & 255;
    this.mem[a + 1] = v & 255;
  }
  /** Read a pointer register pair (high word at byte offset o). */
  ptr(o: number): number {
    return (((this.R[o >> 1] << 16) | this.R[(o >> 1) + 1]) >>> 0) & (CHIP_MAX - 2);
  }
  setPtr(o: number, a: number) {
    this.R[o >> 1] = (a >>> 16) & 0xffff;
    this.R[(o >> 1) + 1] = a & 0xfffe;
  }
  alloc(name: string, bytes: number): number {
    const a = (this.top + 7) & ~7;
    if (a + bytes > CHIP_MAX) throw new Error(`Out of virtual chip RAM allocating "${name}"`);
    this.top = a + bytes;
    this.allocs.push({ name, addr: a, size: bytes });
    return a;
  }

  // ---------------- custom register write ----------------
  w(o: number, v: number) {
    o &= 0x1fe;
    v &= 0xffff;
    if (o === 0x096) {
      // DMACON: bit 15 = set/clear
      if (v & 0x8000) this.dmacon |= v & 0x7fff;
      else this.dmacon &= ~v;
      this.R[R_.DMACONR] = this.dmacon;
      return;
    }
    this.R[o >> 1] = v;
    if (o === 0x088) this.copPC = this.ptr(0x080); // COPJMP1
    else if (o === 0x08a) this.copPC = this.ptr(0x084); // COPJMP2
    else if (o === 0x058) this.blit(); // BLTSIZE starts the blit
  }

  // ---------------- BLITTER: area mode + fill, runs instantly, cost counted ----------------
  private blit() {
    const R = this.R, st = this.st;
    if ((this.dmacon & 0x240) !== 0x240) st.blitOff++;
    const con0 = R[R_.BLTCON0], con1 = R[R_.BLTCON1];
    if (con1 & 1) { st.lineMode++; return; }
    const size = R[R_.BLTSIZE];
    const hgt = ((size >> 6) & 0x3ff) || 1024, wid = (size & 0x3f) || 64;
    const useA = con0 & 0x800, useB = con0 & 0x400, useC = con0 & 0x200, useD = con0 & 0x100, lf = con0 & 0xff;
    const ash = con0 >>> 12, bsh = con1 >>> 12, desc = con1 & 2;
    const fill = con1 & 0x18, efe = con1 & 0x10, fci = (con1 >> 2) & 1;
    let ap = this.ptr(0x50), bp = this.ptr(0x4c), cp = this.ptr(0x48), dp = this.ptr(0x54);
    const amod = s16(R[R_.BLTAMOD]), bmod = s16(R[R_.BLTBMOD]), cmod = s16(R[R_.BLTCMOD]), dmod = s16(R[R_.BLTDMOD]);
    const fwm = R[R_.BLTAFWM], lwm = R[R_.BLTALWM];
    let adat = R[R_.BLTADAT], bdat = R[R_.BLTBDAT], cdat = R[R_.BLTCDAT];
    const inc = desc ? -2 : 2, mm = CHIP_MAX - 2, mem = this.mem;
    let aold = 0, bold = 0;
    for (let y = 0; y < hgt; y++) {
      let fc = fci;
      for (let x = 0; x < wid; x++) {
        if (useA) { adat = (mem[ap & mm] << 8) | mem[(ap & mm) + 1]; ap += inc; }
        let a = adat;
        if (x === 0) a &= fwm;
        if (x === wid - 1) a &= lwm;
        if (useB) { bdat = (mem[bp & mm] << 8) | mem[(bp & mm) + 1]; bp += inc; }
        let as: number, bs: number;
        if (!desc) {
          as = (((aold << 16) | a) >>> ash) & 0xffff;
          bs = (((bold << 16) | bdat) >>> bsh) & 0xffff;
        } else {
          as = ((a << ash) | (aold >>> (16 - ash))) & 0xffff;
          bs = ((bdat << bsh) | (bold >>> (16 - bsh))) & 0xffff;
        }
        aold = a;
        bold = bdat;
        if (useC) { cdat = (mem[cp & mm] << 8) | mem[(cp & mm) + 1]; cp += inc; }
        const c = cdat, na = ~as, nB = ~bs, nc = ~c;
        let d = 0;
        if (lf & 0x80) d |= as & bs & c;
        if (lf & 0x40) d |= as & bs & nc;
        if (lf & 0x20) d |= as & nB & c;
        if (lf & 0x10) d |= as & nB & nc;
        if (lf & 0x08) d |= na & bs & c;
        if (lf & 0x04) d |= na & bs & nc;
        if (lf & 0x02) d |= na & nB & c;
        if (lf & 0x01) d |= na & nB & nc;
        d &= 0xffff;
        if (fill) {
          // Fill runs right-to-left on hardware (descending mode); we apply it per word, LSB first.
          let out = 0;
          for (let bit = 0; bit < 16; bit++) {
            const db = (d >> bit) & 1;
            if (db) fc ^= 1;
            out |= (efe ? fc : fc | db) << bit;
          }
          d = out;
        }
        if (useD) { mem[dp & mm] = d >> 8; mem[(dp & mm) + 1] = d & 255; dp += inc; }
      }
      if (desc) { ap -= amod; bp -= bmod; cp -= cmod; dp -= dmod; }
      else { ap += amod; bp += bmod; cp += cmod; dp += dmod; }
    }
    this.setPtr(0x50, ap);
    this.setPtr(0x4c, bp);
    this.setPtr(0x48, cp);
    this.setPtr(0x54, dp);
    const nch = (useA ? 1 : 0) + (useB ? 1 : 0) + (useC ? 1 : 0) + (useD ? 1 : 0);
    st.blitCC += hgt * wid * Math.max(2, nch) + 4;
    st.blits++;
  }

  // ---------------- COPPER: runs one beam line, returns timed register writes ----------------
  private copperLine(v: number): number[] {
    const ev = this.ev;
    ev.length = 0;
    const vv = v & 0xff, spd = this.opts.copSpeed;
    const cost = spd ? 4 / spd : 0, wcost = spd ? 2 / spd : 0;
    let h = this.copH;
    this.copH = 0;
    let n = 0, carried = h > 0, flagged = false;
    for (;;) {
      const w = this.copWait;
      if (w) {
        const cv = vv & w.vm, wv = w.v & w.vm;
        if (cv < wv) break;
        if (cv === wv) {
          const wh = w.h & w.hm;
          if (wh > 0xe2) break;
          if (wh > h) h = wh;
        }
        this.copWait = null;
        carried = false;
      }
      if (h >= LINE_CC) { this.copH = h - LINE_CC; break; }
      if (n >= 4096) { this.st.copRunaway = 1; break; }
      const pc = this.copPC, i1 = this.rd(pc), i2 = this.rd(pc + 2);
      this.copPC = pc + 4;
      n++;
      if (!(i1 & 1)) {
        // MOVE
        const reg = i1 & 0x1fe;
        if (reg >= 0x080 && reg <= 0x08a) this.w(reg, i2);
        else {
          if (reg < 0x40) this.st.danger++;
          ev.push(h * 2, reg, i2);
          // Work carried over from the previous line, still running well into this one = overflow.
          if (carried && !flagged && h > 0x20) { this.st.copOverflow++; flagged = true; }
        }
        h += cost;
      } else {
        const vm = 0x80 | ((i2 >> 8) & 0x7f), hm = i2 & 0xfe;
        if (!(i2 & 1)) {
          // WAIT
          this.copWait = { v: i1 >> 8, h: i1 & 0xfe, vm, hm };
          h += wcost;
        } else {
          // SKIP
          const cv = vv & vm, wv = (i1 >> 8) & vm, wh = i1 & 0xfe & hm;
          if (cv > wv || (cv === wv && h >= wh)) this.copPC += 4;
          h += cost;
        }
      }
    }
    this.lineInstr = n;
    this.st.copInstr += n;
    if (n > this.st.copLineMax) this.st.copLineMax = n;
    return ev;
  }

  // ---------------- SPRITE DMA: one beam line ----------------
  private spriteLine(v: number): number {
    const on = (this.dmacon & 0x220) === 0x220, sp = this.sp, act = this.act;
    if (v === 0x19) {
      for (let ch = 0; ch < 32; ch++) {
        const s = sp[ch];
        if (!on) { s.ph = 0; continue; }
        if (ch < 8) { s.ptr = this.ptr(0x120 + ch * 4); s.ph = 1; }
        else { s.ptr = this.ext[ch]; s.ph = this.ext[ch] ? 1 : 0; }
      }
    }
    let n = 0, slots = 0;
    if (v < 0x19) { this.nAct = 0; return 0; }
    for (let ch = 0; ch < 32; ch++) {
      const s = sp[ch];
      if (s.ph === 0 || s.ph === 4) continue;
      for (let guard = 0; guard < 3; guard++) {
        if (s.ph === 1) {
          const pos = this.rd(s.ptr), ctl = this.rd(s.ptr + 2);
          s.ptr += 4;
          slots += 2;
          if (!pos && !ctl) { s.ph = 4; break; }
          s.vs = (pos >> 8) | ((ctl & 4) << 6);
          s.ve = (ctl >> 8) | ((ctl & 2) << 7);
          s.hs = ((pos & 0xff) << 1) | (ctl & 1);
          s.att = ctl & 0x80 && ch & 1 ? 1 : 0;
          s.ph = 2;
        }
        if (s.ph === 2) {
          if (v === s.vs) s.ph = 3;
          else break;
        }
        if (s.ph === 3) {
          if (v >= s.ve) { s.ph = 1; continue; }
          s.a = this.rd(s.ptr);
          s.b = this.rd(s.ptr + 2);
          s.ptr += 4;
          slots += 2;
          s.skip = false;
          s.ev = null;
          act[n++] = s;
          if (ch >= 8 && ch + 1 > this.st.virtSpr) this.st.virtSpr = ch + 1;
          break;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const s = act[i];
      if (s.att) for (let j = 0; j < i; j++) if (act[j].ch === s.ch - 1) { s.ev = act[j]; act[j].skip = true; }
    }
    this.nAct = n;
    this.st.spr += slots;
    return slots;
  }

  // ---------------- FRAME: Agnus DMA + Denise per line ----------------
  /** Render one frame into `fb` (12-bit colours) and `layers` (LAYER ids). Both FB_W × FB_H. */
  render(fb: Uint16Array, layers: Uint8Array) {
    const R = this.R, st = this.st, master = this.dmacon & 0x200;
    const copOn = master && this.dmacon & 0x80;
    this.copPC = this.ptr(0x080);
    this.copWait = null;
    this.copH = 0;
    const ld = this.lineData, act = this.act;

    for (let v = 0; v < LINES; v++) {
      const ev = copOn ? this.copperLine(v) : [];
      const copN = copOn ? this.lineInstr : 0;
      st.copLine[v] = copN;
      let ei = 0;
      const en = ev.length;
      while (ei < en && ev[ei] < H0) { this.w(ev[ei + 1], ev[ei + 2]); ei += 3; }

      // --- bitplane DMA fetch for this line ---
      const con0 = R[R_.BPLCON0], bpu = (con0 >> 12) & 7;
      if (con0 & 0x8000) st.hires = 1;
      if (bpu > st.maxPlanes) st.maxPlanes = bpu;
      const diwS = R[R_.DIWSTRT], diwE = R[R_.DIWSTOP];
      const vS = diwS >> 8, vE = (diwE >> 8) | (diwE & 0x8000 ? 0 : 0x100);
      const lineOn = v >= vS && v < vE;
      let nF = 0, fetchW = 0, fetchX = 0, bplSlots = 0;
      if (lineOn && master && this.dmacon & 0x100 && bpu > 0) {
        const dS = R[R_.DDFSTRT] & 0xfc, dE = R[R_.DDFSTOP] & 0xfc;
        fetchW = Math.max(0, Math.min(64, ((dE - dS) >> 3) + 1));
        fetchX = dS * 2 + 0x11;
        nF = Math.min(bpu, 6);
        for (let p = 0; p < nF; p++) {
          const o = 0xe0 + p * 4;
          let a = this.ptr(o);
          const L = ld[p];
          for (let i = 0; i < fetchW; i++) { L[i] = this.rd(a); a += 2; }
          a += s16(R[p & 1 ? R_.BPL2MOD : R_.BPL1MOD]);
          this.setPtr(o, a);
        }
        bplSlots = nF * fetchW;
        st.bpl += bplSlots;
      }
      const sprSlots = this.spriteLine(v), nAct = this.nAct;

      if (v >= V0 && v < V0 + FB_H) {
        const row = (v - V0) * FB_W;
        let hold = R[R_.COLOR00];
        const lim = fetchW << 4;
        for (let x = 0; x < FB_W; x++) {
          const h = H0 + x;
          while (ei < en && ev[ei] <= h) { this.w(ev[ei + 1], ev[ei + 2]); ei += 3; }
          const dS = R[R_.DIWSTRT] & 0xff, dE = (R[R_.DIWSTOP] & 0xff) | 0x100;
          let col: number, layer: number = LAYER.BACKGROUND;
          if (!lineOn || h < dS || h >= dE) {
            col = R[R_.COLOR00];
            hold = col;
            layer = LAYER.BORDER;
          } else {
            let idx = 0;
            if (nF) {
              const c1 = R[R_.BPLCON1];
              const px1 = h - fetchX - (c1 & 15), px2 = h - fetchX - ((c1 >> 4) & 15);
              for (let p = 0; p < nF; p++) {
                const px = p & 1 ? px2 : px1;
                if (px >= 0 && px < lim) idx |= ((ld[p][px >> 4] >> (15 - (px & 15))) & 1) << p;
              }
            }
            const c0 = R[R_.BPLCON0];
            if (c0 & 0x400) {
              // dual playfield
              const f1 = (idx & 1) | ((idx >> 1) & 2) | ((idx >> 2) & 4);
              const f2 = ((idx >> 1) & 1) | ((idx >> 2) & 2) | ((idx >> 3) & 4);
              if (R[R_.BPLCON2] & 0x40) {
                if (f2) { col = R[0xc8 + f2]; layer = LAYER.PF2; }
                else if (f1) { col = R[0xc0 + f1]; layer = LAYER.PF1; }
                else col = R[R_.COLOR00];
              } else {
                if (f1) { col = R[0xc0 + f1]; layer = LAYER.PF1; }
                else if (f2) { col = R[0xc8 + f2]; layer = LAYER.PF2; }
                else col = R[R_.COLOR00];
              }
            } else if (c0 & 0x800 && nF >= 5) {
              // HAM: top two bits pick set-from-palette / modify B / R / G
              const ctl = (idx >> 4) & 3, val = idx & 15;
              if (ctl === 0) hold = R[0xc0 + val];
              else if (ctl === 1) hold = (hold & 0xff0) | val;
              else if (ctl === 2) hold = (hold & 0x0ff) | (val << 8);
              else hold = (hold & 0xf0f) | (val << 4);
              col = hold;
              if (idx) layer = LAYER.PLAYFIELD;
            } else if (nF === 6) {
              // Extra Half-Brite: index 32–63 = half of 0–31
              col = idx < 32 ? R[0xc0 + idx] : (R[0xc0 + idx - 32] >> 1) & 0x777;
              if (idx) layer = LAYER.PLAYFIELD;
            } else {
              col = R[0xc0 + (idx & 31)];
              if (idx) layer = LAYER.PLAYFIELD;
            }
            if (nAct) {
              let sc = -1, pr = 0, sch = 0;
              for (let i = 0; i < nAct; i++) {
                const s = act[i];
                if (s.skip) continue;
                // +1: sprite HSTART $80 lines up with DIWSTRT $81 (standard screen left edge)
                const sx = h - s.hs - 1;
                if (sx < 0 || sx > 15) continue;
                const bit = 15 - sx;
                if (s.att) {
                  let val = (((s.a >> bit) & 1) << 2) | (((s.b >> bit) & 1) << 3);
                  const e = s.ev;
                  if (e) {
                    const ex = h - e.hs - 1;
                    if (ex >= 0 && ex < 16) { const eb = 15 - ex; val |= ((e.a >> eb) & 1) | (((e.b >> eb) & 1) << 1); }
                  }
                  if (val) { sc = R[0xd0 + val]; pr = s.ch >> 1; sch = s.ch; break; }
                } else {
                  const val = ((s.a >> bit) & 1) | (((s.b >> bit) & 1) << 1);
                  if (val) { sc = R[0xd0 + ((s.ch >> 1) & 3) * 4 + val]; pr = s.ch >> 1; sch = s.ch; break; }
                }
              }
              if (sc >= 0) {
                if (pr > 3) pr = 3; // virtual sprites share the lowest priority pair
                // TODO(verify vs HRM): single playfield uses PF2P for sprite priority here.
                const pri = layer === LAYER.PF1 ? R[R_.BPLCON2] & 7 : (R[R_.BPLCON2] >> 3) & 7;
                if (layer === LAYER.BACKGROUND || pr < pri) { col = sc; layer = LAYER.SPRITE0 + sch; }
              }
            }
          }
          fb[row + x] = col & 0xfff;
          layers[row + x] = layer;
        }
      }
      while (ei < en) { this.w(ev[ei + 1], ev[ei + 2]); ei += 3; }
      st.lineLoad[v] = (bplSlots + copN * 2 + sprSlots + SYS_PER_LINE) / LINE_CC;
    }
    // A proper list ends parked on a WAIT ($FFFF,$FFFE). Still running at frame end = no end.
    if (copOn && !this.copWait) st.copRunaway = 1;
  }
}
