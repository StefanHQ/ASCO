/* Turns a scene into a Program for the virtual Amiga.
 *  - Globals run first (palette CPU writes, display settings).
 *  - Controllers run bottom to top of their stack, blending into the register field (→ copper list).
 *  - Objects run back to front (the last in the layer stack first, index 0 last = in front).
 *  - A node's components run just before it (scripts override its values, drawers fill the playfield).
 *  - Copper work from all nodes is merged into one copper list; chunky work into one playfield,
 *    which becomes bitplanes at the end of the frame.
 *  - Things run asynchronously, like on a real Amiga: each node / track has its own ticks.
 *    A node is charged only on frames where it ticks and something about it moves. */

import type { CostLine, Program } from '../api/program';
import type { Warning } from '../core/budget';
import { BEHAVIOUR_CYCLES } from './behaviours';
import { CopperComposer, COPPER_OP_CYCLES, Playfield, SCREEN_H, SCREEN_W } from './frame';
import { componentsOf, fpsLabel, settingsOf, type NodeDoc, type ProjectDoc } from './model';
import { RegisterField } from './regfield';
import { behaviourCount, flickerTracks, isDynamic, nodeContext, nodeType, valueOnScreen } from './nodes';
import type { FrameFx } from './types';

/** Copper list capacity (instructions). 8192 × 4 bytes = 32 KB of chip RAM. */
const COPPER_CAPACITY = 8192;
const MAX_PLANES = 5;
const PLANE_BYTES = (SCREEN_W / 8) * SCREEN_H;

export function sceneProgram(getProject: () => ProjectDoc, sceneId: string): Program {
  const get = () => {
    const p = getProject();
    const s = p.scenes.find((x) => x.id === sceneId);
    if (!s) throw new Error(`No scene "${sceneId}"`);
    return { p, s };
  };
  let copBase = 0, bplBase = 0, nullSprite = 0;
  const pf = new Playfield();
  /** Per-node state (NodeContext.state), from init() through every frame. */
  const states = new Map<string, Record<string, unknown>>();
  const stateOf = (id: string) => { let v = states.get(id); if (!v) states.set(id, (v = {})); return v; };
  let lines: CostLine[] = [];
  let fxWarnings: Warning[] = [];

  return {
    init(api) {
      const { p, s } = get();
      copBase = api.alloc('copper list (all copper effects)', COPPER_CAPACITY * 4);
      bplBase = api.alloc('playfield (up to 5 bitplanes)', PLANE_BYTES * MAX_PLANES);
      nullSprite = api.alloc('null sprite (unused channels)', 4);
      api.poke(nullSprite, 0); api.poke(nullSprite + 2, 0); // POS/CTL 0 = end of sprite
      api.w('DMACON', 0x7fff); // start with all DMA off; frame() switches on what is used
      const settings = settingsOf(p);
      states.clear();
      for (const n of [...s.globals, ...(s.controllers ?? []), ...s.objects, ...(s.components ?? [])]) nodeType(n).init?.(api, nodeContext(s, n, 0, settings, undefined, stateOf(n.id)));
    },

    frame(api, t) {
      const { p, s } = get();
      const settings = settingsOf(p);
      lines = [];
      fxWarnings = [];
      pf.clear();
      const copper = new CopperComposer((k) => api.cpu(k * COPPER_OP_CYCLES));
      const display = s.globals.find((n) => n.type === 'display');
      const planes = display ? Math.max(0, Math.min(MAX_PLANES, valueOnScreen<number>(s, display, 'planes', t, settings))) : 0;
      const field = new RegisterField((reg) => api.cpuR[reg >> 1], (k) => api.cpu(k * COPPER_OP_CYCLES));
      const fx: FrameFx = {
        copper, pf, planes, field, sprites: new Map(), spritesBehind: new Set(), overrides: new Map(),
        warn: (code, text) => { if (!fxWarnings.some((w) => w.code === code)) fxWarnings.push({ level: 'warn', code, text }); },
        cpu: (c) => api.cpu(c),
      };

      const run = (n: NodeDoc) => {
        // Components first (index 0 = last = on top), so scripts can override the node's values.
        const comps = componentsOf(s, n.id);
        for (let i = comps.length - 1; i >= 0; i--) run(comps[i]);
        const T = nodeType(n);
        const ctx = nodeContext(s, n, t, settings, fx, stateOf(n.id));
        const st = api.m.st, cpu0 = st.cpu, blit0 = st.blitCC, ops0 = copper.ops + field.ops;
        const before = api.charging;
        // Globals manage their own charging per property (palette). Others: only on their ticks, only if moving.
        api.charging = T.kind === 'global' ? true : ctx.update && (isDynamic(n) || !!T.moving?.(ctx));
        try {
          if (T.kind !== 'global') api.cpu(behaviourCount(n) * BEHAVIOUR_CYCLES);
          T.frame(api, ctx);
        } finally {
          api.charging = before;
        }
        lines.push({ id: n.id, name: n.name, glyph: T.glyph, cpu: st.cpu - cpu0, blit: st.blitCC - blit0, copper: (copper.ops + field.ops - ops0) * 2, dma: 0 });
      };
      for (const n of s.globals) run(n);
      const ctrls = s.controllers ?? [];
      for (let i = ctrls.length - 1; i >= 0; i--) run(ctrls[i]);
      for (let i = s.objects.length - 1; i >= 0; i--) run(s.objects[i]);
      field.compile(copper);

      // End of frame: playfield → bitplanes, copper list → chip RAM. Setup only: not charged.
      api.uncharged(() => {
        api.w('DIWSTRT', 0x2c81); api.w('DIWSTOP', 0x2cc1); // standard 320×256 window (sprites need it too)
        if (planes > 0) {
          api.planar(pf.buf, SCREEN_W, SCREEN_H, planes, bplBase);
          for (let i = 0; i < planes; i++) api.setPtr(0xe0 + i * 4, bplBase + i * PLANE_BYTES);
          api.w('DDFSTRT', 0x38); api.w('DDFSTOP', 0xd0);
          api.w('BPLCON1', 0); api.w('BPL1MOD', 0); api.w('BPL2MOD', 0);
          // Sprite priority: PF2P = 4 puts all sprites in front; a pair behind the playfield lowers it for that pair.
          // OCS has one PF2P for all pairs (0–4 = how many pairs are in front), so "behind" pairs must be the highest ones.
          const behind = [...fx.spritesBehind].sort((a, b) => a - b);
          const pf2p = behind.length ? behind[0] : 4;
          for (const pr of behind) if (pr > pf2p && !behind.includes(pr - 1)) fx.warn('sprite-priority', `Sprite pairs behind the playfield must be the highest-numbered ones (PF2P is one number). Pair ${pr - 1} is in front but pair ${pr} is behind: both go behind.`);
          api.w('BPLCON2', (pf2p << 3) | pf2p); // both PF1P and PF2P (single playfield)
          api.w('BPLCON0', (planes << 12) | 0x200);
          api.w('DMACON', 0x8100); // BPLEN
        } else {
          api.w('BPLCON0', 0x200);
          api.w('DMACON', 0x0100);
        }
        const res = copper.build(api, copBase, COPPER_CAPACITY, (reg) => api.cpuR[reg >> 1]);
        if (res.truncated) fx.warn('copper-list-full', `Copper list is full (${COPPER_CAPACITY} instructions). Some copper effects were cut off.`);
        api.setPtr('COP1LCH', copBase);
        // Sprites: channels nobody claimed point at a null sprite (real channels) or are off (virtual).
        for (let ch = 0; ch < 32; ch++) if (!fx.sprites.has(ch)) api.spritePtr(ch, ch < 8 ? nullSprite : 0);
        api.w('DMACON', fx.sprites.size ? 0x8020 : 0x0020); // SPREN
        api.w('DMACON', 0x8280 | 0x40); // DMAEN | COPEN | BLTEN
      });

      if (display && planes > 0) {
        const line = lines.find((l) => l.id === display.id);
        if (line) line.dma = planes * 20 * SCREEN_H;
      }
      if (pf.drawn && planes === 0) fx.warn('no-bitplanes', `${pf.maxBy || 'An effect'} draws into the playfield, but Display has 0 bitplanes, so nothing shows. Set Display › Bitplanes.`);
      else if (planes > 0 && pf.maxColour >= 1 << planes)
        fx.warn('colours-out-of-range', `${pf.maxBy} uses colour ${pf.maxColour}, but ${planes} bitplanes only give colours 0–${(1 << planes) - 1}.`);
    },

    warnings() {
      const { p, s } = get();
      const out = [...fxWarnings];
      const slow = flickerTracks(s).filter((x) => x.ticks > 1);
      if (slow.length) {
        const list = slow.map((x) => `${x.path} (${fpsLabel(x.ticks)} fps)`).join(', ');
        out.push(
          settingsOf(p).flickerBelow50fps === 'off'
            ? { level: 'info', code: 'flicker-off', text: `Flicker is turned off below 50 fps (project setting): ${list} play as normal fades.` }
            : { level: 'warn', code: 'flicker-below-50', text: `Flicker on ${list}: optical blending needs 50 fps (Full ticks), so it will show as visible flashing.` },
        );
      }
      return out;
    },

    breakdown() {
      return lines;
    },
  };
}
