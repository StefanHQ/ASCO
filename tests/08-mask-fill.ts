/*
 * Test 8: mask fill (outside the editor)
 * A one-colour shape from a per-frame line list: clear the region, draw the
 * edges with the blitter in line mode (XOR, one pixel per row), fill with the
 * blitter. God mode: the chipset is real, JS only builds the register writes.
 * Measures the cost in beam lines (% of the frame) and checks the picture
 * against a software model (Verify).
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook, Status } from '../amigo/src/amigo';
import {
    frameBlits, shapeLines, modelLines, modelFill, readGrid, diffGrid,
    type ShapeKind, type Sing, type FillVar, type Grid, type Line,
} from './mask-fill/mask';

import maskData from '../vectorplayer/data/test.json';
import cubesData from '../vectorplayer/data/cubes.json';
import { unpackVpk, type Vpk } from './mask-fill/vpk';
import { unpackTvq, tvqBudget, TvqPlayer, type Tvq } from './mask-fill/tvq';

const { MAP, REG, LINES_PER_FRAME } = Amigo;

// --- data: the line lists made by vectorplayer/tools/svg2lines.mjs ---------------------
type DataKind = 'data' | 'cubes' | 'loaded';
type Shape = ShapeKind | DataKind;
interface RefPoly { closed: boolean; pts: [number, number][]; }
interface DataFrame { lines: Line[]; ref: RefPoly[]; }
interface DataSet { frames: DataFrame[]; refFill?: 'evenodd' | 'nonzero'; hold?: number; packed?: Vpk; tvq?: Tvq; }
const DATASETS: Record<DataKind, DataSet> = { data: maskData as unknown as DataSet, cubes: cubesData as unknown as DataSet, loaded: { frames: [{ lines: [], ref: [] }] } };
const isData = (s: Shape): s is DataKind => s === 'data' || s === 'cubes' || s === 'loaded';
const MAX_LINES = 1200;                     // the copper list buffer (64 KB) holds about 1300 line blits

/** what a data set costs to keep: edges per frame and a plain size estimate (4 bytes per edge, 2 per ring, 2 per frame) */
function budget(name: string, ds: DataSet): string {
    if (ds.tvq) return tvqBudget(name, ds.tvq);
    if (ds.packed) {
        const v = ds.packed, secs = ds.frames.length * v.hold / 50, c = ds.frames.map((f) => f.lines.length);
        return [name + (v.grid > 1 || v.mid ? ' (packed VPK2, grid ' + v.grid + (v.mid ? ', middle steps)' : ')') : ' (packed VPK1)'), 'frames      ' + ds.frames.length + ' @ ' + (50 / v.hold).toFixed(1) + ' fps (' + secs.toFixed(1) + ' s)',
            'edges/frame avg ' + (v.vertices / ds.frames.length).toFixed(0) + '  max ' + Math.max(...c) + '  min ' + Math.min(...c),
            'size        ' + (v.bytes / 1024).toFixed(1) + ' KB (' + (v.bytes / v.vertices).toFixed(2) + ' B/vertex)',
            'per second  ' + (v.bytes / secs / 1024).toFixed(1) + ' KB/s'].join('\n');
    }
    const c = ds.frames.map((f) => f.lines.length), total = c.reduce((a, b) => a + b, 0);
    const rings = ds.frames.reduce((a, f) => a + f.ref.length, 0);
    const bytes = total * 4 + rings * 2 + ds.frames.length * 2;
    const hold = ds.hold ?? DATA_HOLD;
    return [name, 'frames      ' + ds.frames.length + ' @ ' + (50 / hold).toFixed(1) + ' fps (' + (ds.frames.length * hold / 50).toFixed(1) + ' s)',
        'edges/frame avg ' + (total / ds.frames.length).toFixed(0) + '  max ' + Math.max(...c) + '  min ' + Math.min(...c),
        'edges total ' + total, 'size        ' + (bytes / 1024).toFixed(1) + ' KB (4 B/edge + 2 B/ring + 2 B/frame)',
        'per second  ' + (bytes / (ds.frames.length * hold / 50) / 1024).toFixed(1) + ' KB/s'].join('\n');
}
const DATA_HOLD = 2;                        // vertical blanks per data frame (25 Hz)
/** the line list of a shape; for 'data', t is the frame number */
function linesFor(shape: Shape, n: number, t: number): Line[] {
    if (isData(shape)) { const F = DATASETS[shape].frames; return F[((Math.floor(t) % F.length) + F.length) % F.length].lines; }
    return shapeLines(shape, n, t);
}

// chip RAM used by this test (beyond Amigo's map): long copper lists and the CPU blit list
const COP_A = 0x090000, COP_B = 0x0A0000, CPU_LIST = 0x0B0000;
const BOOKS = 0x0C0000;                     // tile codebooks (TVQ files), one 64 KB page each
const MAX_TILES = 1500;                     // blits a frame (copper list and CPU list space)
const PLANES = [MAP.PF1, MAP.PF2];          // one bitplane, double buffered: one is drawn while the other is shown

type Mode = 'copper' | 'cpu';
type Part = 'clear' | 'lines' | 'fill';
const PARTS_OF: Record<Part, { lines: boolean; fill: boolean }> = {
    clear: { lines: false, fill: false },
    lines: { lines: true, fill: false },
    fill: { lines: true, fill: true },
};
/** the reference overlay: the original SVG outlines of the frame that is on screen, over the emulator picture */
function drawOverlay(): void {
    const ov = $<HTMLCanvasElement>('ov');
    const fr = $<HTMLIFrameElement>('emu');
    const cv = fr.contentDocument?.getElementById('canvas');
    if (!ui.ref || !isData(ui.shape) || S.shown < 0 || !cv) { ov.style.display = 'none'; return; }
    const r = cv.getBoundingClientRect();
    const px = fr.offsetLeft + r.left, py = fr.offsetTop + r.top;
    ov.style.display = 'block';
    ov.style.left = px + 'px'; ov.style.top = py + 'px';
    if (ov.width !== Math.round(r.width) || ov.height !== Math.round(r.height)) { ov.width = Math.round(r.width); ov.height = Math.round(r.height); }
    const g = ov.getContext('2d')!;
    g.clearRect(0, 0, ov.width, ov.height);
    // The emulator canvas shows a window a little larger than the 320 x 256 plane (border around it):
    // measured from a known frame, plane x -8.9 .. 327 and y -8.1 .. 259 (1.917 canvas px per plane px).
    const kx = ov.width / 335.9, ky = ov.height / 267.1;
    const ox = 8.9, oy = 8.1;
    const ds = DATASETS[ui.shape], F = ds.frames;
    const f = F[((S.shown % F.length) + F.length) % F.length];
    g.strokeStyle = 'rgba(0,255,255,0.85)'; g.fillStyle = 'rgba(0,255,255,0.18)'; g.lineWidth = 1;
    g.beginPath();
    for (const poly of f.ref) {
        poly.pts.forEach(([x, y], i) => (i ? g.lineTo((x + ox) * kx, (y + oy) * ky) : g.moveTo((x + ox) * kx, (y + oy) * ky)));
        if (poly.closed) g.closePath();
    }
    g.fill(ds.refFill ?? 'evenodd');
    g.stroke();
}

const SWEEP_N = [8, 16, 32, 64, 128, 256];
const HOLD = 24, SKIP = 4;                  // frames per setting, frames ignored after a change

const ui = { mode: 'copper' as Mode, shape: 'blob' as Shape, n: 32, lines: true, fill: true, animate: true, ref: false };
const S = { t: 0.7, d: 0, prevD: 0, shown: -1, back: COP_A as number, frame: 0, draw: 0, done: 1 };   // draw = index being drawn now, done = last one drawn

// --- tasks: sweep and verify run inside the frame hook ----------------------------
interface Cfg { mode: Mode; shape: Shape; n: number; part: Part; fixedT?: number; }
interface SweepTask {
    kind: 'sweep'; cfgs: Cfg[]; i: number; held: number; sum: number; cnt: number; late: number;
    res: Map<string, { lines: number; drawn: number; late: number }>;
}
interface VerifyTask { kind: 'verify'; cfgs: Cfg[]; i: number; held: number; report: string[]; }
let task: SweepTask | VerifyTask | null = null;
// tile files: the player, and whether the planes must be cleared before it draws (they hold another picture)
let player: TvqPlayer | null = null;
let tilesFresh = true, drawnWhat = 'edges', tileCheckWant = false, tileCheckOut = '';

const key = (c: Cfg): string => c.mode + '/' + c.n + '/' + c.part;

// --- one frame ---------------------------------------------------------------------
let lastDrawn = 0;
let cut = false;
function applyCfg(E: VAmigaHook, mode: Mode, parts: { lines: boolean; fill: boolean }, lines: Line[]): void {
    cut = lines.length > MAX_LINES;
    if (cut) lines = lines.slice(0, MAX_LINES);
    const { blits, drawn } = frameBlits(lines, PLANES[S.draw], parts);
    lastDrawn = drawn; drawnWhat = 'edges';
    applyBlits(E, mode, blits);
}
/** tile file: blit the tiles that differ between the back plane and frame d */
function applyTiles(E: VAmigaHook, mode: Mode, d: number): void {
    const p = player!;
    if (tilesFresh) {                       // the planes hold another picture: start from empty planes
        for (const pl of PLANES) E.chip().fill(0, pl, pl + Amigo.PLANE_BYTES);
        p.reset(); tilesFresh = false;
    }
    if (tileCheckWant) {                    // the plane on screen now was finished last frame: compare it with the model
        tileCheckWant = false;
        const want = p.expected(S.done), chip = E.chip(), pl = PLANES[S.done];
        let diff = 0, first = '';
        for (let y = 0; y < 256; y++) for (let x = 0; x < 320; x++) {
            const got = (chip[pl + y * 40 + (x >> 3)] >> (7 - (x & 7))) & 1;
            if (got !== want[y * 320 + x]) { if (!diff) first = x + ',' + y; diff++; }
        }
        tileCheckOut = diff ? 'DIFF ' + diff + ' px (first at ' + first + ')' : 'MATCH';
    }
    p.seek(d);
    const r = p.blits(S.draw, MAX_TILES);
    cut = r.cut; lastDrawn = r.tiles; drawnWhat = 'tiles';
    applyBlits(E, mode, r.blits);
}
function applyBlits(E: VAmigaHook, mode: Mode, blits: Amigo.Blit[]): void {
    const cop = new Amigo.Copper();
    cop.move32(REG.BPL1PTH, PLANES[S.done]);    // show the finished plane while this frame draws the other
    S.done = S.draw; S.draw ^= 1;
    if (mode === 'copper') {
        cop.wait(2);
        Amigo.copperBlits(cop, blits);
        Amigo.setCpuBlits(E, false, CPU_LIST);
    } else {
        E.writeWords(CPU_LIST, Amigo.cpuBlitList(blits));
        Amigo.setCpuBlits(E, true, CPU_LIST);
    }
    const list = cop.end().words;
    E.writeWords(S.back, list);
    E.pokeReg(REG.COP1LCH, S.back >>> 16);
    E.pokeReg(REG.COP1LCL, S.back & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    S.back = S.back === COP_A ? COP_B : COP_A;
}

function lineCost(st: Status, mode: Mode): number {
    if (mode === 'copper') return st.copend - 2;
    const d = st.end - st.start;
    return d < 0 ? d + LINES_PER_FRAME : d;
}

/** The list did not fit in a frame: the CPU list started late (the previous frame was still running),
 *  or the copper list finished at the very end of the frame. */
function overran(st: Status, mode: Mode): boolean {
    if (mode === 'cpu') return st.start > 10 || st.end < st.start;
    return st.copend - 2 > LINES_PER_FRAME - 8;
}

function setup(E: VAmigaHook): void {
    for (const pl of PLANES) E.chip().fill(0, pl, pl + Amigo.PLANE_BYTES);
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x1200);         // one bitplane, colour
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0000);
    E.pokeReg(REG.DIWSTRT, 0x2C81);
    E.pokeReg(REG.DIWSTOP, 0x2CC1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    E.pokeReg(REG.COPCON, 0x0002);          // copper may write blitter registers
    E.pokeReg(REG.COLOR00, 0x012);
    E.pokeReg(REG.COLOR00 + 2, 0xFB5);
}

function frame(E: VAmigaHook, onStatus: (st: Status, mode: Mode, drawn: number) => void): void {
    S.frame++;
    const st = Amigo.status(E);
    let mode = ui.mode, shape = ui.shape, n = ui.n;
    let parts = { lines: ui.lines, fill: ui.fill };
    let t = S.t;

    if (task && task.kind === 'sweep') {
        const cur = task.cfgs[task.i];
        if (task.held >= SKIP) {
            task.sum += lineCost(st, cur.mode); task.cnt++;
            if (overran(st, cur.mode)) task.late++;
        }
        task.held++;
        if (task.held >= HOLD) {
            task.res.set(key(cur), { lines: task.sum / task.cnt, drawn: lastDrawn, late: task.late });
            task.i++; task.held = 0; task.sum = 0; task.cnt = 0; task.late = 0;
            if (task.i >= task.cfgs.length) { finishSweep(task); task = null; }
        }
    } else if (task && task.kind === 'verify') {
        const cur = task.cfgs[task.i];
        task.held++;
        if (task.held === HOLD / 2) task.report.push(verifyStep(E, cur));
        if (task.held >= HOLD) {
            task.i++; task.held = 0;
            if (task.i >= task.cfgs.length) { finishVerify(task); task = null; }
        }
    }
    if (task) {
        const c = task.cfgs[task.i];
        mode = c.mode; shape = c.shape; n = c.n; parts = PARTS_OF[c.part];
        t = c.fixedT ?? S.t;
        if (c.fixedT === undefined) S.t += 0.05;
    } else if (ui.animate) S.t += 0.05;

    let lines: Line[];
    if (isData(shape) && !task && DATASETS[shape].tvq && player) {
        const ds = DATASETS[shape];
        if (ui.animate && S.frame % (ds.hold ?? DATA_HOLD) === 0) S.d++;
        S.shown = S.prevD; S.prevD = S.d;
        applyTiles(E, mode, ((S.d % ds.frames.length) + ds.frames.length) % ds.frames.length);
        drawOverlay();
        if (S.frame % 10 === 0) onStatus(st, mode, lastDrawn);
        return;
    }
    tilesFresh = true;
    if (isData(shape) && !task) {
        if (ui.animate && S.frame % (DATASETS[shape].hold ?? DATA_HOLD) === 0) S.d++;
        lines = linesFor(shape, n, S.d);
        S.shown = S.prevD; S.prevD = S.d;       // the shown plane is the one drawn one frame ago
    } else {
        lines = linesFor(shape, n, t);
        S.shown = -1;
    }
    applyCfg(E, mode, parts, lines);
    drawOverlay();
    if (!task && S.frame % 10 === 0) onStatus(st, mode, lastDrawn);
}

// --- Verify: the picture against the software model ----------------------------------
function verifyStep(E: VAmigaHook, c: Cfg): string {
    const lines = linesFor(c.shape, c.n, c.fixedT ?? 0);
    const got: Grid = readGrid(E.chip(), PLANES[S.done]);
    const set = got.reduce((a, b) => a + b, 0);
    const tag = c.shape + ' n=' + c.n + ' ' + c.part;
    const singList: Sing[] = ['first', 'last'];
    const fillList: FillVar[] = ['edge-right-in', 'edge-left-in'];
    const ok: string[] = [];
    let best = { count: Infinity, x: 0, y: 0, what: '' };
    for (const sing of singList) {
        const m = modelLines(lines, sing);
        if (c.part === 'lines') {
            const d = diffGrid(got, m);
            if (d.count === 0) ok.push('sing=' + sing);
            else if (d.count < best.count) best = { ...d, what: 'sing=' + sing };
        } else {
            for (const f of fillList) {
                const d = diffGrid(got, modelFill(m, f));
                if (d.count === 0) ok.push('sing=' + sing + ' fill=' + f);
                else if (d.count < best.count) best = { ...d, what: 'sing=' + sing + ' fill=' + f };
            }
        }
    }
    const res = ok.length ? 'MATCH ' + ok.join(' | ') : 'DIFF ' + best.count + ' px (' + best.what + ', first at ' + best.x + ',' + best.y + ')';
    return tag.padEnd(24) + ' set=' + String(set).padStart(5) + '  ' + res;
}

function startVerify(): void {
    const cfgs: Cfg[] = [];
    const shapes: [Shape, number][] = [['blob', 24], ['star', 7], ['two', 24], ['data', 0], ['cubes', 0]];
    for (const [shape, n] of shapes)
        for (const part of ['lines', 'fill'] as Part[]) cfgs.push({ mode: 'copper', shape, n, part, fixedT: shape === 'cubes' ? 45 : 0 });
    task = { kind: 'verify', cfgs, i: 0, held: 0, report: [] };
    $('out').textContent = 'verifying...';
}
function finishVerify(t: VerifyTask): void {
    $('out').textContent = 'Verify (picture vs software model)\n' + t.report.join('\n');
}

// --- Sweep: cost vs number of lines ----------------------------------------------------
function startSweep(): void {
    const cfgs: Cfg[] = [];
    for (const mode of ['copper', 'cpu'] as Mode[])
        for (const n of SWEEP_N)
            for (const part of ['clear', 'lines', 'fill'] as Part[]) cfgs.push({ mode, shape: 'blob', n, part });
    task = { kind: 'sweep', cfgs, i: 0, held: 0, sum: 0, cnt: 0, late: 0, res: new Map() };
    $('out').textContent = 'sweeping... (' + cfgs.length + ' settings)';
}
const pc = (lines: number, frame: number): string => (lines / frame * 100).toFixed(1).padStart(5);
function finishSweep(t: SweepTask): void {
    const out: string[] = ['Cost in % of the frame (50 Hz = 313 lines), blob shape, wobbling each frame, region 320x180',
        '>100 = the work does not fit in a frame (the list started late or ran past the end)'];
    for (const mode of ['copper', 'cpu'] as Mode[]) {
        out.push('', (mode === 'copper' ? 'COPPER feeds the blitter' : 'CPU (host list runner) feeds the blitter'));
        out.push('lines |  clear |  +lines  |  +fill   | per extra line | 50 Hz total | 25 Hz total');
        let prev: { n: number; lines: number } | null = null;
        for (const n of SWEEP_N) {
            const a = t.res.get(mode + '/' + n + '/clear'), b = t.res.get(mode + '/' + n + '/lines'), c = t.res.get(mode + '/' + n + '/fill');
            if (!a || !b || !c) continue;
            const cell = (r: { lines: number; late: number }): string => r.late ? ' >100 ' : pc(r.lines, LINES_PER_FRAME) + ' ';
            const marg = prev && !b.late ? ((b.lines - prev.lines) / (n - prev.n) / LINES_PER_FRAME * 100).toFixed(3).padStart(8) + '%' : '       -';
            out.push(String(n).padStart(5) + ' | ' + cell(a) + ' | ' + cell(b) + ' | ' + cell(c) + ' | ' + marg.padStart(14) +
                ' | ' + (c.late ? '   >100  ' : pc(c.lines, LINES_PER_FRAME) + '%    ') +
                ' | ' + (c.late ? ' >50 ' : pc(c.lines, LINES_PER_FRAME * 2) + '%'));
            prev = b.late ? null : { n, lines: b.lines };
        }
    }
    $('out').textContent = out.join('\n');
}

// --- page ----------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };

function showStatus(st: Status, mode: Mode, drawn: number): void {
    const lines = lineCost(st, mode);
    $('cost').textContent = mode.toUpperCase() + ' | 50 Hz: ' + (lines / LINES_PER_FRAME * 100).toFixed(1) + '% | 25 Hz: ' +
        (lines / (LINES_PER_FRAME * 2) * 100).toFixed(1) + '% (' + lines + ' lines, ' + drawn + ' ' + drawnWhat + (cut ? ', CUT at ' + (drawnWhat === 'tiles' ? MAX_TILES : MAX_LINES) : '') + ')';
}

$<HTMLSelectElement>('shape').onchange = (e) => { ui.shape = (e.target as HTMLSelectElement).value as Shape; if (isData(ui.shape)) $('out').textContent = budget(ui.shape, DATASETS[ui.shape]); };
$<HTMLSelectElement>('n').onchange = (e) => { ui.n = Number((e.target as HTMLSelectElement).value); };
$<HTMLSelectElement>('mode').onchange = (e) => { ui.mode = (e.target as HTMLSelectElement).value as Mode; };
$<HTMLInputElement>('lines').onchange = (e) => { ui.lines = (e.target as HTMLInputElement).checked; };
$<HTMLInputElement>('fill').onchange = (e) => { ui.fill = (e.target as HTMLInputElement).checked; };
$<HTMLInputElement>('animate').onchange = (e) => { ui.animate = (e.target as HTMLInputElement).checked; };
$<HTMLInputElement>('ref').onchange = (e) => { ui.ref = (e.target as HTMLInputElement).checked; };
$<HTMLInputElement>('load').onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
        let ds: DataSet & { format?: string };
        if (/\.tvq$/i.test(file.name)) {
            const v = unpackTvq(new Uint8Array(await file.arrayBuffer()));
            if (!emu) throw new Error('the emulator is not running yet');
            player = new TvqPlayer(v, BOOKS, PLANES);
            player.upload(emu);
            tilesFresh = true;
            ds = { format: 'mask-lines', frames: Array.from({ length: v.frames }, () => ({ lines: [], ref: [] })), hold: v.hold, tvq: v };
        } else if (/\.vpk$/i.test(file.name)) {
            const v = unpackVpk(new Uint8Array(await file.arrayBuffer()));
            ds = { format: 'mask-lines', frames: v.frames, hold: v.hold, packed: v };
        } else ds = JSON.parse(await file.text()) as DataSet & { format?: string };
        if (ds.format !== 'mask-lines' || !Array.isArray(ds.frames) || !ds.frames.length) throw new Error('not a mask-lines file');
        DATASETS.loaded = ds;
        const opt = $<HTMLOptionElement>('loadedOpt');
        opt.disabled = false; opt.textContent = 'file: ' + file.name;
        $<HTMLSelectElement>('shape').value = 'loaded'; ui.shape = 'loaded'; S.d = 0;
        $('out').textContent = budget(file.name, ds);
    } catch (err) { $('out').textContent = 'Load failed: ' + (err as Error).message; }
};
$('sweep').onclick = () => startSweep();
$('verify').onclick = () => startVerify();

let emu: VAmigaHook | null = null;
Amigo.boot($<HTMLIFrameElement>('emu'), 'host.adf', log)
    .then((w) => {
        const E = w.vAmigaHook;
        emu = E;
        let first = true;
        E.onFrame(() => {
            if (first) {
                setup(E);
                frame(E, showStatus);
                E.pokeReg(REG.DMACON, 0x83C0);      // DMA, bitplanes, copper, blitter
                first = false;
                return;
            }
            frame(E, showStatus);
        });
        // for automated runs: the page exposes its tasks
        (window as unknown as Record<string, unknown>).maskTest = { startSweep, startVerify, out: () => $('out').textContent, status: () => Amigo.status(E), shownFrame: () => S.shown,
            tileCheck: () => { tileCheckWant = true; }, tileResult: () => tileCheckOut, cost: () => $('cost').textContent };
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
