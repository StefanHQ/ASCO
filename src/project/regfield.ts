/* Register field: what every controller wants each register to be, per line.
 *  Starts at the base value (what the CPU set), controllers blend into it in stack order
 *  (replace / add / subtract), and the sum is compiled into the copper list: one MOVE per change.
 *  Two gradients and a sine deformer on COLOR01 → one set of copper MOVEs for COLOR01. */

import type { CopperComposer } from './frame';
import { SCREEN_H } from './frame';

export type Blend = 'replace' | 'add' | 'subtract';
export const BLENDS: [string, string][] = [['replace', 'Replace'], ['add', 'Add'], ['subtract', 'Subtract']];

const pad2 = (i: number) => String(i).padStart(2, '0');
/** Registers a controller can drive per line (copper MOVE targets). */
export const COLOR_TARGETS: [string, string][] = Array.from({ length: 32 }, (_, i) => [`COLOR${pad2(i)}`, `COLOR${pad2(i)} · colour ${i}`]);
export const TARGETS: [string, string][] = [
  ...COLOR_TARGETS,
  ['BPLCON1', 'BPLCON1 · scroll 0–15 (wobble)'],
  ['BPL1MOD', 'BPL1MOD · odd planes modulo (stretch)'],
  ['BPL2MOD', 'BPL2MOD · even planes modulo (stretch)'],
];

/** Register name → custom chip offset. */
export function targetReg(name: string): number {
  if (name.startsWith('COLOR')) return 0x180 + (Number(name.slice(5)) & 31) * 2;
  if (name === 'BPLCON1') return 0x102;
  if (name === 'BPL1MOD') return 0x108;
  if (name === 'BPL2MOD') return 0x10a;
  throw new Error(`Unknown target register ${name}`);
}

const isColour = (reg: number) => reg >= 0x180 && reg < 0x1c0;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Blend one value into a register value. Colours blend per channel (0–15 each); numbers clamp to the register's range. */
export function blendReg(reg: number, cur: number, v: number, mode: Blend, operand: 'color' | 'num'): number {
  if (isColour(reg)) {
    const ch = (c: number, s: number) => (c >> s) & 15;
    const op = (a: number, b: number) => clamp(mode === 'replace' ? b : mode === 'add' ? a + b : a - b, 0, 15);
    if (operand === 'num') {
      const n = Math.round(v);
      if (mode === 'replace') { const g = clamp(n, 0, 15); return (g << 8) | (g << 4) | g; }
      return (op(ch(cur, 8), n) << 8) | (op(ch(cur, 4), n) << 4) | op(ch(cur, 0), n);
    }
    return (op(ch(cur, 8), ch(v, 8)) << 8) | (op(ch(cur, 4), ch(v, 4)) << 4) | op(ch(cur, 0), ch(v, 0));
  }
  const n = Math.round(v);
  if (reg === 0x102) {
    const s = clamp(mode === 'replace' ? n : mode === 'add' ? (cur & 15) + n : (cur & 15) - n, 0, 15);
    return s | (s << 4); // same scroll for both playfields
  }
  const signed = (cur << 16) >> 16;
  const r = mode === 'replace' ? n : mode === 'add' ? signed + n : signed - n;
  return (reg === 0x108 || reg === 0x10a ? r & ~1 : r) & 0xffff; // modulos are even (bytes, word fetches)
}

export class RegisterField {
  private vals = new Map<number, Uint16Array>();
  /** Copper MOVE values written by controllers (for cost attribution). */
  ops = 0;

  constructor(private base: (reg: number) => number, private onOps: (k: number) => void) {}

  private lines(reg: number) {
    let a = this.vals.get(reg);
    if (!a) this.vals.set(reg, (a = new Uint16Array(SCREEN_H).fill(this.base(reg))));
    return a;
  }

  /** Blend a value into lines [from, to) of a register. Costs one copper MOVE value per call. */
  apply(reg: number, from: number, to: number, v: number, mode: Blend = 'replace', operand: 'color' | 'num' = 'color') {
    const a = this.lines(reg), f = Math.max(0, Math.floor(from)), t = Math.min(SCREEN_H, Math.floor(to));
    if (t <= f) return;
    for (let l = f; l < t; l++) a[l] = blendReg(reg, a[l], v, mode, operand);
    this.ops++;
    this.onOps(1);
  }

  /** Value of a register on a line after everything so far. */
  get(reg: number, line: number) {
    return this.vals.get(reg)?.[line] ?? this.base(reg);
  }

  /** Into the copper list: only lines that differ from the base become MOVEs (the composer emits changes only). */
  compile(copper: CopperComposer) {
    for (const [reg, a] of this.vals) {
      const b = this.base(reg);
      for (let l = 0; l < SCREEN_H; l++) if (a[l] !== b) copper.setLine(reg, l, a[l]);
    }
  }
}
