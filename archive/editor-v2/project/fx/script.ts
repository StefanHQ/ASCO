/* Script component (Unity style): a small JS/TS function attached to any node, run every tick.
 *  It sees the node's values and the frame time, and can set values on its node, blend registers per line
 *  (→ copper list) or spend budget. Scripts can't touch chip RAM or the DOM: they drive the same API as nodes. */

import { COST } from '../costs';
import { SCREEN_H } from '../frame';
import { P } from '../props';
import { targetReg, type Blend } from '../regfield';
import type { NodeContext, NodeType } from '../types';

export const DEFAULT_SCRIPT = `// Runs every tick on the node this is attached to.
// set('x', 160 + 100 * Math.sin(t * 2));        // drive a property (wins over keys)
// for (let l = 0; l < H; l++)                   // a sine down the screen into BPLCON1:
//   reg('BPLCON1', l, 7 + 7 * Math.sin(l / 10 + t * 4));   // → copper list, the bitplanes wobble
// reg('COLOR00', 100, '$F00', 'add', 110);     // blend a colour on lines 100-109
set('y', 120 + 40 * Math.sin(t * 3));
`;

/** What a script can see and do. */
export interface ScriptApi {
  /** Seconds, on the script's own ticks. */
  t: number;
  /** Beam frame (50/s). */
  f: number;
  /** A property of the node the script is attached to (keys and behaviours applied). */
  get(prop: string): unknown;
  /** Override a property of that node for this frame. Wins over keys and behaviours. */
  set(prop: string, value: unknown): void;
  /** Blend a value into a register on lines [line, to) (default one line). Colours: '$F00' or 0xf00. */
  reg(name: string, line: number, value: number | string, blend?: Blend, to?: number): void;
  /** Charge CPU cycles (a loop you'd write in 68000 asm). */
  cpu(cycles: number): void;
  /** Screen height in lines. */
  H: number;
}

const compiled = new Map<string, ((a: ScriptApi) => void) | Error>();
/** Compile once per source text. */
function compile(src: string): ((a: ScriptApi) => void) | Error {
  let fn = compiled.get(src);
  if (fn) return fn;
  try {
    // The body sees only the api members as locals.
    const body = `const { t, f, get, set, reg, cpu, H } = $; ${src}`;
    const make = new Function('$', body) as (a: ScriptApi) => void;
    fn = make;
  } catch (e) {
    fn = e as Error;
  }
  compiled.set(src, fn);
  return fn;
}

function parseColour(v: number | string): number {
  if (typeof v === 'number') return v & 0xfff;
  const h = v.replace(/^[$#]/, '');
  if (h.length === 3) return parseInt(h, 16);
  const n = parseInt(h, 16);
  return ((n >> 12) & 0xf00) | ((n >> 8) & 0xf0) | ((n >> 4) & 0xf);
}

export function runScript(n: NodeContext, parent: string, src: string) {
  const fn = compile(src);
  if (fn instanceof Error) { n.fx.warn(`script-${n.node.id}`, `${n.node.name}: ${fn.message}`); return; }
  const fx = n.fx;
  let ov = fx.overrides.get(parent);
  const api: ScriptApi = {
    t: n.t, f: n.f, H: SCREEN_H,
    get: (p) => n.at(p, n.f),
    set: (p, v) => { if (!ov) fx.overrides.set(parent, (ov = {})); ov[p] = v; },
    reg: (name, line, value, blend = 'replace', to = line + 1) => {
      const r = targetReg(name);
      const colour = r >= 0x180 && r < 0x1c0;
      fx.field.apply(r, line, to, colour ? parseColour(value) : Number(value), blend, colour ? 'color' : 'num');
    },
    cpu: (c) => fx.cpu(c),
  };
  try { fn(api); } catch (e) { fx.warn(`script-${n.node.id}`, `${n.node.name}: ${(e as Error).message}`); }
}

export const ScriptNode: NodeType = {
  type: 'script',
  label: 'Script',
  glyph: '{}',
  kind: 'component',
  desc: 'Component: a few lines of code run every tick on the node it is attached to. set() drives its properties, reg() blends registers per line into the copper list.',
  props: [
    P.bool('enabled', 'Enabled', true),
    P.text('code', 'Code', DEFAULT_SCRIPT, { help: 'JavaScript. Available: t (s), f (frame), get(prop), set(prop, v), reg(name, line, value, blend?, to?), cpu(cycles), H. Errors show in the Budget panel.' }),
  ],
  moving: () => true,
  frame(api, n) {
    if (!n.get<boolean>('enabled') || !n.node.parent) return;
    api.cpu(COST.SCRIPT_TICK);
    runScript(n, n.node.parent, n.get<string>('code'));
  },
};
