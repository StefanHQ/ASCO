/*
 * Test 12: maze roll (outside the editor)
 * Test 10's maze, rolled around the view axis (god mode: JS does the CPU work; the display is real):
 *   - The drawing does part of the roll: rays over a 400-column buffer with an x zoom, walls still
 *     vertical columns (one line-plane row, repeated), roof and floor edges moved (maze-roll/roll.ts).
 *   - The copper does the rest: a horizontal shear, one whole pixel a line (BPLCON1 for pixels, the
 *     modulo for whole words). 400 px leaves +-40 px of shear: +-24 degrees.
 *   - The floor is not the roof mirrored any more: one full-height mask holds both outlines, one fill.
 * Verify: hardware vs model (mask and picture), model vs the per-column truth, the picture vs a 3D truth,
 * blitter cost in % of the frame.
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook, Status } from '../amigo/src/amigo';
import { HALF, K, setMap, startPose, drawDist, camOf, walk, shadeRuns, testPoses, newStats, type Pose, type Run, type Stats } from './maze-live/maze';
import { paletteOf, classRed, colourAt, floorColours, patternTable, type Shade } from './maze-live/dither';
import {
    rollOf, buildSpansRoll, edgesRoll, maskBlitsRoll, modelMaskRoll, truthRoll, truthMaskRoll, diffRoll, readMaskRoll,
    screenTruth, onScreen, offOf, fetchOf, BW, BH, SHOW, PAD, STRIDE, FETCH, GW, MAX_DEG,
    type Roll, type RSpan, type REdges, type Grid,
} from './maze-roll/roll';

const { MAP, REG, LINES_PER_FRAME } = Amigo;

// chip RAM used by this test
const COP = [MAP.COPPER_BIG_A, MAP.COPPER_BIG_B];          // per frame: the shear depends on the roll
const CPU_LIST = 0x0B0000;
const LINE_BASE = 0x011000, MASK_BASE = 0x012000;
const linePlane = (b: number, p: number): number => LINE_BASE + b * 0x100 + p * 0x80;   // one 52-byte row a plane
const maskPlane = (b: number): number => MASK_BASE + b * 0x2800;                         // 180 rows of 52 bytes
const FIRST_LINE = 0x2C;
const PF2 = REG.COLOR00 + 2 * 9;                            // the mask's colour: floor and ceiling

const SH: Shade = { period: 8, clean: false, planes: 2 };
type Floor = 'flat' | 'bands';
const ui = { spacing: 32, roll: 0, floor: 'flat' as Floor };
const S = { frame: 0, draw: 0, done: 1 };
let pose: Pose = startPose();
const keys = new Set<string>();

const pal = paletteOf(SH.planes);
const patterns = patternTable(SH);
let floorCol = floorColours(HALF, K, SH, drawDist());
/** The floor / ceiling colour index of a screen line. bands: test 10's gradient (per line: it cannot
 *  follow a tilted horizon). flat: one colour. */
const colIdx = (y: number): number => ui.floor === 'bands' ? floorCol[y < HALF ? y : BH - 1 - y] : floorCol[HALF >> 1];

// --- one frame ---------------------------------------------------------------------------------------
interface Frame { pose: Pose; roll: Roll; spans: RSpan[]; runs: Run[]; edges: REdges; stats: Stats; draw: number; spacing: number; floor: Floor; cop: number }
let last: Frame | null = null;

/** The copper list of one buffer at one roll: the plane pointers for line 0, then per line only what
 *  changes: the shift (BPLCON1, both playfields), the modulos on the lines where the shift crosses a
 *  word (the next line starts a word earlier or later), and the floor colour. */
function copperList(b: number, r: Roll): number[] {
    const c = new Amigo.Copper();
    const f0 = fetchOf(offOf(0, r));
    c.move32(REG.BPL1PTH, linePlane(b, 0) + 2 * f0.wp);     // plane 1: wall line
    c.move32(REG.BPL1PTH + 4, maskPlane(b) + 2 * f0.wp);    // plane 2: the mask, row 0
    c.move32(REG.BPL1PTH + 8, linePlane(b, 1) + 2 * f0.wp); // plane 3: wall line
    const con1 = (d: number): number => d | (d << 4);
    // the modulos at the end of line y: the line planes come back to their row, the mask goes on to the next
    const mods = (y: number): [number, number] => {
        const a = fetchOf(offOf(y, r)).wp, n = y + 1 < BH ? fetchOf(offOf(y + 1, r)).wp : a;
        return [2 * (n - a) - FETCH, STRIDE - FETCH + 2 * (n - a)];
    };
    let [m1, m2] = mods(0), d = f0.d, col = pal[colIdx(0)];
    c.move(REG.BPL1MOD, m1).move(REG.BPL2MOD, m2).move(REG.BPLCON1, con1(d)).move(PF2, col);
    for (let y = 1; y < BH; y++) {
        const dy = fetchOf(offOf(y, r)).d, [n1, n2] = mods(y), cy = pal[colIdx(y)];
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

/** The two wall line planes over the 400 buffer columns; the pattern is locked to the buffer column,
 *  so it tilts with the walls. */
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

function render(E: VAmigaHook, p: Pose, spacing: number): Frame {
    const stats = newStats(), roll = rollOf(ui.roll), cam = camOf(p);
    const spans = buildSpansRoll(cam, spacing, stats, roll);
    const runs = shadeRuns(cam, spans, SH);
    const edges = edgesRoll(spans);
    linePlanes(runs).forEach((bytes, i) => E.writeBytes(linePlane(S.draw, i), bytes));
    E.writeWords(CPU_LIST, Amigo.cpuBlitList(maskBlitsRoll(edges, maskPlane(S.draw))));
    Amigo.setCpuBlits(E, true, CPU_LIST);
    const cop = copperList(S.draw, roll);
    E.writeWords(COP[S.draw], cop);
    // the display shows the buffers drawn in the previous frame, with their copper list
    E.pokeReg(REG.COP1LCH, COP[S.done] >>> 16);
    E.pokeReg(REG.COP1LCL, COP[S.done] & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    const f: Frame = { pose: p, roll, spans, runs, edges, stats, draw: S.draw, spacing, floor: ui.floor, cop: cop.length / 2 };
    [S.draw, S.done] = [S.done, S.draw];
    return f;
}

function setColours(E: VAmigaHook): void {
    E.pokeReg(REG.COLOR00, pal[0]);
    for (let i = 1; i <= 7; i++) E.pokeReg(REG.COLOR00 + 2 * i, i < pal.length ? pal[i] : 0x000);
}

function setup(E: VAmigaHook): void {
    E.chip().fill(0, LINE_BASE, maskPlane(2));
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
const pc = (lines: number): number => lines / LINES_PER_FRAME * 100;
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
        const o = offOf(y, f.roll), fc = colIdx(y);
        for (let x = 0; x < SHOW; x++) out[y * SHOW + x] = mask[y * GW + x + o + PAD] ? fc : wall[x + o];
    }
    return out;
}
const countDiff = (a: Uint8Array, b: Uint8Array): number => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

// --- Verify ------------------------------------------------------------------------------------------------
const HOLD = 4;                                             // frames per case: the picture lags the data by 2
const VERIFY_ROLLS = [-24, -12, 0, 12, 24];
interface Row { roll: number; cost: number; late: boolean; cop: number; spans: number; edges: number; hwPx: number; picPx: number; truthPx: number; screenPx: number; clashes: number; odd: number }
interface VerifyTask { cases: { pose: Pose; roll: number }[]; i: number; held: number; rows: Row[] }
let task: VerifyTask | null = null;

function measure(E: VAmigaHook, st: Status, f: Frame, pic: () => Uint8Array): Row {
    const cam = camOf(f.pose);
    const { mask, clashes } = modelMaskRoll(f.edges);
    const hw = readMaskRoll(E.chip(), maskPlane(f.draw));
    const scr = screenTruth(cam, f.roll), shown = onScreen(mask, f.roll);
    return {
        roll: f.roll.deg, cost: pc(lineCost(st)), late: late(st), cop: f.cop, spans: f.spans.length, edges: f.edges.plans.length,
        hwPx: diffRoll(hw, mask), picPx: countDiff(pic(), expected(f, mask)),
        truthPx: diffRoll(mask, truthMaskRoll(truthRoll(cam, f.roll))), screenPx: countDiff(shown, scr), clashes, odd: classOdd,
    };
}

function startVerify(): void {
    const cases: { pose: Pose; roll: number }[] = [];
    for (const p of testPoses(12)) for (const roll of VERIFY_ROLLS) cases.push({ pose: p, roll });
    task = { cases, i: 0, held: 0, rows: [] };
    $('out').textContent = 'verifying...';
}

function finishVerify(t: VerifyTask): void {
    const r = t.rows, n = r.length || 1;
    const avg = (k: keyof Row): number => r.reduce((a, x) => a + (x[k] as number), 0) / n;
    const max = (k: keyof Row): number => Math.max(0, ...r.map((x) => x[k] as number));
    const sum = (k: keyof Row): number => r.reduce((a, x) => a + (x[k] as number), 0);
    const out = [
        'Verify: 12 fixed poses x rolls ' + VERIFY_ROLLS.join(' ') + ' = ' + r.length + ' cases, rays every ' + ui.spacing + ', floor ' + ui.floor,
        '',
        'cost, % of the 313-line frame, avg / worst',
        '  blitter (clear, ' + avg('edges').toFixed(0) + ' edge lines, full-height fill): ' + avg('cost').toFixed(1) + ' / ' + max('cost').toFixed(1) +
            (r.some((x) => x.late) ? ' (some late)' : ''),
        '  copper: ' + avg('cop').toFixed(0) + ' / ' + max('cop') + ' instructions = about ' + copPc(avg('cop')).toFixed(2) + ' / ' + copPc(max('cop')).toFixed(2) + '% CPU (estimated, not measured)',
        '  CPU (rays, shade, planes, mask list): god mode, JS - not measured here',
        '',
        'per roll: blitter % avg / worst, edge lines avg',
        ...VERIFY_ROLLS.map((deg) => {
            const q = r.filter((x) => x.roll === deg), m = q.length || 1;
            return '  ' + String(deg).padStart(3) + ' deg: ' + (q.reduce((a, x) => a + x.cost, 0) / m).toFixed(1) + ' / ' +
                Math.max(0, ...q.map((x) => x.cost)).toFixed(1) + ', ' + (q.reduce((a, x) => a + x.edges, 0) / m).toFixed(0) + ' lines';
        }),
        '',
        'checks (px that differ)',
        '  blitter vs software model: ' + sum('hwPx') + ' (all cases)',
        '  picture vs model (copper shear, colours): ' + sum('picPx') + ' (all cases)' + (sum('odd') ? ', odd colours ' + sum('odd') : ''),
        '  model vs per-column truth: ' + avg('truthPx').toFixed(1) + ' / ' + max('truthPx') + ' a frame (of ' + BW * BH + ')',
        '  on screen vs 3D truth: ' + avg('screenPx').toFixed(1) + ' / ' + max('screenPx') + ' a frame (of ' + SHOW * BH + ', ' +
            (avg('screenPx') / (SHOW * BH) * 100).toFixed(2) + '%)',
        '  pixels toggled twice: ' + sum('clashes'),
    ];
    $('out').textContent = out.join('\n');
}

// --- frame hook --------------------------------------------------------------------------------------------
function frame(E: VAmigaHook, pic: () => Uint8Array): void {
    S.frame++;
    const st = Amigo.status(E);
    if (S.frame > 2) { recent.push(lineCost(st)); if (recent.length > 25) recent.shift(); if (late(st)) lateFrames++; }
    if (task) {
        const c = task.cases[task.i];
        pose = c.pose; ui.roll = c.roll;
        if (task.held === HOLD - 1 && last) task.rows.push(measure(E, st, last, pic));
        if (++task.held >= HOLD) {
            task.held = 0;
            if (++task.i >= task.cases.length) { finishVerify(task); task = null; }
        }
    } else {
        const turn = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
        const fwd = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
        const side = (keys.has('s') ? 1 : 0) - (keys.has('a') ? 1 : 0);
        if (turn || fwd || side) pose = walk(pose, fwd * 0.04, side * 0.04, turn * 0.035);
    }
    last = render(E, pose, ui.spacing);
    if (!task && S.frame % 10 === 0) showStatus(last);
}

function showStatus(f: Frame): void {
    const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const mx = recent.length ? Math.max(...recent) : 0;
    $('status').textContent = 'roll ' + f.roll.deg + ' deg | blitter ' + pc(avg).toFixed(1) + '% (max ' + pc(mx).toFixed(1) + '%) | copper ' + f.cop +
        ' instr (~' + copPc(f.cop).toFixed(2) + '% CPU) | rays ' + f.stats.rays + ' spans ' + f.spans.length + ' edges ' + f.edges.plans.length + ' | late ' + lateFrames;
}

// --- page ----------------------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };
const setRoll = (deg: number): void => {
    ui.roll = Math.max(-MAX_DEG, Math.min(MAX_DEG, Math.round(deg)));
    $<HTMLInputElement>('roll').value = String(ui.roll);
};

$<HTMLSelectElement>('rays').onchange = (e) => { ui.spacing = Number((e.target as HTMLSelectElement).value); };
$<HTMLSelectElement>('map').onchange = (e) => { pose = setMap(Number((e.target as HTMLSelectElement).value)); floorCol = floorColours(HALF, K, SH, drawDist()); };
$<HTMLSelectElement>('floor').onchange = (e) => { ui.floor = (e.target as HTMLSelectElement).value as Floor; };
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
            startVerify, setRoll, out: () => $('out').textContent, busy: () => task !== null,
            setMap: (i: number) => { pose = setMap(i); floorCol = floorColours(HALF, K, SH, drawDist()); },
            setFloor: (f: Floor) => { ui.floor = f; }, setSpacing: (s: number) => { ui.spacing = s; },
            setPose: (x: number, y: number, yaw: number) => { pose = { x, y, yaw }; }, pose: () => pose,
            rgba: () => { const g = grab(); return Array.from(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)); },
        };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
