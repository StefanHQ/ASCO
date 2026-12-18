/*
 * Test 12: maze roll (outside the editor)
 * Test 10's maze, rolled around the view axis:
 *   - The drawing does part of the roll: rays over a 400-column buffer with an x zoom, walls still
 *     vertical columns (one line-plane row, repeated), roof and floor edges moved (maze-roll/roll.ts).
 *   - The copper does the rest: a horizontal shear, one whole pixel a line (BPLCON1 for pixels, the
 *     modulo for whole words). 400 px leaves +-40 px of shear: +-24 degrees.
 *   - The floor is not the roof mirrored any more: one full-height mask holds both outlines, one fill.
 * CPU god: JS does the CPU work (floats). CPU asm: the 68000 does the whole frame in roll mode
 * (fxtests/asm/mazeray.s, CTL RMODE = 1): rays, shading, line planes, the mask's blit list, the copper
 * list, the buffers. JS writes the pose and the roll and checks every run against the integer twin
 * (maze-roll/fixed-roll.ts) word for word: spans, runs, line planes, blit list, copper list.
 * Verify: hardware vs model (mask and picture), model vs the per-column truth, the picture vs a 3D truth,
 * blitter cost and (asm) CPU per part in % of the frame.
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook, Status } from '../amigo/src/amigo';
import { FRAME_CLOCKS } from '../amigo/src/player';
import { HALF, K, setMap, startPose, drawDist, camOf, walk, shadeRuns, testPoses, newStats, type Pose, type Run, type Stats } from './maze-live/maze';
import { paletteOf, classRed, colourAt, floorColours, patternTable, type Shade } from './maze-live/dither';
import { makeTables, mapBytes, quantise, poseOf, makeThresholds, patternData, shadeRunsI, packSpans, packRuns, SPAN_WORDS, type QPose } from './maze-live/fixed';
import { RAY, RC, OUT, CTL_BYTES, RAY_MAGIC, RAY_VERSION } from './maze-live/asmmap';
import type { RowPlan } from './maze-live/mask90';
import {
    rollOf, buildSpansRoll, edgesRoll, maskBlitsRollErase, modelMaskRoll, truthRoll, truthMaskRoll, diffRoll, readMaskRoll,
    screenTruth, onScreen, offsOf, fetchOf, BW, BH, SHOW, PAD, STRIDE, FETCH, GW, MAX_DEG,
    type Roll, type REdges, type Grid,
} from './maze-roll/roll';
import {
    makeU4, rollK, rollSteps, buildSpansRollI, linePlanesRollI, maskListRollEraseI, copperRollI, edgesRollI, withPts, offI,
    LINE_STRIDE, LINE_GROUP_WORDS, type RollK,
} from './maze-roll/fixed-roll';

const { MAP, ST, REG, LINES_PER_FRAME } = Amigo;
const RAY_URL = new URL('../fxtests/prebuilt/mazeray.bin', import.meta.url).href;

// chip RAM used by this test (three buffers: the asm shows one, feeds one's blits, draws one)
const COP = [MAP.COPPER_BIG_A, MAP.COPPER_BIG_B, 0x044000];    // per buffer: the shear depends on the roll
const CPU_LIST = 0x0B0000;
const LINE_BASE = 0x011000, MASK_BASE = 0x012000;
const linePlane = (b: number, p: number): number => LINE_BASE + b * 0x100 + p * LINE_STRIDE;   // one 52-byte row a plane
const maskPlane = (b: number): number => MASK_BASE + b * 0x2800;                                // 180 rows of 52 bytes
const EDGE = 0x01A000;                                      // the edge plane: lines only, erased by drawing them again
const CHIP_END = EDGE + 0x2800;
const FIRST_LINE = 0x2C;
const PF2 = REG.COLOR00 + 2 * 9;                            // the mask's colour: floor and ceiling
const V_SHOWN = 164;                                        // mazeray.s private: the buffer on show + 1

const SH: Shade = { period: 8, clean: false, planes: 2 };
type Floor = 'flat' | 'bands';
type Cpu = 'god' | 'asm';
const ui = { spacing: 32, roll: 0, floor: 'flat' as Floor, cpu: 'god' as Cpu };
const S = { frame: 0, draw: 0, done: 1 };
let pose: Pose = startPose();
const keys = new Set<string>();

const pal = paletteOf(SH.planes);
const patterns = patternTable(SH);
let floorCol = floorColours(HALF, K, SH, drawDist());
/** The floor / ceiling colour index of a screen line. bands (god mode): test 10's gradient, per line, so
 *  it cannot follow a tilted horizon. flat: one colour. The asm draws flat only. */
const colIdx = (y: number): number => ui.floor === 'bands' && ui.cpu === 'god' ? floorCol[y < HALF ? y : BH - 1 - y] : floorCol[HALF >> 1];

// --- one frame ---------------------------------------------------------------------------------------
interface Parts12 { rays: number; shade: number; planes: number; mask: number; copper: number; drain: number; busy: number }
interface Frame {
    pose: Pose; roll: Roll; nspans: number; runs: Run[]; edges: REdges; stats: Stats; draw: number; spacing: number;
    cop: number;                // copper instructions of its list
    offs: ArrayLike<number>;    // the shear of every line
    cpu: Parts12 | null;        // asm: CPU per part, % of a frame
    same: boolean;              // asm: the run equals the twin
}
let last: Frame | null = null;
let godOld: RowPlan[] = [];                                 // god mode: the lines last frame drew into the edge plane

/** God mode's copper list of one buffer (the asm writes its own: rollcop, twin copperRollI). */
function copperList(b: number, r: Roll): number[] {
    const c = new Amigo.Copper();
    const offs = offsOf(r), f0 = fetchOf(offs[0]);
    c.move32(REG.BPL1PTH, linePlane(b, 0) + 2 * f0.wp);
    c.move32(REG.BPL1PTH + 4, maskPlane(b) + 2 * f0.wp);
    c.move32(REG.BPL1PTH + 8, linePlane(b, 1) + 2 * f0.wp);
    const con1 = (d: number): number => d | (d << 4);
    const mods = (y: number): [number, number] => {
        const a = fetchOf(offs[y]).wp, n = y + 1 < BH ? fetchOf(offs[y + 1]).wp : a;
        return [2 * (n - a) - FETCH, STRIDE - FETCH + 2 * (n - a)];
    };
    let [m1, m2] = mods(0), d = f0.d, col = pal[colIdx(0)];
    c.move(REG.BPL1MOD, m1).move(REG.BPL2MOD, m2).move(REG.BPLCON1, con1(d)).move(PF2, col);
    for (let y = 1; y < BH; y++) {
        const dy = fetchOf(offs[y]).d, [n1, n2] = mods(y), cy = pal[colIdx(y)];
        if (dy === d && n1 === m1 && n2 === m2 && cy === col) continue;
        c.wait(FIRST_LINE + y);
        if (dy !== d) c.move(REG.BPLCON1, con1(dy));
        if (n1 !== m1) c.move(REG.BPL1MOD, n1);
        if (n2 !== m2) c.move(REG.BPL2MOD, n2);
        if (cy !== col) c.move(PF2, cy);
        [d, m1, m2, col] = [dy, n1, n2, cy];
    }
    return c.end().words;
}

/** God mode's two wall line planes; the pattern is locked to the buffer column, so it tilts with the walls. */
function linePlanes(runs: Run[]): Uint8Array[] {
    const out = [new Uint8Array(STRIDE), new Uint8Array(STRIDE)];
    for (const r of runs) {
        const w = patterns[r.level];
        for (let x = r.x0; x <= r.x1; x++) {
            const px = x + PAD, bit = 0x80 >> (px & 7), sh = 15 - (x & 15);
            for (let p = 0; p < w.length; p++) if ((w[p] >>> sh) & 1) out[p][px >> 3] |= bit;
        }
    }
    return out;
}

function renderGod(E: VAmigaHook, p: Pose, spacing: number): Frame {
    const stats = newStats(), roll = rollOf(ui.roll), cam = camOf(p);
    const spans = buildSpansRoll(cam, spacing, stats, roll);
    const runs = shadeRuns(cam, spans, SH);
    const edges = edgesRoll(spans);
    linePlanes(runs).forEach((bytes, i) => E.writeBytes(linePlane(S.draw, i), bytes));
    E.writeWords(CPU_LIST, Amigo.cpuBlitList(maskBlitsRollErase(edges, godOld, EDGE, maskPlane(S.draw))));
    godOld = edges.plans;
    Amigo.setCpuBlits(E, true, CPU_LIST);
    const cop = copperList(S.draw, roll);
    E.writeWords(COP[S.draw], cop);
    E.pokeReg(REG.COP1LCH, COP[S.done] >>> 16);             // show what the previous frame drew
    E.pokeReg(REG.COP1LCL, COP[S.done] & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    const f: Frame = { pose: p, roll, nspans: spans.length, runs, edges, stats, draw: S.draw, spacing, cop: cop.length / 2, offs: offsOf(roll), cpu: null, same: true };
    [S.draw, S.done] = [S.done, S.draw];
    return f;
}

// --- asm mode ------------------------------------------------------------------------------------------
let rayBin: Uint8Array | null = null;
fetch(RAY_URL).then((r) => r.arrayBuffer()).then((b) => { rayBin = new Uint8Array(b); }).catch(() => { rayBin = null; });
const TABLES = makeTables(), U4 = makeU4(), TH = makeThresholds(SH);
const asm = {
    on: false, lastFrame: -1, checked: 0, bad: 0, badList: [] as string[], parts: [] as Parts12[], shows: [] as [number, number][],
    quiet: 0,                   // runs not to check (their inputs changed under them)
    mapData: mapBytes(),
    prevFrame: -1, prevPlans: [] as RowPlan[],  // the run before: its lines are the ones the next list erases
};
let asmLast: Frame | null = null;
const be16 = (c: Uint8Array, a: number): number => (c[a] << 8) | c[a + 1];
const be32 = (c: Uint8Array, a: number): number => ((c[a] << 24) | (c[a + 1] << 16) | (c[a + 2] << 8) | c[a + 3]) >>> 0;
const s16 = (v: number): number => (v << 16) >> 16;
const words16 = (a: ArrayLike<number>): number[] => Array.from(a, (v) => v & 0xFFFF);
function stampCc(a: number, b: number): number {
    const pos = (v: number): number => ((v >>> 8) & 0x1FF) * 227 + (v & 0xFF);
    const d = pos(b) - pos(a);
    if (d < 0 && d > -64) return 0;
    return d < 0 ? d + FRAME_CLOCKS : d;
}
const ccPc = (cc: number): number => cc / FRAME_CLOCKS * 100;
/** The first index where two word lists differ, or -1. */
function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) if ((a[i] ?? -1) !== (b[i] ?? -1)) return i;
    return -1;
}

function asmStart(E: VAmigaHook): boolean {
    if (!rayBin) { log('mazeray.bin not loaded'); return false; }
    E.write32(MAP.STATUS + ST.HOOK, 0);
    E.writeBytes(RAY.CODE, rayBin);
    E.writeWords(RAY.SIN, words16(TABLES.sin));
    E.writeWords(RAY.UTAB, words16(TABLES.u));
    E.writeWords(RAY.U4, words16(U4));
    E.writeWords(RAY.RECIP, words16(TABLES.recip));
    E.writeWords(RAY.TH, words16(TH));
    E.writeWords(RAY.PAT, patternData(patterns));
    asm.mapData = mapBytes();
    E.writeBytes(RAY.MAP, asm.mapData);
    E.chip().fill(0, RAY.CTL, RAY.CTL + CTL_BYTES);
    E.chip().fill(0, LINE_BASE, CHIP_END);
    Object.assign(asm, { lastFrame: -1, checked: 0, bad: 0, badList: [], parts: [], shows: [], quiet: 2, prevFrame: -1, prevPlans: [] });
    for (let b = 0; b < 3; b++) {
        E.write32(RAY.CTL + RC.COP0 + 4 * b, COP[b]);
        E.write32(RAY.CTL + RC.LINE0 + 4 * b, linePlane(b, 0));
        E.write32(RAY.CTL + RC.MASK0 + 4 * b, maskPlane(b));
    }
    E.write16(RAY.CTL + RC.PLANES, 2);
    E.write16(RAY.CTL + RC.SCALE, 1);
    E.write16(RAY.CTL + RC.RMODE, 1);
    E.write32(RAY.CTL + RC.EDGE, EDGE);
    E.write16(RAY.CTL + RC.ON, 1);
    asmPose(E, pose, ui.spacing);
    E.pokeReg(PF2, pal[colIdx(0)]);                         // flat: the asm's lists write no colour
    Amigo.setCpuBlits(E, true, CPU_LIST);
    E.write32(MAP.STATUS + ST.HOOK, RAY.CODE);
    asm.on = true;
    return true;
}
function asmStop(E: VAmigaHook): void {
    E.write32(MAP.STATUS + ST.HOOK, 0);
    E.write16(RAY.CTL + RC.ON, 0);
    asm.on = false;
    E.chip().fill(0, EDGE, CHIP_END);                       // god mode starts on a clean edge plane
    godOld = [];
}
/** The input for the next run: what the joystick would give the 68000. */
function asmPose(E: VAmigaHook, p: Pose, spacing: number): void {
    const q = quantise(p);
    E.write16(RAY.CTL + RC.PX, q.px);
    E.write16(RAY.CTL + RC.PY, q.py);
    E.write16(RAY.CTL + RC.ANG, q.a);
    E.write16(RAY.CTL + RC.SPACING, spacing);
    E.write16(RAY.CTL + RC.ROLL, rollSteps(ui.roll) & 0xFFFF);
}

/** The stage's last finished run, if new, checked word for word against the twin on the inputs it echoes. */
function asmRead(E: VAmigaHook): Frame | null {
    const c = E.chip(), ctl = RAY.CTL;
    if (be32(c, ctl + RC.MAGIC) !== RAY_MAGIC) return null;
    if (be16(c, ctl + RC.VERSION) !== RAY_VERSION) { log('mazeray.bin is not layout version ' + RAY_VERSION); return null; }
    const frame = be32(c, ctl + RC.FRAME);
    if (frame === asm.lastFrame) return null;
    asm.lastFrame = frame;
    const o = be16(c, ctl + RC.READY) ? RAY.OUT1 : RAY.OUT0;
    const q: QPose = { px: be16(c, o + OUT.EPX), py: be16(c, o + OUT.EPY), a: be16(c, o + OUT.EANG) };
    const spacing = be16(c, o + OUT.ESPACING), ra = s16(be16(c, o + OUT.EROLL)), draw = be16(c, o + OUT.EDRAW);
    const n = be16(c, o + OUT.COUNT), words = [n];
    for (let i = 0; i < n * SPAN_WORDS; i++) words.push(be16(c, o + OUT.SPANS + 2 * i));
    const nr = be16(c, o + OUT.NRUNS), runWords = [nr];
    for (let i = 0; i < nr * 3; i++) runWords.push(be16(c, o + OUT.RUNS + 2 * i));
    const runs: Run[] = [];
    for (let i = 0; i < nr; i++) runs.push({ x0: runWords[1 + 3 * i], x1: runWords[2 + 3 * i], level: runWords[3 + 3 * i] });
    const list: number[] = [];
    for (let a = be32(c, o + OUT.LIST), guard = 0; guard < 4000; guard++) {
        const k = be16(c, a); list.push(k); a += 2;
        if (!k) break;
        for (let j = 0; j < 2 * k; j++, a += 2) list.push(be16(c, a));
    }
    const cop: number[] = [];
    for (let a = COP[draw], i = 0; i < 2000; i++, a += 4) {
        cop.push(be16(c, a), be16(c, a + 2));
        if (be16(c, a) === 0xFFFF && be16(c, a + 2) === 0xFFFE) break;
    }
    const stats = { rays: be16(c, o + OUT.RAYS), steps: be16(c, o + OUT.STEPS), cells: be16(c, o + OUT.CELLS) };
    const t = [OUT.T_START, OUT.T_SPANS, OUT.T_RUNS, OUT.T_PLANES, OUT.T_EDGES, OUT.T_COP, OUT.T_DRAIN].map((k) => be32(c, o + k));
    const part = (i: number): number => ccPc(stampCc(t[i], t[i + 1]));
    const parts: Parts12 = { rays: part(0), shade: part(1), planes: part(2), mask: part(3), copper: part(4), drain: part(5), busy: 0 };
    parts.busy = parts.rays + parts.shade + parts.planes + parts.mask + parts.copper + parts.drain;
    asm.shows.push([be32(c, ctl + RC.HOOKS), be32(c, ctl + RC.SHOWS)]);
    if (asm.shows.length > 60) asm.shows.shift();
    asm.parts.push(parts);
    if (asm.parts.length > 50) asm.parts.shift();

    const Kr: RollK = rollK(q, ra, TABLES), st = newStats();
    const spans = buildSpansRollI(q, Kr, spacing, TABLES, U4, asm.mapData, st);
    const truns = shadeRunsI(q, spans, TABLES, TH);
    const planes = linePlanesRollI(truns, patterns);
    let why = be16(c, o + OUT.ERMODE) !== 1 ? 'not in roll mode' : '';
    const chk = (name: string, a: ArrayLike<number>, b: ArrayLike<number>): void => {
        if (why) return;
        const i = firstDiff(a, b);
        if (i >= 0) why = name + ' differ at ' + i + ': ' + a[i] + ' vs twin ' + b[i];
    };
    chk('spans', words, packSpans(spans));
    chk('stats', [stats.rays, stats.steps, stats.cells], [st.rays, st.steps, st.cells]);
    chk('runs', runWords, packRuns(truns));
    chk('line planes', [...c.slice(linePlane(draw, 0), linePlane(draw, 0) + STRIDE), ...c.slice(linePlane(draw, 1), linePlane(draw, 1) + STRIDE)],
        [...planes.slice(0, STRIDE), ...planes.slice(LINE_STRIDE, LINE_STRIDE + STRIDE)]);
    // the list: setup, last run's lines again (erase), this run's lines, the fill
    const nold = be16(c, o + OUT.NOLD), head = 13, cut = head + nold * LINE_GROUP_WORDS;
    const plans = edgesRollI(spans, Kr).plans;
    chk('blit list', [...list.slice(0, head), ...list.slice(cut)], maskListRollEraseI(spans, Kr, maskPlane(draw), EDGE, []));
    if (asm.prevFrame === frame - 1) {
        chk('erase count', [nold], [asm.prevPlans.length]);
        chk('erase lines', list.slice(head, cut),
            Amigo.cpuBlitList(maskBlitsRollErase({ plans: [], roof: 0, floor: 0 }, asm.prevPlans, EDGE, maskPlane(draw))).slice(head, cut));
    }
    asm.prevFrame = frame; asm.prevPlans = plans;
    chk('copper list', cop, copperRollI(linePlane(draw, 0), maskPlane(draw), Kr));
    if (asm.quiet > 0) asm.quiet--;
    else {
        asm.checked++;
        if (why) { asm.bad++; if (asm.badList.length < 8) asm.badList.push('run ' + frame + ' (roll ' + ra + '): ' + why); }
    }
    return {
        pose: poseOf(q), roll: rollOf(ra / 1024 * 360), nspans: n, runs, edges: withPts(edgesRollI(spans, Kr)), stats, draw, spacing,
        cop: cop.length / 2, offs: Int16Array.from({ length: BH }, (_, y) => offI(y, Kr)), cpu: parts, same: !why,
    };
}
/** New pictures per second over the last samples (50 vertical blanks a second). */
function asmFps(): number {
    const a = asm.shows;
    if (a.length < 2) return 0;
    const [h0, s0] = a[0], [h1, s1] = a[a.length - 1];
    return h1 > h0 ? (s1 - s0) / (h1 - h0) * 50 : 0;
}

function render(E: VAmigaHook, p: Pose, spacing: number): Frame | null {
    if (ui.cpu === 'god') return renderGod(E, p, spacing);
    const f = asmRead(E);
    if (f) asmLast = f;
    asmPose(E, p, spacing);
    return f ?? asmLast;
}

function setColours(E: VAmigaHook): void {
    E.pokeReg(REG.COLOR00, pal[0]);
    for (let i = 1; i <= 7; i++) E.pokeReg(REG.COLOR00 + 2 * i, i < pal.length ? pal[i] : 0x000);
}

function setup(E: VAmigaHook): void {
    E.chip().fill(0, LINE_BASE, CHIP_END);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x3600);                         // 3 planes, dual playfield
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0040);                         // playfield 2 (the mask) in front
    E.pokeReg(REG.DIWSTRT, 0x2C81);                         // 320 x 180
    E.pokeReg(REG.DIWSTOP, 0xE0C1);
    E.pokeReg(REG.DDFSTRT, 0x0030);                         // one word before the window: the shift's
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    setColours(E);
}

// --- cost ---------------------------------------------------------------------------------------------
const lineCost = (st: Status): number => { const d = st.end - st.start; return d < 0 ? d + LINES_PER_FRAME : d; };
const late = (st: Status): boolean => st.start > 10 || st.end < st.start;
const pcl = (lines: number): number => lines / LINES_PER_FRAME * 100;
const copPc = (n: number): number => n / 100 * 0.35;        // measured on OUTRedux: ~0.35% of a frame per 100 copper instructions
const recent: number[] = [];
let lateFrames = 0;

// --- the picture the hardware gives, as colour classes ---------------------------------------------------
const CLASS_SLACK = 6;
let classOdd = 0;
function classes(pic: Uint32Array): Uint8Array {
    const red = classRed(SH.planes);
    const out = new Uint8Array(SHOW * BH);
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

/** What the screen should show for a frame's mask: through the shear, the floor colour where the mask
 *  is set, else the wall's colour of that buffer column. */
function expected(f: Frame, mask: Grid): Uint8Array {
    const wall = new Uint8Array(BW);
    for (const r of f.runs) for (let x = r.x0; x <= r.x1; x++) wall[x] = colourAt(r.level, x, SH);
    const out = new Uint8Array(SHOW * BH);
    for (let y = 0; y < BH; y++) {
        const o = f.offs[y], fc = colIdx(y);
        for (let x = 0; x < SHOW; x++) out[y * SHOW + x] = mask[y * GW + x + o + PAD] ? fc : wall[x + o];
    }
    return out;
}
const countDiff = (a: Uint8Array, b: Uint8Array): number => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// --- Verify ------------------------------------------------------------------------------------------------
const hold = (): number => (ui.cpu === 'asm' ? 6 : 4);      // frames per case: the picture lags the data
const VERIFY_ROLLS = [-24, -12, 0, 12, 24];
interface Row {
    roll: number; cost: number; late: boolean; cop: number; spans: number; edges: number; hwPx: number; picPx: number; truthPx: number;
    screenPx: number; clashes: number; odd: number; cpu: Parts12 | null; fps: number;
}
interface VerifyTask { cases: { pose: Pose; roll: number }[]; i: number; held: number; settled: number; rows: Row[] }
let task: VerifyTask | null = null;

/** Is the frame on show the one of this case? (god mode: after the hold, always) */
function settled(E: VAmigaHook, c: { pose: Pose; roll: number }): boolean {
    if (ui.cpu !== 'asm') return true;
    if (!last) return false;
    const a = quantise(last.pose), b = quantise(c.pose);
    return a.px === b.px && a.py === b.py && a.a === b.a && rollSteps(last.roll.deg) === rollSteps(c.roll) &&
        be16(E.chip(), RAY.CTL + V_SHOWN) - 1 === last.draw;
}

function measure(E: VAmigaHook, st: Status, f: Frame, pic: () => Uint8Array): Row {
    const cam = camOf(f.pose);
    const { mask, clashes } = modelMaskRoll(f.edges);
    // asm: the buffer on show (the pose has been held, so every buffer holds the same frame by now)
    const shown = ui.cpu === 'asm' ? Math.max(0, be16(E.chip(), RAY.CTL + V_SHOWN) - 1) : f.draw;
    const hw = readMaskRoll(E.chip(), maskPlane(shown));
    const scr = screenTruth(cam, f.roll), seen = onScreen(mask, f.offs);
    return {
        roll: Math.round(f.roll.deg), cost: pcl(lineCost(st)), late: late(st), cop: f.cop, spans: f.nspans, edges: f.edges.plans.length,
        hwPx: diffRoll(hw, mask), picPx: countDiff(pic(), expected(f, mask)),
        truthPx: diffRoll(mask, truthMaskRoll(truthRoll(cam, f.roll))), screenPx: countDiff(seen, scr), clashes, odd: classOdd,
        cpu: f.cpu, fps: ui.cpu === 'asm' ? asmFps() : 50,
    };
}

function startVerify(): void {
    const cases: { pose: Pose; roll: number }[] = [];
    for (const roll of VERIFY_ROLLS) for (const p of testPoses(12)) cases.push({ pose: p, roll });   // a roll at a time
    task = { cases, i: 0, held: 0, settled: 0, rows: [] };
    $('out').textContent = 'verifying...';
}

function finishVerify(t: VerifyTask): void {
    const r = t.rows, n = r.length || 1;
    const avg = (k: keyof Row): number => r.reduce((a, x) => a + (x[k] as number), 0) / n;
    const max = (k: keyof Row): number => Math.max(0, ...r.map((x) => x[k] as number));
    const sum = (k: keyof Row): number => r.reduce((a, x) => a + (x[k] as number), 0);
    const cpu = r.filter((x) => x.cpu);
    const cpuAvg = (k: keyof Parts12, q = cpu): number => q.reduce((a, x) => a + x.cpu![k], 0) / (q.length || 1);
    const cpuMax = (k: keyof Parts12, q = cpu): number => Math.max(0, ...q.map((x) => x.cpu![k]));
    const out = [
        'Verify: rolls ' + VERIFY_ROLLS.join(' ') + ' x 12 fixed poses = ' + r.length + ' cases, rays every ' + ui.spacing + ', CPU ' + ui.cpu +
            (ui.cpu === 'god' ? ', floor ' + ui.floor : ''),
        '',
        'cost, % of the 313-line frame, avg / worst',
    ];
    if (cpu.length) {
        out.push('  CPU (68000, beam stamps): ' + cpuAvg('busy').toFixed(1) + ' / ' + cpuMax('busy').toFixed(1) + ', fps ' + avg('fps').toFixed(1) +
            ' (lowest ' + Math.min(...r.map((x) => x.fps)).toFixed(1) + ')');
        for (const k of ['rays', 'shade', 'planes', 'mask', 'copper', 'drain'] as (keyof Parts12)[])
            out.push('    ' + (k === 'drain' ? 'wait blits' : k).padEnd(11) + cpuAvg(k).toFixed(1).padStart(5) + ' / ' + cpuMax(k).toFixed(1));
        const still = cpu.filter((x) => x.cpu!.copper < 1), moved = cpu.filter((x) => x.cpu!.copper >= 1);
        out.push('  roll held (no copper rebuild): ' + cpuAvg('busy', still).toFixed(1) + ' / ' + cpuMax('busy', still).toFixed(1) + ' (' + still.length + ' cases)');
        if (moved.length) out.push('  copper list rebuilt (the roll changed): ' + cpuAvg('copper', moved).toFixed(1) + ' / ' + cpuMax('copper', moved).toFixed(1) +
            ' on top (' + moved.length + ' cases)');
        out.push('  blitter: runs alongside the CPU (fed between rays), not timed separately here');
    } else {
        out.push('  blitter (last frame\'s lines again, ' + avg('edges').toFixed(0) + ' edge lines, full-height fill): ' + avg('cost').toFixed(1) + ' / ' + max('cost').toFixed(1) +
            (r.some((x) => x.late) ? ' (some late)' : ''));
        out.push('  CPU (rays, shade, planes, mask list): god mode, JS - not measured here');
    }
    out.push('  copper: ' + avg('cop').toFixed(0) + ' / ' + max('cop') + ' instructions = about ' + copPc(avg('cop')).toFixed(2) + ' / ' +
        copPc(max('cop')).toFixed(2) + '% CPU (estimated, not measured)', '');
    out.push('per roll: ' + (cpu.length ? 'CPU % avg / worst' : 'blitter % avg / worst') + ', edge lines avg');
    for (const deg of VERIFY_ROLLS) {
        const q = r.filter((x) => x.roll === deg), m = q.length || 1;
        const v = cpu.length
            ? cpuAvg('busy', q).toFixed(1) + ' / ' + cpuMax('busy', q).toFixed(1)
            : (q.reduce((a, x) => a + x.cost, 0) / m).toFixed(1) + ' / ' + Math.max(0, ...q.map((x) => x.cost)).toFixed(1);
        out.push('  ' + String(deg).padStart(3) + ' deg: ' + v + ', ' + (q.reduce((a, x) => a + x.edges, 0) / m).toFixed(0) + ' lines');
    }
    out.push('', 'checks (px that differ)',
        '  blitter vs software model: ' + sum('hwPx') + ' (all cases)',
        '  picture vs model (copper shear, colours): ' + sum('picPx') + ' (all cases)' + (sum('odd') ? ', odd colours ' + sum('odd') : ''),
        '  model vs per-column truth: ' + avg('truthPx').toFixed(1) + ' / ' + max('truthPx') + ' a frame (of ' + BW * BH + ')',
        '  on screen vs 3D truth: ' + avg('screenPx').toFixed(1) + ' / ' + max('screenPx') + ' a frame (of ' + SHOW * BH + ', ' +
            (avg('screenPx') / (SHOW * BH) * 100).toFixed(2) + '%)',
        '  pixels toggled twice: ' + sum('clashes'));
    if (ui.cpu === 'asm') out.push('  asm vs twin (spans, runs, planes, blit list, copper list): ' + (asm.checked - asm.bad) + ' of ' + asm.checked + ' runs the same' +
        (asm.badList.length ? '\n    ' + asm.badList.join('\n    ') : ''));
    $('out').textContent = out.join('\n');
}

// --- frame hook --------------------------------------------------------------------------------------------
function frame(E: VAmigaHook, pic: () => Uint8Array): void {
    S.frame++;
    const st = Amigo.status(E);
    if (ui.cpu === 'asm' && !asm.on) { if (!asmStart(E)) ui.cpu = 'god'; }
    else if (ui.cpu === 'god' && asm.on) asmStop(E);
    if (S.frame > 2) { recent.push(lineCost(st)); if (recent.length > 25) recent.shift(); if (late(st)) lateFrames++; }
    if (task) {
        const c = task.cases[task.i];
        pose = c.pose; ui.roll = c.roll;
        // asm: measure once the buffer on show is the run of this case, two frames running (the 68000 may
        // take more than a frame a run, so a fixed hold is not enough); give up waiting after 40 frames
        task.settled = settled(E, c) ? task.settled + 1 : 0;
        if (++task.held >= hold() && last && (task.settled >= 2 || task.held >= 40)) {
            task.rows.push(measure(E, st, last, pic));
            task.held = 0; task.settled = 0;
            if (++task.i >= task.cases.length) { finishVerify(task); task = null; }
        }
    } else {
        const turn = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
        const fwd = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
        const side = (keys.has('s') ? 1 : 0) - (keys.has('a') ? 1 : 0);
        if (turn || fwd || side) pose = walk(pose, fwd * 0.04, side * 0.04, turn * 0.035);
    }
    last = render(E, pose, ui.spacing) ?? last;
    if (!task && S.frame % 10 === 0 && last) showStatus(last);
}

function showStatus(f: Frame): void {
    const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const mx = recent.length ? Math.max(...recent) : 0;
    const ap = asm.parts, an = ap.length || 1, av = (k: keyof Parts12): string => (ap.reduce((a, x) => a + x[k], 0) / an).toFixed(1);
    const cpu = ui.cpu === 'asm' && ap.length
        ? 'CPU (asm) ' + av('busy') + '% (max ' + Math.max(...ap.map((x) => x.busy)).toFixed(1) + '%): rays ' + av('rays') + ' shade ' + av('shade') +
          ' planes ' + av('planes') + ' mask ' + av('mask') + ' copper ' + av('copper') + ' wait ' + av('drain') + ' | ' + asmFps().toFixed(1) + ' fps | asm=twin ' +
          (asm.checked - asm.bad) + '/' + asm.checked
        : 'CPU (god) | blitter ' + pcl(avg).toFixed(1) + '% (max ' + pcl(mx).toFixed(1) + '%)';
    $('status').textContent = 'roll ' + Math.round(f.roll.deg) + ' deg | ' + cpu + ' | copper ' + f.cop + ' instr | rays ' + f.stats.rays + ' spans ' + f.nspans +
        ' edges ' + f.edges.plans.length + (ui.cpu === 'god' ? ' | late ' + lateFrames : '');
}

// --- page ----------------------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };
const setRoll = (deg: number): void => {
    ui.roll = Math.max(-MAX_DEG, Math.min(MAX_DEG, Math.round(deg)));
    $<HTMLInputElement>('roll').value = String(ui.roll);
};
let E_: VAmigaHook | null = null;
function newMap(i: number): void {
    pose = setMap(i);
    floorCol = floorColours(HALF, K, SH, drawDist());
    if (asm.on && E_) { asm.mapData = mapBytes(); E_.writeBytes(RAY.MAP, asm.mapData); asm.quiet = 3; }
}

$<HTMLSelectElement>('rays').onchange = (e) => { ui.spacing = Number((e.target as HTMLSelectElement).value); };
$<HTMLSelectElement>('map').onchange = (e) => newMap(Number((e.target as HTMLSelectElement).value));
$<HTMLSelectElement>('floor').onchange = (e) => { ui.floor = (e.target as HTMLSelectElement).value as Floor; };
$<HTMLSelectElement>('cpu').onchange = (e) => { ui.cpu = (e.target as HTMLSelectElement).value as Cpu; };
$<HTMLInputElement>('roll').oninput = (e) => { setRoll(Number((e.target as HTMLInputElement).value)); };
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
        const grab = (): Uint32Array => { reader.read(buf); return buf.subarray(0, SHOW * BH); };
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
        (window as unknown as Record<string, unknown>).mazeRoll = {
            startVerify, setRoll, out: () => $('out').textContent, busy: () => task !== null, setMap: newMap,
            setFloor: (f: Floor) => { ui.floor = f; }, setSpacing: (s: number) => { ui.spacing = s; }, setCpu: (c: Cpu) => { ui.cpu = c; },
            setPose: (x: number, y: number, yaw: number) => { pose = { x, y, yaw }; }, pose: () => pose,
            asmInfo: () => ({ on: asm.on, checked: asm.checked, bad: asm.bad, badList: [...asm.badList], parts: [...asm.parts], fps: asmFps() }),
            rgba: () => { const g = grab(); return Array.from(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)); },
        };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
