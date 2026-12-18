/*
 * Test 10: maze live (outside the editor)
 * Test 9's display trick, fed every frame while you walk through a maze (arrows: turn, move):
 *   - JS casts sparse rays and finds the visible wall planes (god mode: no 68000 twin yet).
 *   - The grey of each column goes into the two line planes (direct writes, 80 bytes).
 *   - The open space (floor, ceiling) goes into the mask: edge lines drawn by the REAL blitter, then a
 *     blitter fill. The host CPU feeds the blits (the copper only does the display).
 *   - Line planes and mask are double buffered: one is drawn while the other is shown (1 frame latency).
 * Verify: hardware vs software model, the sparse result vs a 320-ray ground truth, cost in % of the frame.
 *
 * CPU god / asm: in asm mode the 68000 (fxtests/asm/mazeray.s, the host's per-frame hook) does the whole
 * frame: rays, shading, line planes, the mask's blit list and the buffering. Three buffers: one shown, one
 * whose blits run, one the CPU draws; the CPU feeds the blitter between rays, so last frame's blits run while
 * this frame is cast. JS only writes the pose and the settings into its control
 * block - the editor drives it - and checks every run against the integer twin (maze-live/fixed.ts), word for
 * word and byte for byte. The asm stamps the beam at the end of each part: that is the CPU cost shown.
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook, Status } from '../amigo/src/amigo';
import {
    W, HALF, K, MAPS, setMap, startPose, drawDist, camOf, walk, buildSpans, shadeRuns, levelColumns,
    wallColours, truth, composite, testPoses, newStats, type Pose, type Span, type Run, type Stats, mapIndex,
} from './maze-live/maze';
import {
    paletteOf, classRed, greysOf, colourAt, floorColours, patternTable, levelsOf,
    type Period, type Planes, type Shade,
} from './maze-live/dither';
import {
    edgePlans, maskBlits, modelMask, maskAt, truthMask, readMask, diffCount, maskRows, maskRowOf,
    STRIDE, ROWS_FULL, type Edges, type MaskCfg, type Parts,
} from './maze-live/mask90';

import { hookCost, FRAME_CLOCKS } from '../amigo/src/player';
import {
    makeTables, mapBytes, quantise, poseOf, buildSpansI, packSpans, unpackSpans, toSpans, SPAN_WORDS, type QPose,
    makeThresholds, patternData, shadeRunsI, linePlanesI, packRuns, unpackRuns, maskListI,
} from './maze-live/fixed';
import { RAY, RC, OUT, CTL_BYTES, RAY_MAGIC, RAY_VERSION } from './maze-live/asmmap';
import { bakeWalk, pack as packPath, type Bake, type Packer } from './maze-live/path';
type Cpu = 'god' | 'asm' | 'path';
const isAsm = (): boolean => ui.cpu !== 'god';     // asm and path: the 68000 does the frame

const { MAP, ST, REG, LINES_PER_FRAME } = Amigo;
const RAY_URL = new URL('../fxtests/prebuilt/mazeray.bin', import.meta.url).href;

// chip RAM used by this test
const COP = [MAP.COPPER_A, MAP.COPPER_B, 0x02F000];   // the third one: asm mode only
const CPU_LIST = 0x0B0000;                          // the blit list the host runs
const LINE_BASE = 0x011000, MASK_BASE = 0x012000;   // line planes: 0x100 per buffer; mask: 0x1000 per buffer
const ZERO_BASE = 0x014000;                         // 90 rows of zeros for plane 4, which plane 5 drags along
const linePlane = (b: number, p: number): number => LINE_BASE + b * 0x100 + p * 0x40;   // playfield 1, one 40-byte row per plane
const maskPlane = (b: number): number => (b === 2 ? 0x015000 : MASK_BASE + b * 0x1000);   // buffer 2 (asm mode) after the zero rows
const ROW = 40, SCREEN_H = 2 * HALF;
const FIRST_LINE = 0x2C, HORIZON = FIRST_LINE + HALF;

// Greys for everything: walls (playfield 1, COLOR01 up) and floor / ceiling (playfield 2, COLOR09, which
// the copper rewrites per row). COLOR00 is only the border and anything undrawn.
const PF2 = REG.COLOR00 + 2 * 9;

// parts: only the automated cost split changes it. clean: snap to the 5 levels that read as a shade.
// offset: pixels the copper delays playfield 1 (the walls) by on odd lines; 0 = off.
const ui = {
    spacing: 32, parts: 'full' as Parts, period: 8 as Period, clean: false, offset: 0, planes: 2 as Planes,
    scale: 1 as 1 | 2,      // 2: the mask buffer holds half the rows, the copper shows each twice
    band: false,            // only clear, draw and fill the rows between the highest and lowest ceiling
    cpu: 'god' as Cpu,              // who does the CPU work: JS (float), the 68000 (integer, mazeray.s), or the 68000 on a baked path
    pack: 'lz4' as Packer,          // asm path: how the baked path is packed
    prof: false,            // asm: time every ray into the profile (adds a little cost per ray)
};
const shadeOf = (): Shade => ({ period: ui.period, clean: ui.clean, planes: ui.planes });
const maskOf = (): MaskCfg => ({ scale: ui.scale, band: ui.band });
const S = { frame: 0, draw: 0, done: 1, cop: 0 };
let pose: Pose = startPose();
let pending = false;                                     // a UI change, applied in the frame hook
const keys = new Set<string>();

// --- one frame -----------------------------------------------------------------------------
interface Frame {
    pose: Pose; spans: Span[]; runs: Run[]; edges: Edges; stats: Stats;
    draw: number; spacing: number; shade: Shade; offset: number; mask: MaskCfg;
    asm: AsmOut | null;     // asm mode: the span list as the 68000 wrote it, and how it compared
}
let last: Frame | null = null;

// the floor / ceiling colour of each ceiling row, and the two copper lists: all static, built once per
// dither period. Only which of the two is used changes per frame (one per buffer).
let floorCol = floorColours(HALF, K, shadeOf(), drawDist());
let patterns = patternTable(shadeOf());
let thresholds = makeThresholds(shadeOf());           // asm mode: 1/z thresholds of each level (fixed.ts)
let copperWords = 0;

/** One buffer's copper list. Static: the plane pointers, the mirror at the horizon, and the floor /
 *  ceiling gradient as a COLOR09 write on every row where the dithered colour changes. */
function copperList(buf: number): number[] {
    const c = new Amigo.Copper();
    c.move32(REG.BPL1PTH, linePlane(buf, 0));               // plane 1: the line
    c.move32(REG.BPL1PTH + 4, maskPlane(buf) + 2);          // plane 2: the mask (skipping its padding word)
    c.move32(REG.BPL1PTH + 8, linePlane(buf, 1));           // plane 3: the line
    if (ui.planes === 3) {
        c.move32(REG.BPL1PTH + 12, ZERO_BASE + 2);          // plane 4: zeros, dragged along by plane 5
        c.move32(REG.BPL1PTH + 16, linePlane(buf, 2));      // plane 5: the line's third bit
    }
    const pal = paletteOf(ui.planes);
    const colOf = (y: number): number => pal[floorCol[y < HALF ? y : SCREEN_H - 1 - y]];
    const scrollOf = (y: number): number => (y & 1) ? ui.offset : 0;    // PF1H only: the mask never moves
    const cfg = maskOf(), rows = maskRows(cfg);
    // what BPL2MOD must be at the end of line y so line y+1 reads the right buffer row
    const modOf = (y: number): number =>
        (y + 1 < SCREEN_H ? maskRowOf(y + 1, cfg) - maskRowOf(y, cfg) : 0) * STRIDE - ROW;
    c.move(REG.BPL1MOD, -ROW);                              // odd planes: back to the start of the same row
    c.move(REG.BPL2MOD, modOf(0));                          // even planes: on to the next mask row, or stay
    c.move(PF2, colOf(0));
    c.move(REG.BPLCON1, scrollOf(0));
    for (let y = 1; y < SCREEN_H; y++) {
        const mirror = y === HALF, colour = colOf(y) !== colOf(y - 1), scroll = scrollOf(y) !== scrollOf(y - 1);
        const mod = modOf(y) !== modOf(y - 1);
        if (!mirror && !colour && !scroll && !mod) continue;
        c.wait(FIRST_LINE + y);                             // hpos 7: before the fetch starts (DDFSTRT 0x38)
        if (mirror) {
            c.move32(REG.BPL1PTH + 4, maskPlane(buf) + (rows - 1) * STRIDE + 2);  // plane 2: the last mask row again
            if (ui.planes === 3) c.move32(REG.BPL1PTH + 12, ZERO_BASE + (rows - 1) * STRIDE + 2);
        }
        if (mirror || mod) c.move(REG.BPL2MOD, modOf(y));   // ... and then back down the rows
        if (scroll) c.move(REG.BPLCON1, scrollOf(y));
        if (colour) c.move(PF2, colOf(y));
    }
    return c.end().words;
}

/** The two 40-byte line planes of a run list. Each run's level is a 16-pixel pattern of colour indices,
 *  locked to column 0: plane 1 carries bit 0 of the index, plane 3 bit 1.
 *  In asm this is `move.w` of the pattern word across the run's words, with a mask at each end. */
function linePlanes(runs: Run[]): Uint8Array[] {
    const out = Array.from({ length: ui.planes }, () => new Uint8Array(ROW));
    for (const r of runs) {
        const w = patterns[r.level];
        for (let x = r.x0; x <= r.x1; x++) {
            const bit = 0x80 >> (x & 7), sh = 15 - (x & 15);
            for (let p = 0; p < w.length; p++) if ((w[p] >>> sh) & 1) out[p][x >> 3] |= bit;
        }
    }
    return out;
}

/** Rebuilds everything that depends on the dither period: the pattern table, the floor gradient and
 *  both copper lists. Called at setup and when the period is changed. */
function rebuild(E: VAmigaHook): void {
    const sh = shadeOf();
    patterns = patternTable(sh);
    thresholds = makeThresholds(sh);
    if (asm.on) asmInputs(E);
    floorCol = floorColours(HALF, K, sh, drawDist());
    E.pokeReg(REG.BPLCON0, ui.planes === 3 ? 0x5600 : 0x3600);  // 5 planes for 3 odd ones: plane 4 comes along
    const pal = paletteOf(ui.planes);
    E.pokeReg(REG.COLOR00, pal[0]);
    for (let i = 1; i <= 7; i++) E.pokeReg(REG.COLOR00 + 2 * i, i < pal.length ? pal[i] : 0x000);
    for (let b = 0; b < 3; b++) {
        const words = copperList(b);
        copperWords = words.length;
        E.writeWords(COP[b], words);
    }
}

// --- the 68000 ray stage (asm mode) ---------------------------------------------------------------
const TABLES = makeTables();
let rayBin: Uint8Array | null = null;
fetch(RAY_URL).then((r) => r.arrayBuffer()).then((b) => { rayBin = new Uint8Array(b); }).catch(() => { rayBin = null; });

/** What the stage reads besides the pose: the twin must check a run against the inputs it actually had. */
interface AsmInputs { map: Uint8Array; th: Uint16Array; patterns: number[][] }
/** CPU per part of one run, % of a frame (beam stamps), and the whole hook as the host timed it. */
interface Parts10 { rays: number; shade: number; planes: number; mask: number; drain: number; hook: number }
interface AsmOut {
    q: QPose; spacing: number; planes: number; words: number[]; runs: Run[]; draw: number; mask: MaskCfg;
    nedges: number; stats: Stats; parts: Parts10; same: boolean; why: string;
}
const asm = {
    on: false, lastFrame: -1, checked: 0, bad: 0, firstBad: '', badList: [] as string[], parts: [] as Parts10[], skips: 0,
    shows: [] as [number, number][],    // (hooks, shows) samples: new pictures per vertical blank
    cur: null as AsmInputs | null,      // the inputs the stage's last finished run used: the twin checks against these
    next: null as AsmInputs | null,     // inputs written since: the run after next uses them
};
/** The hook's last run in % of a frame. A run that overran the frame ends in the next one: add a frame. */
function hookPc(E: VAmigaHook): number {
    let cc = hookCost(E);
    if (cc < 0) cc += FRAME_CLOCKS;
    return cc / FRAME_CLOCKS * 100;
}
const be16 = (c: Uint8Array, a: number): number => (c[a] << 8) | c[a + 1];
const be32 = (c: Uint8Array, a: number): number => ((c[a] << 24) | (c[a + 1] << 16) | (c[a + 2] << 8) | c[a + 3]) >>> 0;
/** Colour clocks from beam stamp a to b (VPOSR:VHPOSR longs), across the end of the frame if need be. */
function stampCc(a: number, b: number): number {
    const pos = (v: number): number => ((v >>> 8) & 0x1FF) * 227 + (v & 0xFF);
    const d = pos(b) - pos(a);
    if (d < 0 && d > -64) return 0;                    // two stamps read close together can jitter by a clock
    return d < 0 ? d + FRAME_CLOCKS : d;
}
const ccPc = (cc: number): number => cc / FRAME_CLOCKS * 100;
const words16 = (a: ArrayLike<number>): number[] => Array.from(a, (v) => v & 0xFFFF);

/** Loads the code, the tables and the map, and makes the stage the host's per-frame hook. */
function asmStart(E: VAmigaHook): boolean {
    if (!rayBin) { log('mazeray.bin not loaded'); return false; }
    E.write32(MAP.STATUS + ST.HOOK, 0);
    E.writeBytes(RAY.CODE, rayBin);
    E.writeWords(RAY.SIN, words16(TABLES.sin));
    E.writeWords(RAY.UTAB, words16(TABLES.u));
    E.writeWords(RAY.RECIP, words16(TABLES.recip));
    E.chip().fill(0, RAY.CTL, RAY.CTL + CTL_BYTES);
    Object.assign(asm, { on: false, lastFrame: -1, checked: 0, bad: 0, firstBad: '', badList: [], parts: [], skips: 0, shows: [], cur: null, next: null });
    asmInputs(E);
    for (let b = 0; b < 3; b++) {                       // the buffers are JS's memory: the stage gets their addresses
        E.write32(RAY.CTL + RC.COP0 + 4 * b, COP[b]);
        E.write32(RAY.CTL + RC.LINE0 + 4 * b, linePlane(b, 0));
        E.write32(RAY.CTL + RC.MASK0 + 4 * b, maskPlane(b));
    }
    E.write16(RAY.CTL + RC.ON, 1);
    pathKey = '';
    asmPose(E, pose, ui.spacing);
    Amigo.setCpuBlits(E, true, CPU_LIST);               // the host blits whatever list the stage points it at
    E.write32(MAP.STATUS + ST.HOOK, RAY.CODE);
    asm.on = true;
    return true;
}
function asmStop(E: VAmigaHook): void {
    E.write32(MAP.STATUS + ST.HOOK, 0);
    E.write16(RAY.CTL + RC.ON, 0);
    asm.on = false;
}
/** Writes the map and the shade tables. The run read this frame still used the old ones. */
function asmInputs(E: VAmigaHook): void {
    const inp: AsmInputs = { map: mapBytes(), th: thresholds, patterns };
    E.writeBytes(RAY.MAP, inp.map);
    E.writeWords(RAY.TH, words16(inp.th));
    E.writeWords(RAY.PAT, patternData(inp.patterns));
    if (asm.on) asm.next = inp; else asm.cur = inp;
}
/** The input for the next run: what the joystick would give the 68000. */
function asmPose(E: VAmigaHook, p: Pose, spacing: number): void {
    const q = quantise(p);
    E.write16(RAY.CTL + RC.PX, q.px);
    E.write16(RAY.CTL + RC.PY, q.py);
    E.write16(RAY.CTL + RC.ANG, q.a);
    E.write16(RAY.CTL + RC.SPACING, spacing);
    E.write16(RAY.CTL + RC.PROF, ui.prof ? 1 : 0);
    E.write16(RAY.CTL + RC.PLANES, ui.planes);
    E.write16(RAY.CTL + RC.SCALE, ui.scale);
    E.write16(RAY.CTL + RC.BAND, ui.band ? 1 : 0);
    E.write16(RAY.CTL + RC.PARTS, ui.parts === 'clear' ? 1 : ui.parts === 'lines' ? 2 : 0);
    E.write16(RAY.CTL + RC.MODE, ui.cpu === 'path' ? 1 : 0);
}
/** The stage's last finished run, if there is a new one, checked against the integer twin. */
function asmRead(E: VAmigaHook): AsmOut | null {
    const c = E.chip(), ctl = RAY.CTL;
    if (E.read32(ctl + RC.MAGIC) >>> 0 !== RAY_MAGIC) return null;
    if (be16(c, ctl + RC.VERSION) !== RAY_VERSION) { log('mazeray.bin is not layout version ' + RAY_VERSION); return null; }
    const frame = E.read32(ctl + RC.FRAME) >>> 0;
    if (frame === asm.lastFrame) return null;
    asm.lastFrame = frame;
    const o = be16(c, ctl + RC.READY) ? RAY.OUT1 : RAY.OUT0;   // the last finished run; the stage may be writing the other
    const q: QPose = { px: be16(c, o + OUT.EPX), py: be16(c, o + OUT.EPY), a: be16(c, o + OUT.EANG) };
    const spacing = be16(c, o + OUT.ESPACING), planes = be16(c, o + OUT.EPLANES);
    const n = be16(c, o + OUT.COUNT);
    const words: number[] = [n];
    for (let i = 0; i < n * SPAN_WORDS; i++) words.push(be16(c, o + OUT.SPANS + 2 * i));
    const nr = be16(c, o + OUT.NRUNS);
    const runWords: number[] = [nr];
    for (let i = 0; i < nr * 3; i++) runWords.push(be16(c, o + OUT.RUNS + 2 * i));
    const draw = be16(c, o + OUT.EDRAW);
    const mode = be16(c, o + OUT.EMODE), pframe = be16(c, o + OUT.PFRAME);
    const mcfg: MaskCfg = { scale: be16(c, o + OUT.ESCALE) === 2 ? 2 : 1, band: be16(c, o + OUT.EBAND) === 1 };
    const partsKey: Parts = (['full', 'clear', 'lines'] as Parts[])[be16(c, o + OUT.EPARTS)] ?? 'full';
    // drawn in place: the line planes and the blit list of buffer `draw` (the stage draws the other one next)
    const planeBytes = Array.from({ length: planes }, (_, p) => c.slice(linePlane(draw, p), linePlane(draw, p) + ROW));
    const list: number[] = [];
    for (let a = E.read32(o + OUT.LIST) >>> 0, guard = 0; guard < 2000; guard++) {
        const k = be16(c, a); list.push(k); a += 2;
        if (!k) break;
        for (let j = 0; j < 2 * k; j++, a += 2) list.push(be16(c, a));
    }
    const stats = { rays: be16(c, o + OUT.RAYS), steps: be16(c, o + OUT.STEPS), cells: be16(c, o + OUT.CELLS) };
    const t0 = be32(c, o + OUT.T_START), t1 = be32(c, o + OUT.T_SPANS), t2 = be32(c, o + OUT.T_RUNS), t3 = be32(c, o + OUT.T_PLANES);
    const t4 = be32(c, o + OUT.T_EDGES), t5 = be32(c, o + OUT.T_DRAIN);
    const parts: Parts10 = {
        rays: ccPc(stampCc(t0, t1)), shade: ccPc(stampCc(t1, t2)), planes: ccPc(stampCc(t2, t3)), mask: ccPc(stampCc(t3, t4)),
        drain: ccPc(stampCc(t4, t5)), hook: 0,
    };
    // the frame's work: its own parts plus waiting for last frame's blits (each part is under a frame; the whole may not be)
    parts.hook = parts.rays + parts.shade + parts.planes + parts.mask + parts.drain;
    asm.skips = E.read32(ctl + RC.SKIPS) >>> 0;
    asm.shows.push([E.read32(ctl + RC.HOOKS) >>> 0, E.read32(ctl + RC.SHOWS) >>> 0]);
    if (asm.shows.length > 60) asm.shows.shift();
    asm.parts.push(parts);
    if (asm.parts.length > 25) asm.parts.shift();

    // the twin, from the same inputs, stage by stage: the first stage that differs is the one reported
    const inp = asm.cur!;
    const ts = newStats();
    const tSpans = buildSpansI(q, spacing, TABLES, inp.map, ts);
    const twin = packSpans(tSpans);
    const firstDiff = (a: number[], b: number[]): number => (a.length !== b.length ? -2 : a.findIndex((v, k) => v !== b[k]));
    let why = '';
    let i = firstDiff(words, twin);
    if (i === -2) why = 'span count ' + n + ' vs twin ' + twin[0];
    else if (i >= 0) why = 'span word ' + i + ': ' + words[i] + ' vs twin ' + twin[i];
    if (mode === 1) {                                   // path: no rays cast; the pose must be the baked one
        const bq = path.bake?.poses[pframe];
        if (!why && (!bq || bq.px !== q.px || bq.py !== q.py || bq.a !== q.a)) why = 'path frame ' + pframe + ' pose ' + JSON.stringify(q) + ' vs baked ' + JSON.stringify(bq);
        if (!why && (stats.rays || stats.steps)) why = 'path frame cast rays';
    } else if (!why && (ts.rays !== stats.rays || ts.steps !== stats.steps || ts.cells !== stats.cells))
        why = 'stats ' + [stats.rays, stats.steps, stats.cells] + ' vs twin ' + [ts.rays, ts.steps, ts.cells];
    if (!why) {
        const tRuns = shadeRunsI(q, tSpans, TABLES, inp.th);
        const tw = packRuns(tRuns);
        i = firstDiff(runWords, tw);
        if (i === -2) why = 'run count ' + nr + ' vs twin ' + tw[0];
        else if (i >= 0) why = 'run word ' + i + ': ' + runWords[i] + ' vs twin ' + tw[i];
        if (!why) {
            const tp = linePlanesI(tRuns, inp.patterns, planes);
            for (let k = 0; k < tp.length && !why; k++)
                if (tp[k] !== planeBytes[(k / ROW) | 0][k % ROW]) why = 'plane byte ' + k + ': ' + planeBytes[(k / ROW) | 0][k % ROW] + ' vs twin ' + tp[k];
        }
        if (!why) {
            const tl = maskListI(tSpans, maskPlane(draw), mcfg, partsKey);
            i = firstDiff(list, tl);
            if (i === -2) why = 'blit list ' + list.length + ' words vs twin ' + tl.length;
            else if (i >= 0) why = 'blit list word ' + i + ': ' + list[i] + ' vs twin ' + tl[i];
        }
    }
    asm.checked++;
    if (asm.next) { asm.cur = asm.next; asm.next = null; }
    const loading = mode === 1 && path.loaded && path.skip > 0 && path.skip--;  // (its time is UNPCC, once)
    const acc = mode === 1 && path.loaded && !loading ? path : mode === 0 && pathLive.on ? pathLive : null;
    if (acc) {                                          // every part, over the whole walk
        acc.n++;
        for (const k of ['rays', 'shade', 'planes', 'mask', 'drain', 'hook'] as (keyof Parts10)[]) {
            acc.sum[k] += parts[k]; acc.max[k] = Math.max(acc.max[k], parts[k]);
        }
    }
    if (why) {
        asm.bad++;
        const line = JSON.stringify(q) + ' sp ' + spacing + ' hook ' + parts.hook.toFixed(1) + '%: ' + why;
        if (!asm.firstBad) asm.firstBad = line;
        if (asm.badList.length < 60) asm.badList.push(line);
    }
    return { q, spacing, planes, words, runs: unpackRuns(runWords), draw, mask: mcfg, nedges: be16(c, o + OUT.NEDGES), stats, parts, same: !why, why };
}
let asmLast: AsmOut | null = null;
// --- asm path: a baked walk the 68000 plays back (maze-live/path.ts) -----------------------------------------
const PATH_FRAMES = 1500;                               // 30 s at 50 fps
const PDATA = 0x030000, PDATA_MAX = 0x8000;             // the packed path
const PBUF = 0x038000, PBUF_MAX = 0x7000;               // where the 68000 unpacks it (up to $3F000)
const zeroParts = (): Parts10 => ({ rays: 0, shade: 0, planes: 0, mask: 0, drain: 0, hook: 0 });
const path = {
    bake: null as Bake | null, packed: 0, gen: 0, loaded: false, unpackOk: null as boolean | null, unpackPc: 0,
    n: 0, sum: zeroParts(), max: zeroParts(), packer: 'none' as Packer,
    skip: 0,                                            // records left to leave out: the run that loaded the path holds the load
};
let pathKey = '';                                       // what the loaded path was baked from: a change rebakes it
/** Live asm on the same walk, for comparison: JS feeds the baked poses one a frame, the 68000 casts them. */
const pathLive = { on: false, i: 0, n: 0, sum: zeroParts(), max: zeroParts(), poses: [] as QPose[] };
/** Bakes the walk for the current map and spacing, packs it, hands it to the 68000 (it unpacks it once). */
function pathSetup(E: VAmigaHook): void {
    const key = mapIndex() + '/' + ui.spacing + '/' + ui.pack;
    if (key === pathKey) return;
    pathKey = key;
    const bakeKey = mapIndex() + '/' + ui.spacing;      // a packer change keeps the bake
    const bake = path.bake && lastBakeKey === bakeKey ? path.bake : bakeWalk(mapIndex(), PATH_FRAMES, ui.spacing, TABLES);
    lastBakeKey = bakeKey;
    const z = packPath(ui.pack, bake.bytes);
    if (bake.bytes.length > PBUF_MAX || z.length > PDATA_MAX) { log('path too big: ' + bake.bytes.length + ' / ' + z.length + ' bytes'); ui.cpu = 'asm'; return; }
    E.writeBytes(PDATA, z);
    Object.assign(path, { bake, packed: z.length, loaded: false, unpackOk: null, unpackPc: 0, n: 0, sum: zeroParts(), max: zeroParts(), packer: ui.pack });
    path.gen = (path.gen + 1) & 0x7FFF;
    E.write32(RAY.CTL + RC.PDATA, PDATA);
    E.write32(RAY.CTL + RC.PLEN, z.length);
    E.write32(RAY.CTL + RC.PBUF, PBUF);
    E.write16(RAY.CTL + RC.PACKER, ui.pack === 'lz4' ? 1 : ui.pack === 'lzg' ? 2 : 0);
    E.write16(RAY.CTL + RC.PATHGEN, path.gen);
    asmLast = null;
}
let lastBakeKey = '';
/** Path mode: bake when needed; once the 68000 has unpacked it, check every byte and read the time it took. */
function pathCheck(E: VAmigaHook): void {
    if (ui.cpu !== 'path') return;
    pathSetup(E);
    if (path.loaded || !path.bake) return;
    if ((E.read16(RAY.CTL + RC.PLOADED) & 0x7FFF) !== path.gen) return;
    path.loaded = true;
    path.skip = 2;
    const c = E.chip(), b = path.bake.bytes;
    path.unpackOk = b.every((v, k) => c[PBUF + k] === v);
    path.unpackPc = ccPc(E.read32(RAY.CTL + RC.UNPCC) >>> 0);
    if (!path.unpackOk) log('path unpacked by the 68000 differs from the baked bytes');
}
function pathInfo(E: VAmigaHook): Record<string, unknown> {
    const b = path.bake, secs = PATH_FRAMES / 50, n = path.n || 1;
    const avg = Object.fromEntries(Object.entries(path.sum).map(([k, v]) => [k, v / n]));
    return {
        on: ui.cpu === 'path', packer: path.packer, loaded: path.loaded, unpackOk: path.unpackOk, unpackPc: path.unpackPc,
        frames: b?.poses.length ?? 0, spans: b ? b.spans / b.poses.length : 0,
        rawPerSec: b ? b.rawBytes / secs : 0, unpackedPerSec: b ? b.bytes.length / secs : 0, packedPerSec: path.packed / secs,
        played: path.n, avg, max: { ...path.max }, fps: asmFps(), pframes: E.read16(RAY.CTL + RC.PFRAMES),
        live: { on: pathLive.on, played: pathLive.n, avg: Object.fromEntries(Object.entries(pathLive.sum).map(([k, v]) => [k, v / (pathLive.n || 1)])),
            max: { ...pathLive.max } },
    };
}

/** New pictures per second over the last samples (50 vertical blanks a second). */
function asmFps(n = 25): number {
    const a = asm.shows, k = Math.min(n, a.length - 1);
    if (k < 1) return 0;
    const [h0, s0] = a[a.length - 1 - k], [h1, s1] = a[a.length - 1];
    return h1 > h0 ? (s1 - s0) / (h1 - h0) * 50 : 0;
}

function render(E: VAmigaHook, p: Pose, spacing: number): Frame {
    let stats = newStats();
    let cam = camOf(p);
    let spans: Span[];
    let out: AsmOut | null = null;
    if (isAsm() && asm.on) {
        out = asmRead(E) ?? asmLast;
        asmPose(E, p, spacing);                         // the input for the stage's next run
    }
    if (isAsm() && asm.on) {
        // the 68000 drew it all and shows it itself: this frame is only its record, with the float model's
        // edges (equal to the twin's: fxtests/tools/checkedges.ts) for the picture checks
        if (out) asmLast = out;
        const o = out ?? { q: quantise(p), spacing, runs: [], words: [0], draw: S.draw, mask: maskOf(), stats, same: true } as unknown as AsmOut;
        const ps = poseOf(o.q), sp = toSpans(unpackSpans(o.words));
        return {
            pose: ps, spans: sp, runs: o.runs, edges: edgePlans(sp, o.mask), stats: o.stats, draw: o.draw, spacing: o.spacing,
            shade: shadeOf(), offset: ui.offset, mask: o.mask, asm: out,
        };
    }
    spans = buildSpans(cam, spacing, stats);
    const runs = shadeRuns(cam, spans, shadeOf());
    const edges = edgePlans(spans, maskOf());
    const planes = linePlanes(runs);
    planes.forEach((bytes, i) => E.writeBytes(linePlane(S.draw, i), bytes));
    E.writeWords(CPU_LIST, Amigo.cpuBlitList(maskBlits(edges, maskPlane(S.draw), maskOf(), ui.parts)));
    Amigo.setCpuBlits(E, true, CPU_LIST);
    // the display shows the buffers drawn in the previous frame: its copper list is already in memory
    E.pokeReg(REG.COP1LCH, COP[S.done] >>> 16);
    E.pokeReg(REG.COP1LCL, COP[S.done] & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    const f: Frame = {
        pose: p, spans, runs, edges, stats, draw: S.draw, spacing: out ? out.spacing : spacing,
        shade: shadeOf(), offset: ui.offset, mask: maskOf(), asm: out,
    };
    [S.draw, S.done] = [S.done, S.draw];
    return f;
}

function setup(E: VAmigaHook): void {
    E.chip().fill(0, LINE_BASE, ZERO_BASE + HALF * STRIDE);     // includes plane 4's buffer, which stays zero
    E.chip().fill(0, maskPlane(2), maskPlane(2) + HALF * STRIDE);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0040);                         // playfield 2 in front of playfield 1
    E.pokeReg(REG.DIWSTRT, 0x2C81);                         // 320 x 180
    E.pokeReg(REG.DIWSTOP, 0xE0C1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    rebuild(E);
}

// --- cost ---------------------------------------------------------------------------------------
const lineCost = (st: Status): number => { const d = st.end - st.start; return d < 0 ? d + LINES_PER_FRAME : d; };
/** The list did not fit in a frame: it started late (the previous frame was still running) or ran past the end. */
const late = (st: Status): boolean => {
    let limit = 10;                                     // asm mode: the list starts after the ray stage
    if (asm.on) limit += (E_ ? (E_.read32(MAP.STATUS + ST.HEND) >>> 8) & 0x1FF : 0);
    return st.start > limit || st.end < st.start;
};
let E_: VAmigaHook | null = null;
const pc = (lines: number): number => lines / LINES_PER_FRAME * 100;
const recent: number[] = [];
let lateFrames = 0;

// --- the picture the hardware gives, as colour classes ------------------------------------------------
// Pixels whose red is further than this from the colour they were read as: the classifier is guessing,
// so the picture compare would be meaningless. Counted and reported rather than passed over.
const CLASS_SLACK = 6;
let classOdd = 0;

function classes(pic: Uint32Array): Uint8Array {
    const red = classRed(ui.planes);
    const out = new Uint8Array(W * SCREEN_H);
    classOdd = 0;
    for (let i = 0; i < out.length; i++) {
        const r = pic[i] & 0xFF;
        let best = 0;
        for (let c = 1; c < red.length; c++) if (Math.abs(red[c] - r) < Math.abs(red[best] - r)) best = c;
        if (Math.abs(red[best] - r) > CLASS_SLACK) classOdd++;
        out[i] = best;
    }
    return out;
}
const countDiff = (a: Uint8Array, b: Uint8Array): number => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// --- Verify -------------------------------------------------------------------------------------------
// frames per pose: the picture lags the data by 2; in asm mode the span list adds one more
const hold = (): number => (isAsm() ? 6 : 4);   // asm: up to 2 frames from pose to picture (blits overlap the next frame)
interface Row {
    spacing: number; cost: number; late: boolean; rays: number; steps: number; cells: number; spans: number; runs: number; edges: number;
    cols: number; maskPx: number; compPx: number; hwPx: number; picPx: number; clashes: number; odd: number;
    cpu: Parts10 | null; asmBad: number;    // asm mode: CPU per part (% of frame) and whether the run differed from the twin
}
interface VerifyTask { poses: Pose[]; spacings: number[]; si: number; pi: number; held: number; rows: Row[]; }
let task: VerifyTask | null = null;

function measure(E: VAmigaHook, st: Status, f: Frame, pic: () => Uint8Array): Row {
    const cam = camOf(f.pose);
    const t = truth(cam, f.shade);
    const levels = levelColumns(f.runs);
    const { mask, clashes } = modelMask(f.edges, f.mask);
    const tm = truthMask(t.ceil, f.mask);
    let cols = 0;
    for (let x = 0; x < W; x++) if (levels[x] !== t.level[x]) cols++;
    const wantCol = new Uint8Array(W);
    for (let x = 0; x < W; x++) wantCol[x] = colourAt(t.level[x], x, f.shade);
    const mine = composite(wallColours(f.runs, f.shade), floorCol, maskAt(mask, f.mask), f.offset);
    const want = composite(wantCol, floorCol, maskAt(tm, f.mask), f.offset);
    return {
        spacing: f.spacing, cost: pc(lineCost(st)), late: late(st), rays: f.stats.rays, steps: f.stats.steps, cells: f.stats.cells,
        spans: f.spans.length, runs: f.runs.length, edges: f.edges.plans.length, cols,
        maskPx: diffCount(mask, tm), compPx: countDiff(mine, want),
        hwPx: diffCount(readMask(E.chip(), maskPlane(f.draw), f.mask), mask), picPx: countDiff(pic(), mine), clashes,
        odd: classOdd, cpu: f.asm ? f.asm.parts : null, asmBad: f.asm && !f.asm.same ? 1 : 0,
    };
}

function startVerify(): void {
    task = { poses: testPoses(24), spacings: [8, 16, 32], si: 0, pi: 0, held: 0, rows: [] };
    $('out').textContent = 'verifying...';
}

function finishVerify(t: VerifyTask): void {
    const copPc = copperWords / 2 / 100 * 0.35;             // measured on OUTRedux: ~0.35% of a frame per 100 copper instructions
    const out: string[] = ['Verify: ' + t.poses.length + ' fixed poses per ray distance, ' + W + ' x ' + SCREEN_H + ' px = ' + W * SCREEN_H + ' px',
        ui.planes + ' playfield-1 planes (' + greysOf(ui.planes) + ' greys), dither period ' + ui.period + ' px, ' +
        (ui.clean ? 'clean levels' : levelsOf(shadeOf()) + ' levels') + '; line offset ' + (ui.offset || 'off'),
        'mask ' + maskRows(maskOf()) + ' rows (scale ' + ui.scale + '), band fill ' + (ui.band ? 'on' : 'off'),
        'cost = the blitter list (CPU fed), % of the 313-line frame. The copper list (display + the static',
        'floor gradient) is ' + copperWords / 2 + ' instructions: about ' + copPc.toFixed(2) + '% of a frame, estimated, not measured here.',
        isAsm() ? 'CPU: ' + ui.cpu + ' - the whole frame on the 68000, cost from beam stamps per part' : 'CPU: god - JS does the CPU work, no CPU cost measured', ''];
    if (isAsm()) {
        out.push('CPU on the 68000, % of the 313-line frame, avg / worst (the blits run alongside; wait = waiting for last frame\'s blits)',
            'rays |        rays |       shade |      planes |        mask | wait blits |  whole hook | different from the twin');
        for (const sp of t.spacings) {
            const r = t.rows.filter((x) => x.spacing === sp && x.cpu), n = r.length || 1;
            const f2 = (k: keyof Parts10): string => (r.reduce((a, x) => a + x.cpu![k], 0) / n).toFixed(1) + ' / ' + Math.max(0, ...r.map((x) => x.cpu![k])).toFixed(1);
            out.push(String(sp).padStart(4) + ' | ' + f2('rays').padStart(11) + ' | ' + f2('shade').padStart(11) + ' | ' + f2('planes').padStart(11) +
                ' | ' + f2('mask').padStart(11) + ' | ' + f2('drain').padStart(10) + ' | ' + f2('hook').padStart(11) + ' | ' + t.rows.filter((x) => x.spacing === sp && x.asmBad).length + ' of ' + t.rows.filter((x) => x.spacing === sp).length);
        }
        out.push('');
    }
    out.push('rays | cost avg / max | rays | grid steps | cell checks | spans | runs | edges | late');
    const rows2: string[] = [];
    for (const sp of t.spacings) {
        const r = t.rows.filter((x) => x.spacing === sp), n = r.length;
        const avg = (k: keyof Row): number => r.reduce((a, x) => a + (x[k] as number), 0) / n;
        const mx = (k: keyof Row): number => Math.max(...r.map((x) => x[k] as number));
        out.push(String(sp).padStart(4) + ' | ' + (avg('cost').toFixed(1) + ' / ' + mx('cost').toFixed(1)).padStart(14) + ' | ' +
            avg('rays').toFixed(0).padStart(4) + ' | ' + avg('steps').toFixed(0).padStart(10) + ' | ' + (avg('cells').toFixed(1) + ' / ' + mx('cells')).padStart(11) + ' | ' + avg('spans').toFixed(1).padStart(5) + ' | ' +
            (avg('runs').toFixed(1) + '/' + mx('runs')).padStart(8) + ' | ' + avg('edges').toFixed(1).padStart(5) + ' | ' + r.filter((x) => x.late).length);
        rows2.push(String(sp).padStart(4) + ' | ' + (avg('cols').toFixed(2) + ' / ' + mx('cols')).padStart(15) + ' | ' +
            (avg('maskPx').toFixed(1) + ' / ' + mx('maskPx')).padStart(17) + ' | ' + (avg('compPx').toFixed(1) + ' / ' + mx('compPx')).padStart(19) + ' | ' +
            String(mx('hwPx')).padStart(5) + ' | ' + String(mx('picPx')).padStart(6) + ' | ' + String(mx('clashes')).padStart(6) +
            ' | ' + String(mx('odd')).padStart(7));
    }
    out.push('', 'rays | wrong level columns | mask px vs truth | picture px vs truth | hw-model | pic-model | clashes | unclear',
        '     |     avg / worst     |    avg / worst    |     avg / worst     |  worst   |   worst   |  worst  |  worst');
    out.push(...rows2);
    if (isAsm())
        out.push('', 'all runs checked while verifying and before: ' + asm.checked + ', different: ' + asm.bad + (asm.firstBad ? ' (first: ' + asm.firstBad + ')' : '') +
            '; runs with no buffer free: ' + asm.skips + '; new pictures: ' + asmFps(60).toFixed(1) + ' fps');
    $('out').textContent = out.join('\n');
}

// --- the frame hook -----------------------------------------------------------------------------------
function frame(E: VAmigaHook, pic: () => Uint8Array): void {
    S.frame++;
    const st = Amigo.status(E);                             // the previous frame's list
    if (pending) { rebuild(E); pending = false; }
    if (isAsm() && !asm.on) { if (!asmStart(E)) ui.cpu = 'god'; }
    else if (ui.cpu === 'god' && asm.on) asmStop(E);
    if (mapDirty && asm.on) { asmInputs(E); mapDirty = false; asmLast = null; pathKey = ''; }
    if (asm.on) pathCheck(E);
    if (S.frame > 2) { recent.push(lineCost(st)); if (recent.length > 25) recent.shift(); if (late(st)) lateFrames++; }
    let spacing = ui.spacing;
    if (task) {
        spacing = task.spacings[task.si];
        pose = task.poses[task.pi];
        if (task.held === hold() - 1 && last) task.rows.push(measure(E, st, last, pic));
        if (++task.held >= hold()) {
            task.held = 0;
            if (++task.pi >= task.poses.length) { task.pi = 0; task.si++; }
            if (task.si >= task.spacings.length) { finishVerify(task); task = null; }
        }
    } else if (pathLive.on && ui.cpu === 'asm' && pathLive.poses.length) {
        pose = poseOf(pathLive.poses[pathLive.i++ % pathLive.poses.length]);
    } else {
        const turn = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
        const fwd = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
        const side = (keys.has('s') ? 1 : 0) - (keys.has('a') ? 1 : 0);      // strafe: a left, s right
        if (turn || fwd || side) pose = walk(pose, fwd * 0.04, side * 0.04, turn * 0.035);
    }
    last = render(E, pose, spacing);
    if (!task && S.frame % 10 === 0) showStatus(last);
}

let mapDirty = false;
function showStatus(f: Frame): void {
    const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const mx = recent.length ? Math.max(...recent) : 0;
    const ap = asm.parts, an = ap.length || 1;
    const av = (k: keyof Parts10): string => (ap.reduce((a, x) => a + x[k], 0) / an).toFixed(1);
    const pinfo = ui.cpu === 'path' && path.bake
        ? 'path ' + path.packer + ' ' + Math.round(path.packed / (PATH_FRAMES / 50)) + ' B/s (' + Math.round((path.packed / path.bake.rawBytes - 1) * 100) +
          '%), unpack ' + path.unpackPc.toFixed(0) + '% once' + (path.unpackOk === false ? ' BAD' : '') + ' | '
        : '';
    const cpu = asm.on && ap.length
        ? pinfo + 'CPU (' + ui.cpu + ') ' + av('hook') + '% (max ' + Math.max(...ap.map((x) => x.hook)).toFixed(1) + '%): rays ' + av('rays') + ' shade ' + av('shade') +
          ' planes ' + av('planes') + ' mask ' + av('mask') + ' wait ' + av('drain') + ' | ' + asmFps().toFixed(1) + ' fps | asm=twin ' +
          (asm.checked - asm.bad) + '/' + asm.checked + ' | '
        : 'CPU (god) | ';
    $('status').textContent = cpu + 'blitter ' + pc(avg).toFixed(1) + '% (max ' + pc(mx).toFixed(1) + '%) | rays ' + f.stats.rays + ' steps ' + f.stats.steps +
        ' spans ' + f.spans.length + ' edges ' + f.edges.plans.length +
        ' band ' + f.edges.lo + '-' + f.edges.hi + '/' + maskRows(f.mask) + ' | late ' + lateFrames;
}

// --- page ----------------------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };

$<HTMLSelectElement>('rays').onchange = (e) => { ui.spacing = Number((e.target as HTMLSelectElement).value); };
$<HTMLSelectElement>('period').onchange = (e) => { ui.period = Number((e.target as HTMLSelectElement).value) as Period; pending = true; };
$<HTMLSelectElement>('levels').onchange = (e) => { ui.clean = (e.target as HTMLSelectElement).value === 'clean'; pending = true; };
$<HTMLSelectElement>('offset').onchange = (e) => { ui.offset = Number((e.target as HTMLSelectElement).value); pending = true; };
$<HTMLSelectElement>('planes').onchange = (e) => { ui.planes = Number((e.target as HTMLSelectElement).value) as Planes; pending = true; };
$<HTMLSelectElement>('map').onchange = (e) => { pose = setMap(Number((e.target as HTMLSelectElement).value)); mapDirty = true; };
$<HTMLSelectElement>('cpu').onchange = (e) => { ui.cpu = (e.target as HTMLSelectElement).value as Cpu; };
$<HTMLSelectElement>('pack').onchange = (e) => { ui.pack = (e.target as HTMLSelectElement).value as Packer; };
$<HTMLSelectElement>('scale').onchange = (e) => { ui.scale = Number((e.target as HTMLSelectElement).value) as 1 | 2; pending = true; };
$<HTMLSelectElement>('band').onchange = (e) => { ui.band = (e.target as HTMLSelectElement).value === '1'; pending = true; };
$('verify').onclick = () => startVerify();

const MOVE_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 's'];
function hookKeys(win: Window): void {
    const norm = (k: string): string => (k.length === 1 ? k.toLowerCase() : k);
    win.addEventListener('keydown', (e) => {
        const k = norm(e.key);
        if (MOVE_KEYS.includes(k)) { keys.add(k); e.preventDefault(); }
    });
    win.addEventListener('keyup', (e) => { keys.delete(norm(e.key)); });
}
hookKeys(window);

Amigo.boot($<HTMLIFrameElement>('emu'), 'host.adf', log)
    .then((w) => {
        const E = w.vAmigaHook;
        E_ = E;
        hookKeys(w as unknown as Window);
        const reader = Amigo.pictureReader(w);
        const buf = new Uint32Array(Amigo.PIC_W * Amigo.PIC_H);
        const grab = (): Uint32Array => { reader.read(buf); return buf.subarray(0, W * SCREEN_H); };
        const pic = (): Uint8Array => classes(grab());
        let first = true;
        E.onFrame(() => {
            if (first) {
                setup(E);
                frame(E, pic);
                E.pokeReg(REG.DMACON, 0x83C0);              // DMA, bitplanes, copper, blitter
                first = false;
                return;
            }
            frame(E, pic);
        });
        // for automated runs: the page exposes its tasks and the picture (320 x 180 RGBA, 1:1)
        (window as unknown as Record<string, unknown>).mazeLive = {
            startVerify, setParts: (p: Parts) => { ui.parts = p; },
            set: (k: 'period' | 'clean' | 'offset' | 'planes' | 'scale' | 'band', v: number | boolean) => {
                (ui as unknown as Record<string, unknown>)[k] = v; pending = true;
            },
            setMap: (i: number) => { pose = setMap(i); mapDirty = true; }, out: () => $('out').textContent, status: () => Amigo.status(E),
            setCpu: (c: Cpu) => { ui.cpu = c; }, setProf: (on: boolean) => { ui.prof = on; }, setPack: (p: Packer) => { ui.pack = p; },
            pathInfo: () => pathInfo(E),
            peek: (a: number, n: number) => Array.from(E.chip().slice(a, a + n)),
            setLivePath: (on: boolean) => {                 // live asm on the built-in walk (current map and spacing)
                Object.assign(pathLive, { on, i: 0, n: 0, sum: zeroParts(), max: zeroParts(),
                    poses: on ? bakeWalk(mapIndex(), PATH_FRAMES, ui.spacing, TABLES).poses : [] });
            },
            asmInfo: () => ({ on: asm.on, checked: asm.checked, bad: asm.bad, firstBad: asm.firstBad, badList: [...asm.badList], parts: [...asm.parts], skips: asm.skips,
                fps: asmFps(), hooks: E.read32(RAY.CTL + RC.HOOKS) >>> 0, shows: E.read32(RAY.CTL + RC.SHOWS) >>> 0,
                last: asmLast ? { q: asmLast.q, spacing: asmLast.spacing, stats: asmLast.stats, same: asmLast.same, parts: asmLast.parts, runs: asmLast.runs.length,
                    spans: asmLast.words[0], edges: asmLast.nedges } : null,
                hook: hookPc(E) }),
            prof: () => {                               // the last run's per-ray timings: column, steps, colour clocks
                const c = E.chip(), n = (c[RAY.PROF] << 8) | c[RAY.PROF + 1], pos = (v: number): number => ((v >>> 8) & 0x1FF) * 227 + (v & 0xFF);
                const out: [number, number, number][] = [];
                for (let i = 0; i < n; i++) {
                    const a = RAY.PROF + 2 + i * 12;
                    out.push([(c[a] << 8) | c[a + 1], (c[a + 2] << 8) | c[a + 3], pos(E.read32(a + 8) >>> 0) - pos(E.read32(a + 4) >>> 0)]);
                }
                return out;
            },
            setPose: (x: number, y: number, yaw: number) => { pose = { x, y, yaw }; },
            pose: () => pose, classes: () => Array.from(pic()),
            rgba: () => { const g = grab(); return Array.from(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)); },
        };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
