/*
 * The TS twins of the library's functions as the bench's call mode sees them:
 * the registers in (as the declaration names them), a byte copy of chip RAM
 * to work on; they return the output register's value, if the function has one.
 * A variant's twin is its function's: the variants give the same bytes.
 */
import { memFill, memCopy } from './mem';
import { rand16 } from './rand';
import { c2p } from './c2p';
import type { CallReg } from '../benchcall';

export type CallTwin = (mem: Uint8Array, r: Partial<Record<CallReg, number>>) => number | undefined;
const w = (v: number | undefined) => (v ?? 0) & 0xFFFF;

const fill: CallTwin = (m, r) => { memFill(m, r.a0!, w(r.d0), (r.d1 ?? 0) & 0xFF); return undefined; };
const conv: CallTwin = (m, r) => { c2p(m, r.a0!, r.a1!, w(r.d0), w(r.d1), w(r.d2), w(r.d3)); return undefined; };
const copy: CallTwin = (m, r) => { memCopy(m, r.a0!, r.a1!, w(r.d0)); return undefined; };

export const CALL_TWINS: Record<string, CallTwin> = {
    mem_fill: fill, 'mem_fill.movem': fill, 'mem_fill.blitter': fill,
    mem_copy: copy, 'mem_copy.movem': copy, 'mem_copy.blitter': copy,
    rand16: (_m, r) => rand16(w(r.d0)),
    c2p: conv, 'c2p.merge': conv, 'c2p.blitter': conv,
};
