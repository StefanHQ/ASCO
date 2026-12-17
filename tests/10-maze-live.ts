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
    W, HALF, START, camOf, walk, buildSpans, shadeColumns, truth, composite, testPoses, newStats,
    type Pose, type Span, type Stats,
} from './maze-live/maze';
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

// colours as in test 9: three greys, black border, white for the open space
const COLOURS: [number, number][] = [
    [REG.COLOR00, 0x000], [REG.COLOR00 + 2 * 1, 0x999], [REG.COLOR00 + 2 * 2, 0xBBB], [REG.COLOR00 + 2 * 3, 0xDDD], [REG.COLOR00 + 2 * 9, 0xFFF],
];
const CLASS_R = [0x00, 0x99, 0xBB, 0xDD, 0xFF];

const ui = { spacing: 16, parts: 'full' as Parts };      // parts: only the automated cost split changes it
const S = { frame: 0, draw: 0, done: 1, cop: 0 };
let pose: Pose = { ...START };
const keys = new Set<string>();

// --- one frame -----------------------------------------------------------------------------
interface Frame { pose: Pose; spans: Span[]; plans: RowPlan[]; stats: Stats; draw: number; spacing: number; }
let last: Frame | null = null;

function copperList(done: number): number[] {
    const c = new Amigo.Copper();
    c.move32(REG.BPL1PTH, linePlane1(done));                // plane 1: the line
    c.move32(REG.BPL1PTH + 4, maskPlane(done) + 2);         // plane 2: the mask (skipping its padding word)
    c.move32(REG.BPL1PTH + 8, linePlane3(done));            // plane 3: the line
    c.move(REG.BPL1MOD, -ROW);                              // planes 1, 3: back to the start of the same row
    c.move(REG.BPL2MOD, STRIDE - ROW);                      // plane 2: on to the next mask row
    c.wait(HORIZON);
    c.move32(REG.BPL1PTH + 4, maskPlane(done) + (HALF - 1) * STRIDE + 2);   // plane 2: the last mask row again
    c.move(REG.BPL2MOD, -STRIDE - ROW);                     // ... and then one row back each line
    return c.end().words;
}

/** The two 40-byte line planes of a span list: grey 1 = plane 1, 2 = plane 3, 3 = both. */
function linePlanes(spans: Span[]): [Uint8Array, Uint8Array] {
    const p1 = new Uint8Array(ROW), p3 = new Uint8Array(ROW);
    for (const s of spans)
        for (let x = s.x0; x <= s.x1; x++) {
            const bit = 0x80 >> (x & 7);
            if (s.shade & 1) p1[x >> 3] |= bit;
            if (s.shade & 2) p3[x >> 3] |= bit;
        }
    return [p1, p3];
}

function render(E: VAmigaHook, p: Pose, spacing: number): Frame {
    const stats = newStats();
    const spans = buildSpans(camOf(p), spacing, stats);
    const plans = edgePlans(spans);
    const [p1, p3] = linePlanes(spans);
    E.writeBytes(linePlane1(S.draw), p1);
    E.writeBytes(linePlane3(S.draw), p3);
    E.writeWords(CPU_LIST, Amigo.cpuBlitList(maskBlits(plans, maskPlane(S.draw), ui.parts)));
    Amigo.setCpuBlits(E, true, CPU_LIST);
    // the display shows the buffers drawn in the previous frame
    E.writeWords(COP[S.cop], copperList(S.done));
    E.pokeReg(REG.COP1LCH, COP[S.cop] >>> 16);
    E.pokeReg(REG.COP1LCL, COP[S.cop] & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    S.cop ^= 1;
    const f: Frame = { pose: p, spans, plans, stats, draw: S.draw, spacing };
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
    for (const [reg, v] of COLOURS) E.pokeReg(reg, v);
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
    spacing: number; cost: number; late: boolean; rays: number; steps: number; cells: number; spans: number; edges: number;
    cols: number; maskPx: number; compPx: number; hwPx: number; picPx: number; clashes: number;
}
interface VerifyTask { poses: Pose[]; spacings: number[]; si: number; pi: number; held: number; rows: Row[]; }
let task: VerifyTask | null = null;

function measure(E: VAmigaHook, st: Status, f: Frame, pic: () => Uint8Array): Row {
    const cam = camOf(f.pose);
    const t = truth(cam);
    const shade = shadeColumns(f.spans);
    const { mask, clashes } = modelMask(f.plans);
    const tm = truthMask(t.ceil);
    let cols = 0;
    for (let x = 0; x < W; x++) if (shade[x] !== t.shade[x]) cols++;
    const mine = composite(shade, maskAt(mask)), want = composite(t.shade, maskAt(tm));
    return {
        spacing: f.spacing, cost: pc(lineCost(st)), late: late(st), rays: f.stats.rays, steps: f.stats.steps, cells: f.stats.cells,
        spans: f.spans.length, edges: f.plans.length, cols, maskPx: diffCount(mask, tm), compPx: countDiff(mine, want),
        hwPx: diffCount(readMask(E.chip(), maskPlane(f.draw)), mask), picPx: countDiff(pic(), mine), clashes,
    };
}

function startVerify(): void {
    task = { poses: testPoses(24), spacings: [8, 16, 32], si: 0, pi: 0, held: 0, rows: [] };
    $('out').textContent = 'verifying...';
}

function finishVerify(t: VerifyTask): void {
    const out: string[] = ['Verify: ' + t.poses.length + ' fixed poses per ray distance, ' + W + ' x ' + SCREEN_H + ' px = ' + W * SCREEN_H + ' px',
        'cost = the blitter list (CPU fed), % of the 313-line frame', ''];
    out.push('rays | cost avg / max | rays | grid steps | cell checks | spans | edges | late');
    const rows2: string[] = [];
    for (const sp of t.spacings) {
        const r = t.rows.filter((x) => x.spacing === sp), n = r.length;
        const avg = (k: keyof Row): number => r.reduce((a, x) => a + (x[k] as number), 0) / n;
        const mx = (k: keyof Row): number => Math.max(...r.map((x) => x[k] as number));
        out.push(String(sp).padStart(4) + ' | ' + (avg('cost').toFixed(1) + ' / ' + mx('cost').toFixed(1)).padStart(14) + ' | ' +
            avg('rays').toFixed(0).padStart(4) + ' | ' + avg('steps').toFixed(0).padStart(10) + ' | ' + (avg('cells').toFixed(1) + ' / ' + mx('cells')).padStart(11) + ' | ' + avg('spans').toFixed(1).padStart(5) + ' | ' +
            avg('edges').toFixed(1).padStart(5) + ' | ' + r.filter((x) => x.late).length);
        rows2.push(String(sp).padStart(4) + ' | ' + (avg('cols').toFixed(2) + ' / ' + mx('cols')).padStart(15) + ' | ' +
            (avg('maskPx').toFixed(1) + ' / ' + mx('maskPx')).padStart(17) + ' | ' + (avg('compPx').toFixed(1) + ' / ' + mx('compPx')).padStart(19) + ' | ' +
            String(mx('hwPx')).padStart(5) + ' | ' + String(mx('picPx')).padStart(6) + ' | ' + String(mx('clashes')).padStart(6));
    }
    out.push('', 'rays | wrong grey columns | mask px vs truth | picture px vs truth | hw-model | pic-model | clashes',
        '     |     avg / worst     |    avg / worst    |     avg / worst     |  worst   |   worst   |  worst');
    out.push(...rows2);
    $('out').textContent = out.join('\n');
}

// --- the frame hook -----------------------------------------------------------------------------------
function frame(E: VAmigaHook, pic: () => Uint8Array): void {
    S.frame++;
    const st = Amigo.status(E);                             // the previous frame's list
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
            startVerify, setParts: (p: Parts) => { ui.parts = p; }, out: () => $('out').textContent, status: () => Amigo.status(E),
            setPose: (x: number, y: number, yaw: number) => { pose = { x, y, yaw }; },
            pose: () => pose, classes: () => Array.from(pic()),
            rgba: () => { const g = grab(); return Array.from(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)); },
        };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
