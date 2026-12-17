/*
 * Test 10: maze live (outside the editor)
 * Test 9's display trick, fed every frame while you walk through a maze (arrows: turn, move):
 *   - JS casts sparse rays and finds the visible wall planes (god mode: no 68000 twin yet).
 *   - The grey of each column goes into the two line planes (direct writes, 80 bytes).
 *   - The open space (floor, ceiling) goes into the mask: edge lines drawn by the REAL blitter, then a
 *     blitter fill. The host CPU feeds the blits (the copper only does the display).
 *   - Line planes and mask are double buffered: one is drawn while the other is shown (1 frame latency).
 * Verify: hardware vs software model, the sparse result vs a 320-ray ground truth, cost in % of the frame.
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook, Status } from '../amigo/src/amigo';
import {
    W, HALF, K, START, camOf, walk, buildSpans, shadeRuns, levelColumns, wallColours, truth, composite,
    testPoses, newStats, type Pose, type Span, type Run, type Stats,
} from './maze-live/maze';
import {
    COLOURS as GREYS, CLASS_R, colourAt, floorColours, patternTable, levelsOf, type Period, type Shade,
} from './maze-live/dither';
import {
    edgePlans, maskBlits, modelMask, maskAt, truthMask, readMask, diffCount, STRIDE, type RowPlan, type Parts,
} from './maze-live/mask90';

const { MAP, REG, LINES_PER_FRAME } = Amigo;

// chip RAM used by this test
const COP = [MAP.COPPER_A, MAP.COPPER_B];
const CPU_LIST = 0x0B0000;                          // the blit list the host runs
const LINE_BASE = 0x011000, MASK_BASE = 0x012000;   // line planes: 0x100 per buffer; mask: 0x1000 per buffer
const linePlane1 = (b: number): number => LINE_BASE + b * 0x100;
const linePlane3 = (b: number): number => LINE_BASE + b * 0x100 + 0x80;
const maskPlane = (b: number): number => MASK_BASE + b * 0x1000;
const ROW = 40, SCREEN_H = 2 * HALF;
const FIRST_LINE = 0x2C, HORIZON = FIRST_LINE + HALF;

// Three greys for everything: walls (playfield 1, indices 1-3) and floor / ceiling (playfield 2, index 1,
// which the copper rewrites per row). COLOR00 is only the border and anything undrawn.
const PF2 = REG.COLOR00 + 2 * 9;
const BASE_COLOURS: [number, number][] = [
    [REG.COLOR00, GREYS[0]], [REG.COLOR00 + 2 * 1, GREYS[1]], [REG.COLOR00 + 2 * 2, GREYS[2]],
    [REG.COLOR00 + 2 * 3, GREYS[3]], [PF2, GREYS[1]],
];

// parts: only the automated cost split changes it. clean: snap to the 5 levels that read as a shade.
// offset: pixels the copper delays playfield 1 (the walls) by on odd lines; 0 = off.
const ui = { spacing: 16, parts: 'full' as Parts, period: 8 as Period, clean: false, offset: 0 };
const shadeOf = (): Shade => ({ period: ui.period, clean: ui.clean });
const S = { frame: 0, draw: 0, done: 1, cop: 0 };
let pose: Pose = { ...START };
let pending = false;                                     // a UI change, applied in the frame hook
const keys = new Set<string>();

// --- one frame -----------------------------------------------------------------------------
interface Frame {
    pose: Pose; spans: Span[]; runs: Run[]; plans: RowPlan[]; stats: Stats;
    draw: number; spacing: number; shade: Shade; offset: number;
}
let last: Frame | null = null;

// the floor / ceiling colour of each ceiling row, and the two copper lists: all static, built once per
// dither period. Only which of the two is used changes per frame (one per buffer).
let floorCol = floorColours(HALF, K, shadeOf());
let patterns = patternTable(ui.period);
let copperWords = 0;

/** One buffer's copper list. Static: the plane pointers, the mirror at the horizon, and the floor /
 *  ceiling gradient as a COLOR09 write on every row where the dithered colour changes. */
function copperList(buf: number): number[] {
    const c = new Amigo.Copper();
    c.move32(REG.BPL1PTH, linePlane1(buf));                 // plane 1: the line
    c.move32(REG.BPL1PTH + 4, maskPlane(buf) + 2);          // plane 2: the mask (skipping its padding word)
    c.move32(REG.BPL1PTH + 8, linePlane3(buf));             // plane 3: the line
    c.move(REG.BPL1MOD, -ROW);                              // planes 1, 3: back to the start of the same row
    c.move(REG.BPL2MOD, STRIDE - ROW);                      // plane 2: on to the next mask row
    const colOf = (y: number): number => GREYS[floorCol[y < HALF ? y : SCREEN_H - 1 - y]];
    const scrollOf = (y: number): number => (y & 1) ? ui.offset : 0;    // PF1H only: the mask never moves
    c.move(PF2, colOf(0));
    c.move(REG.BPLCON1, scrollOf(0));
    for (let y = 1; y < SCREEN_H; y++) {
        const mirror = y === HALF, colour = colOf(y) !== colOf(y - 1), scroll = scrollOf(y) !== scrollOf(y - 1);
        if (!mirror && !colour && !scroll) continue;
        c.wait(FIRST_LINE + y);                             // hpos 7: before the fetch starts (DDFSTRT 0x38)
        if (mirror) {
            c.move32(REG.BPL1PTH + 4, maskPlane(buf) + (HALF - 1) * STRIDE + 2);  // plane 2: the last mask row again
            c.move(REG.BPL2MOD, -STRIDE - ROW);             // ... and then one row back each line
        }
        if (scroll) c.move(REG.BPLCON1, scrollOf(y));
        if (colour) c.move(PF2, colOf(y));
    }
    return c.end().words;
}

/** The two 40-byte line planes of a run list. Each run's level is a 16-pixel pattern of colour indices,
 *  locked to column 0: plane 1 carries bit 0 of the index, plane 3 bit 1.
 *  In asm this is `move.w` of the pattern word across the run's words, with a mask at each end. */
function linePlanes(runs: Run[]): [Uint8Array, Uint8Array] {
    const p1 = new Uint8Array(ROW), p3 = new Uint8Array(ROW);
    for (const r of runs) {
        const [w1, w3] = patterns[r.level];
        for (let x = r.x0; x <= r.x1; x++) {
            const bit = 0x80 >> (x & 7), sh = 15 - (x & 15);
            if ((w1 >>> sh) & 1) p1[x >> 3] |= bit;
            if ((w3 >>> sh) & 1) p3[x >> 3] |= bit;
        }
    }
    return [p1, p3];
}

/** Rebuilds everything that depends on the dither period: the pattern table, the floor gradient and
 *  both copper lists. Called at setup and when the period is changed. */
function rebuild(E: VAmigaHook): void {
    patterns = patternTable(ui.period);
    floorCol = floorColours(HALF, K, shadeOf());
    for (let b = 0; b < 2; b++) {
        const words = copperList(b);
        copperWords = words.length;
        E.writeWords(COP[b], words);
    }
}

function render(E: VAmigaHook, p: Pose, spacing: number): Frame {
    const stats = newStats();
    const cam = camOf(p);
    const spans = buildSpans(cam, spacing, stats);
    const runs = shadeRuns(cam, spans, shadeOf());
    const plans = edgePlans(spans);
    const [p1, p3] = linePlanes(runs);
    E.writeBytes(linePlane1(S.draw), p1);
    E.writeBytes(linePlane3(S.draw), p3);
    E.writeWords(CPU_LIST, Amigo.cpuBlitList(maskBlits(plans, maskPlane(S.draw), ui.parts)));
    Amigo.setCpuBlits(E, true, CPU_LIST);
    // the display shows the buffers drawn in the previous frame: its copper list is already in memory
    E.pokeReg(REG.COP1LCH, COP[S.done] >>> 16);
    E.pokeReg(REG.COP1LCL, COP[S.done] & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    const f: Frame = { pose: p, spans, runs, plans, stats, draw: S.draw, spacing, shade: shadeOf(), offset: ui.offset };
    [S.draw, S.done] = [S.done, S.draw];
    return f;
}

function setup(E: VAmigaHook): void {
    E.chip().fill(0, LINE_BASE, MASK_BASE + 0x2000);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x3600);                         // 3 planes, dual playfield, colour
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0040);                         // playfield 2 in front of playfield 1
    E.pokeReg(REG.DIWSTRT, 0x2C81);                         // 320 x 180
    E.pokeReg(REG.DIWSTOP, 0xE0C1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    for (const [reg, v] of BASE_COLOURS) E.pokeReg(reg, v);
    rebuild(E);
}

// --- cost ---------------------------------------------------------------------------------------
const lineCost = (st: Status): number => { const d = st.end - st.start; return d < 0 ? d + LINES_PER_FRAME : d; };
/** The list did not fit in a frame: it started late (the previous frame was still running) or ran past the end. */
const late = (st: Status): boolean => st.start > 10 || st.end < st.start;
const pc = (lines: number): number => lines / LINES_PER_FRAME * 100;
const recent: number[] = [];
let lateFrames = 0;

// --- the picture the hardware gives, as colour classes ------------------------------------------------
function classes(pic: Uint32Array): Uint8Array {
    const out = new Uint8Array(W * SCREEN_H);
    for (let i = 0; i < out.length; i++) {
        const r = pic[i] & 0xFF;
        let best = 0;
        for (let c = 1; c < CLASS_R.length; c++) if (Math.abs(CLASS_R[c] - r) < Math.abs(CLASS_R[best] - r)) best = c;
        out[i] = best;
    }
    return out;
}
const countDiff = (a: Uint8Array, b: Uint8Array): number => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// --- Verify -------------------------------------------------------------------------------------------
const HOLD = 4;                                             // frames per pose: the picture lags the data by 2
interface Row {
    spacing: number; cost: number; late: boolean; rays: number; steps: number; cells: number; spans: number; runs: number; edges: number;
    cols: number; maskPx: number; compPx: number; hwPx: number; picPx: number; clashes: number;
}
interface VerifyTask { poses: Pose[]; spacings: number[]; si: number; pi: number; held: number; rows: Row[]; }
let task: VerifyTask | null = null;

function measure(E: VAmigaHook, st: Status, f: Frame, pic: () => Uint8Array): Row {
    const cam = camOf(f.pose);
    const t = truth(cam, f.shade);
    const levels = levelColumns(f.runs);
    const { mask, clashes } = modelMask(f.plans);
    const tm = truthMask(t.ceil);
    let cols = 0;
    for (let x = 0; x < W; x++) if (levels[x] !== t.level[x]) cols++;
    const wantCol = new Uint8Array(W);
    for (let x = 0; x < W; x++) wantCol[x] = colourAt(t.level[x], x, f.shade.period);
    const mine = composite(wallColours(f.runs, f.shade.period), floorCol, maskAt(mask), f.offset);
    const want = composite(wantCol, floorCol, maskAt(tm), f.offset);
    return {
        spacing: f.spacing, cost: pc(lineCost(st)), late: late(st), rays: f.stats.rays, steps: f.stats.steps, cells: f.stats.cells,
        spans: f.spans.length, runs: f.runs.length, edges: f.plans.length, cols, maskPx: diffCount(mask, tm), compPx: countDiff(mine, want),
        hwPx: diffCount(readMask(E.chip(), maskPlane(f.draw)), mask), picPx: countDiff(pic(), mine), clashes,
    };
}

function startVerify(): void {
    task = { poses: testPoses(24), spacings: [8, 16, 32], si: 0, pi: 0, held: 0, rows: [] };
    $('out').textContent = 'verifying...';
}

function finishVerify(t: VerifyTask): void {
    const copPc = copperWords / 2 / 100 * 0.35;             // measured on OUTRedux: ~0.35% of a frame per 100 copper instructions
    const out: string[] = ['Verify: ' + t.poses.length + ' fixed poses per ray distance, ' + W + ' x ' + SCREEN_H + ' px = ' + W * SCREEN_H + ' px',
        'dither period ' + ui.period + ' px, ' + (ui.clean ? '5 clean levels' : levelsOf(ui.period) + ' levels') +
        ' from 3 colours; line offset ' + (ui.offset || 'off'),
        'cost = the blitter list (CPU fed), % of the 313-line frame. The copper list (display + the static',
        'floor gradient) is ' + copperWords / 2 + ' instructions: about ' + copPc.toFixed(2) + '% of a frame, estimated, not measured here.', ''];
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
            String(mx('hwPx')).padStart(5) + ' | ' + String(mx('picPx')).padStart(6) + ' | ' + String(mx('clashes')).padStart(6));
    }
    out.push('', 'rays | wrong level columns | mask px vs truth | picture px vs truth | hw-model | pic-model | clashes',
        '     |     avg / worst     |    avg / worst    |     avg / worst     |  worst   |   worst   |  worst');
    out.push(...rows2);
    $('out').textContent = out.join('\n');
}

// --- the frame hook -----------------------------------------------------------------------------------
function frame(E: VAmigaHook, pic: () => Uint8Array): void {
    S.frame++;
    const st = Amigo.status(E);                             // the previous frame's list
    if (pending) { rebuild(E); pending = false; }
    if (S.frame > 2) { recent.push(lineCost(st)); if (recent.length > 25) recent.shift(); if (late(st)) lateFrames++; }
    let spacing = ui.spacing;
    if (task) {
        spacing = task.spacings[task.si];
        pose = task.poses[task.pi];
        if (task.held === HOLD - 1 && last) task.rows.push(measure(E, st, last, pic));
        if (++task.held >= HOLD) {
            task.held = 0;
            if (++task.pi >= task.poses.length) { task.pi = 0; task.si++; }
            if (task.si >= task.spacings.length) { finishVerify(task); task = null; }
        }
    } else {
        const turn = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
        const fwd = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
        if (turn || fwd) pose = walk(pose, fwd * 0.04, turn * 0.035);
    }
    last = render(E, pose, spacing);
    if (!task && S.frame % 10 === 0) showStatus(last);
}

function showStatus(f: Frame): void {
    const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const mx = recent.length ? Math.max(...recent) : 0;
    $('status').textContent = 'blitter ' + pc(avg).toFixed(1) + '% (max ' + pc(mx).toFixed(1) + '%) | rays ' + f.stats.rays + ' steps ' + f.stats.steps +
        ' spans ' + f.spans.length + ' edges ' + f.plans.length + ' | late ' + lateFrames;
}

// --- page ----------------------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };

$<HTMLSelectElement>('rays').onchange = (e) => { ui.spacing = Number((e.target as HTMLSelectElement).value); };
$<HTMLSelectElement>('period').onchange = (e) => { ui.period = Number((e.target as HTMLSelectElement).value) as Period; pending = true; };
$<HTMLSelectElement>('levels').onchange = (e) => { ui.clean = (e.target as HTMLSelectElement).value === 'clean'; pending = true; };
$<HTMLSelectElement>('offset').onchange = (e) => { ui.offset = Number((e.target as HTMLSelectElement).value); pending = true; };
$('verify').onclick = () => startVerify();

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
function hookKeys(win: Window): void {
    win.addEventListener('keydown', (e) => { if (ARROWS.includes(e.key)) { keys.add(e.key); e.preventDefault(); } });
    win.addEventListener('keyup', (e) => { keys.delete(e.key); });
}
hookKeys(window);

Amigo.boot($<HTMLIFrameElement>('emu'), 'host.adf', log)
    .then((w) => {
        const E = w.vAmigaHook;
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
            set: (k: 'period' | 'clean' | 'offset', v: number | boolean) => {
                (ui as unknown as Record<string, unknown>)[k] = v; pending = true;
            }, out: () => $('out').textContent, status: () => Amigo.status(E),
            setPose: (x: number, y: number, yaw: number) => { pose = { x, y, yaw }; },
            pose: () => pose, classes: () => Array.from(pic()),
            rgba: () => { const g = grab(); return Array.from(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)); },
        };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
