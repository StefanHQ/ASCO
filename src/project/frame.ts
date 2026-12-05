/* Shared per-frame resources: the copper compositor and the chunky playfield. */

import type { HardwareAPI } from '../api/api';

/** CPU cycles to compute and write one copper MOVE value into a list (table lookup + move.w). */
export const COPPER_OP_CYCLES = 20;

export const SCREEN_W = 320;
export const SCREEN_H = 256;
/** Beam line of screen line 0 (DIWSTRT $2C81). */
export const BEAM_TOP = 0x2c;
/** Copper wait position (colour clocks) that lands an 8-px copper "pixel" on screen x = 0. */
export const COPPER_ROW_H = 0x40;

interface Row {
  line: number;
  h: number;
  moves: [number, number][];
  restore?: number;
  order: number;
}

/** Merges copper work from many nodes into one copper list, ordered by beam position.
 *  Two kinds of input:
 *   - line values: "register R has value V from the start of screen line L" (gradients, bars).
 *     Later nodes (nearer the front) overwrite earlier ones; only changes are emitted.
 *   - rows: exact MOVE sequences from a horizontal position (copper chunky / plasma). */
export class CopperComposer {
  private vals = new Map<number, (number | undefined)[]>();
  private rows: Row[] = [];
  /** Copper MOVEs requested so far (for per-node cost attribution). */
  ops = 0;

  constructor(private onOps: (n: number) => void = () => {}) {}

  /** Register value from the start of one screen line (0–255). */
  setLine(reg: number, line: number, value: number) {
    if (line < 0 || line >= SCREEN_H) return;
    let a = this.vals.get(reg);
    if (!a) this.vals.set(reg, (a = new Array(SCREEN_H)));
    a[line] = value & 0xfff;
    this.ops++;
    this.onOps(1);
  }

  /** Same value for lines [from, to). Costs one op: the CPU writes it once, the copper repeats nothing. */
  setRange(reg: number, from: number, to: number, value: number) {
    let a = this.vals.get(reg);
    if (!a) this.vals.set(reg, (a = new Array(SCREEN_H)));
    for (let l = Math.max(0, from); l < Math.min(SCREEN_H, to); l++) a[l] = value & 0xfff;
    this.ops++;
    this.onOps(1);
  }

  /** Exact MOVEs starting at horizontal position h (colour clocks) on a screen line.
   *  restore: register to put back to its line value after the row (so the border stays clean).
   *  charge = false for rows the CPU doesn't rewrite (repeated rows: copper DMA only). */
  row(line: number, h: number, moves: [number, number][], restore?: number, charge = true) {
    if (line < 0 || line >= SCREEN_H || !moves.length) return;
    this.rows.push({ line, h, moves, restore, order: this.rows.length });
    this.ops += moves.length + (restore !== undefined ? 1 : 0);
    if (charge) this.onOps(moves.length);
  }

  get empty() {
    return this.vals.size === 0 && this.rows.length === 0;
  }

  /** Write the merged list into chip RAM at base. base(reg) = the register's value before the copper runs. */
  build(api: HardwareAPI, base: number, capacity: number, baseValue: (reg: number) => number): { instr: number; truncated: boolean } {
    const m = api.m;
    let p = base, n = 0, truncated = false, crossed = false;
    const emit = (a: number, b: number) => {
      if (n >= capacity - 1) { truncated = true; return; }
      m.wr(p, a); m.wr(p + 2, b); p += 4; n++;
    };
    const wait = (line: number, h: number) => {
      const v = BEAM_TOP + line;
      if (v >= 256 && !crossed) {
        emit(0xffdf, 0xfffe); emit(0x1fe, 0); emit(0x1fe, 0); // wait end of line 255, then 2 NOOPs
        crossed = true;
      }
      emit(((v & 0xff) << 8) | (h & 0xfe) | 1, 0xfffe);
    };

    const regs = [...this.vals.keys()].sort((a, b) => a - b);
    const prev = new Map<number, number>();
    // Start of list: every register we touch starts at its base value (top border, next frame).
    for (const r of regs) { const v = baseValue(r); prev.set(r, v); emit(r, v); }

    const byLine = new Map<number, Row[]>();
    for (const r of this.rows) {
      let l = byLine.get(r.line);
      if (!l) byLine.set(r.line, (l = []));
      l.push(r);
    }
    for (const l of byLine.values()) l.sort((a, b) => a.h - b.h || a.order - b.order);

    for (let line = 0; line < SCREEN_H; line++) {
      const changes: [number, number][] = [];
      for (const r of regs) {
        const v = this.vals.get(r)![line] ?? baseValue(r);
        if (v !== prev.get(r)) { changes.push([r, v]); prev.set(r, v); }
      }
      if (changes.length) {
        wait(line, 0x07);
        for (const [r, v] of changes) emit(r, v);
      }
      for (const row of byLine.get(line) ?? []) {
        wait(line, row.h);
        for (const [r, v] of row.moves) emit(r, v);
        if (row.restore !== undefined) emit(row.restore, prev.get(row.restore) ?? baseValue(row.restore));
      }
    }
    // Final wait never comes true: end of list. Always room for it.
    m.wr(p, 0xffff); m.wr(p + 2, 0xfffe);
    return { instr: n + 1, truncated };
  }
}

/** Shared chunky playfield: one byte (colour index) per pixel. Nodes draw into it back to front. */
export class Playfield {
  readonly w = SCREEN_W;
  readonly h = SCREEN_H;
  readonly buf = new Uint8Array(SCREEN_W * SCREEN_H);
  /** Highest colour index drawn this frame, and who drew it. */
  maxColour = 0;
  maxBy = '';
  drawn = false;

  clear() {
    this.buf.fill(0);
    this.maxColour = 0;
    this.maxBy = '';
    this.drawn = false;
  }

  /** Remember that a node uses colours up to c (for the "not enough bitplanes" warning). */
  uses(c: number, who: string) {
    this.drawn = true;
    if (c > this.maxColour) { this.maxColour = c; this.maxBy = who; }
  }

  set(x: number, y: number, c: number) {
    if (x >= 0 && y >= 0 && x < SCREEN_W && y < SCREEN_H) this.buf[y * SCREEN_W + x] = c;
  }
  get(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < SCREEN_W && y < SCREEN_H ? this.buf[y * SCREEN_W + x] : 0;
  }

  /** Fill a block (clipped). */
  block(x: number, y: number, w: number, h: number, c: number) {
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(SCREEN_W, x + w), y1 = Math.min(SCREEN_H, y + h);
    for (let yy = y0; yy < y1; yy++) this.buf.fill(c, yy * SCREEN_W + x0, yy * SCREEN_W + x1);
  }
}
