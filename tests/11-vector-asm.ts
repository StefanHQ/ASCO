/*
 * Test 11: the vector mask player in 68000 asm (vectorplayer/asm/vplay.s).
 * The page loads the player and a VPL2 stream into chip RAM once and hands the
 * machine over (ST_HOOK); after that JS only reads the player's counters.
 * Verify renders single frames and compares them with the software model of
 * test 8; Sweep measures edge modes and ring sizes.
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook } from '../amigo/src/amigo';
import { modelLines, modelFill, diffGrid, RW, RH, RY0, type Line } from './mask-fill/mask';
import { toVpl, classify, readBox, CODE, VCTL, DATA, VC, type Vpl } from './mask-fill/vpl';
import { unpackVpk } from './mask-fill/vpk';
import testData from '../vectorplayer/data/test.json';
import cubesData from '../vectorplayer/data/cubes.json';

const { MAP, ST, LINES_PER_FRAME } = Amigo;
const VPLAY_URL = new URL('../vectorplayer/prebuilt/vplay.bin', import.meta.url).href;

interface DataSet { frames: { lines: Line[] }[]; hold?: number; vpk?: Uint8Array; }
type DataKind = 'data' | 'cubes' | 'loaded';
const DATASETS: Record<DataKind, DataSet | null> = {
    data: testData as unknown as DataSet, cubes: cubesData as unknown as DataSet, loaded: null,
};
const PHASES = ['lines tail', 'prepass', 'fill start', 'cpu dots+edges', 'fill wait', 'lines feed'];
const ui = { data: 'data' as DataKind, name: 'test.json', slots: 4, cpumax: 1, hold: 0, rows: 1, packed: true };
/** rows mode: each row of the data is ui.rows screen lines; the player draws rows (y / rows), the copper repeats them */
let rowsCache: { src: unknown; rows: number; frames: { lines: Line[] }[] } | null = null;
function framesOf(ds: { frames: { lines: Line[] }[] }): { lines: Line[] }[] {
    if (ui.rows === 1) return ds.frames;
    if (rowsCache && rowsCache.src === ds && rowsCache.rows === ui.rows) return rowsCache.frames;
    const y = (v: number): number => RY0 + Math.round((v - RY0) / ui.rows);
    const frames = ds.frames.map((f) => ({ lines: f.lines.map((l) => [l[0], y(l[1]), l[2], y(l[3])] as Line) }));
    rowsCache = { src: ds, rows: ui.rows, frames };
    return frames;
}
let E: VAmigaHook | null = null;
let vpl: Vpl | null = null;
let busy = false;                               // a verify or sweep runs

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };
const pc = (lines: number, budget = LINES_PER_FRAME): string => (lines / budget * 100).toFixed(1) + '%';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms: number): Promise<boolean> {
    const t0 = performance.now();
    while (!cond()) { if (performance.now() - t0 > ms) return false; await sleep(20); }
    return true;
}
const r16 = (o: number): number => E!.read16(VCTL + o);
const r32 = (o: number): number => E!.read32(VCTL + o) >>> 0;

// --- talking to the player -----------------------------------------------------------
async function halt(): Promise<void> {
    if (r32(VC.MAGIC) !== 0x56504c59) return;           // not running yet
    E!.write16(VCTL + VC.CMD, 3);
    await until(() => r16(VC.CMD) === 0 && r16(VC.STATE) === 0, 3000);
}
/** (Re)loads the stream and settings and starts playing. */
async function restart(): Promise<void> {
    const ds = DATASETS[ui.data];
    if (!ds) return;
    await halt();
    vpl = toVpl(framesOf(ds), ui.hold || ds.hold || 2);
    if (ds.vpk && ui.packed) {                          // the packed stream as it is; the player unpacks each frame
        const b = ds.vpk.slice();
        b[6] = 0; b[7] = ui.hold || ds.hold || 2;        // the rate select overrides the stream's hold
        E!.writeBytes(DATA, b);
    } else E!.writeBytes(DATA, vpl.bytes);
    E!.write16(VCTL + VC.SLOTS, ui.slots);
    E!.write16(VCTL + VC.CPUMAX, ui.cpumax);
    E!.write16(VCTL + VC.ROWS, ui.rows);
    E!.write32(VCTL + VC.DATA, DATA);
    E!.write16(VCTL + VC.CMD, 1);
    if (E!.read32(MAP.STATUS + ST.HOOK) !== CODE && r32(VC.MAGIC) !== 0x56504c59) E!.write32(MAP.STATUS + ST.HOOK, CODE);
    await until(() => r16(VC.CMD) === 0, 5000);         // the player took the command (its counters are reset)
    $('out').textContent = budgetText();
}

function busyTable(): number[] {
    const n = r16(VC.FRAMES), t: number[] = [];
    for (let i = 0; i < n; i++) t.push(E!.read16(VCTL + VC.TIMES + 2 * i));
    return t;
}
function phaseText(): string {
    const n = r16(VC.FRAMES), names = PHASES;
    return names.map((nm, i) => nm.padEnd(16) + pc(r32(VC.LPH + 4 * i) / n)).join('\n');
}
function budgetText(): string {
    const ds = DATASETS[ui.data];
    if (!ds || !vpl) return '';
    const c = framesOf(ds).map((f) => classify(f.lines, ui.cpumax));
    const sum = (k: 'blit' | 'cpu' | 'dots' | 'cpuRows'): string => (c.reduce((a, x) => a + x[k], 0) / c.length).toFixed(1);
    return [ui.name, 'frames ' + vpl.frames + '  edges/frame avg ' + (vpl.edges / vpl.frames).toFixed(0) + ' max ' + vpl.maxEdges +
        '  VPL2 ' + (vpl.bytes.length / 1024).toFixed(1) + ' KB' + (ds.vpk ? '  VPK ' + (ds.vpk.length / 1024).toFixed(1) + ' KB' +
            (ui.packed ? ' (in memory)' : '') : ''),
    'per frame: blitter lines ' + sum('blit') + ', cpu edges ' + sum('cpu') + ' (' + sum('cpuRows') + ' rows), dots ' + sum('dots')].join('\n');
}

function showStats(): void {
    if (!E || r32(VC.MAGIC) !== 0x56504c59) return;
    const st = r16(VC.STATE);
    if (st === 0xff) { $('cost').textContent = 'bad data'; return; }
    if (st !== 1) return;
    const passes = r16(VC.PASSES), rp = r16(VC.RPASSES), hold = r16(VC.HOLD) || 2;
    const shown = (r32(VC.SHOWN) + 1) >>> 0;
    let s = 'shown ' + shown + ' | drops ' + r32(VC.DROPS);
    if (rp > 0) {
        const t = busyTable(), avg = t.reduce((a, b) => a + b, 0) / t.length, worst = Math.max(...t);
        s += ' | busy avg ' + pc(avg) + ' worst ' + pc(worst) + ' of a 50 Hz frame (' + pc(avg, hold * LINES_PER_FRAME) + ' / ' +
            pc(worst, hold * LINES_PER_FRAME) + ' of ' + (50 / hold).toFixed(1) + ' fps)';
    }
    if (r16(VC.PACKED) && r16(VC.FUSED)) s += ' | read in place';
    else if (r16(VC.PACKED) && rp > 0) s += ' | unpack avg ' + pc(r32(VC.LDECS) / r16(VC.FRAMES));
    if (passes > 0) s += ' | last pass drops ' + r32(VC.PDROPS);
    $('cost').textContent = s;
}

// --- Verify: single frames against the model ---------------------------------------------
async function startVerify(): Promise<string> {
    const ds = DATASETS[ui.data];
    if (!E || !ds || busy) return '';
    busy = true;
    const n = ds.frames.length, picks = [...new Set([0, n >> 2, n >> 1, (3 * n) >> 2, n - 1])];
    const rep = ['Verify (asm slot vs software model), edges ' + ui.cpumax];
    for (const f of picks) {
        E.write16(VCTL + VC.DONE, 0xffff);
        E.write16(VCTL + VC.ARG, f);
        E.write16(VCTL + VC.CMD, 2);
        const ok = await until(() => r16(VC.STATE) === 3 && r16(VC.DONE) === f, 5000);
        if (!ok) { rep.push('frame ' + f + ': no answer (state ' + r16(VC.STATE) + ')'); continue; }
        const got = readBox(E.chip(), r32(VC.SBUF), r32(VC.SBOX), RW, RH);
        const want = modelFill(modelLines(framesOf(ds)[f].lines, 'first'), 'edge-right-in');
        const d = diffGrid(got, want);
        rep.push(('frame ' + f).padEnd(11) + (d.count === 0 ? 'MATCH' : 'DIFF ' + d.count + ' px, first at ' + d.x + ',' + d.y) +
            '  busy ' + pc(r16(VC.LAST)));
        $('out').textContent = rep.join('\n');
    }
    busy = false;
    await restart();
    $('out').textContent = rep.join('\n');
    return rep.join('\n');
}

/** The frame on screen right now against the model (the pipelined path, while playing). */
function checkShown(): { frame: number; diff: number } | null {
    const ds = DATASETS[ui.data];
    if (!E || !ds || r16(VC.STATE) !== 1 || (r32(VC.SHOWN) | 0) < 0) return null;
    let frame = -1, buf = 0, box = 0;
    for (let i = 0; i < 3; i++) {                        // a vertical blank in between: read again
        frame = r16(VC.SHOWF); buf = r32(VC.SBUF); box = r32(VC.SBOX);
        if (frame === r16(VC.SHOWF) && buf === r32(VC.SBUF)) break;
    }
    const got = readBox(E.chip(), buf, box, RW, RH);
    const want = modelFill(modelLines(framesOf(ds)[frame].lines, 'first'), 'edge-right-in');
    return { frame, diff: diffGrid(got, want).count };
}

// --- Sweep: edge modes and ring sizes ---------------------------------------------------------
async function measure(slots: number, cpumax: number): Promise<{ avg: number; worst: number; drops: number; ph: number[] } | null> {
    ui.slots = slots; ui.cpumax = cpumax;
    await restart();
    const ok = await until(() => r16(VC.PASSES) >= 2, 600000);
    if (!ok) return null;
    const t = busyTable(), n = t.length;
    return { avg: t.reduce((a, b) => a + b, 0) / n, worst: Math.max(...t), drops: r32(VC.PDROPS), ph: PHASES.map((_, i) => r32(VC.LPH + 4 * i) / n) };
}
async function startSweep(configs?: [number, number][], hold?: number): Promise<string> {
    if (!E || busy) return '';
    busy = true;
    const keep = { slots: ui.slots, cpumax: ui.cpumax, hold: ui.hold };
    if (hold !== undefined) ui.hold = hold;
    const list = configs ?? [[2, 0], [2, 1], [2, 4], [2, 8], [3, 1], [4, 1], [6, 1], [8, 1]];
    const fhold = ui.hold || DATASETS[ui.data]?.hold || 2;
    const rep = ['Sweep ' + ui.name + ': busy per frame in % of a 50 Hz frame (budget at ' + (50 / fhold).toFixed(1) + ' fps: ' +
        (fhold * 100) + '%), drops in the 2nd pass',
    'edges  slots |  avg    worst | drops | ' + PHASES.map((p) => p.split(' ')[0].slice(0, 6).padStart(6)).join(' ')];
    for (const [slots, cpumax] of list) {
        const m = await measure(slots, cpumax);
        const name = cpumax === 0 ? 'blit' : cpumax === 1 ? 'dots' : 'cpu' + cpumax;
        rep.push(m ? name.padEnd(6) + String(slots).padStart(6) + ' | ' + pc(m.avg).padStart(6) + ' ' + pc(m.worst).padStart(7) + ' | ' +
            String(m.drops).padStart(5) + ' | ' + m.ph.map((x) => pc(x).padStart(6)).join(' ') : name + ' ' + slots + ': timeout');
        $('out').textContent = rep.join('\n');
    }
    ui.slots = keep.slots; ui.cpumax = keep.cpumax; ui.hold = keep.hold;
    busy = false;
    await restart();
    $('out').textContent = rep.join('\n');
    return rep.join('\n');
}

// --- page ------------------------------------------------------------------------------------------
$<HTMLSelectElement>('data').onchange = (e) => {
    ui.data = (e.target as HTMLSelectElement).value as DataKind;
    ui.name = ui.data === 'data' ? 'test.json' : ui.data === 'cubes' ? 'cubes.json' : ui.name;
    void restart().catch((err: Error) => { $('out').textContent = err.message; });
};
$<HTMLSelectElement>('rate').onchange = (e) => { ui.hold = Number((e.target as HTMLSelectElement).value); void restart(); };
$<HTMLSelectElement>('slots').onchange = (e) => { ui.slots = Number((e.target as HTMLSelectElement).value); void restart(); };
$<HTMLSelectElement>('rows').onchange = (e) => { ui.rows = Number((e.target as HTMLSelectElement).value); void restart(); };
$<HTMLSelectElement>('stream').onchange = (e) => { ui.packed = (e.target as HTMLSelectElement).value === 'vpk'; void restart(); };
$<HTMLSelectElement>('edges').onchange = (e) => { ui.cpumax = Number((e.target as HTMLSelectElement).value); void restart(); };
$<HTMLInputElement>('load').onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
        const raw = new Uint8Array(await file.arrayBuffer());
        let ds: DataSet & { format?: string };
        if (raw[0] === 0x56 && raw[1] === 0x50 && raw[2] === 0x4b) {        // 'VPK': packed stream
            const v = unpackVpk(raw);
            ds = { format: 'mask-lines', frames: v.frames, hold: v.hold, vpk: raw };
        } else ds = JSON.parse(new TextDecoder().decode(raw)) as DataSet & { format?: string };
        if (ds.format !== 'mask-lines' || !Array.isArray(ds.frames) || !ds.frames.length) throw new Error('not a mask-lines file');
        DATASETS.loaded = ds;
        const opt = $<HTMLOptionElement>('loadedOpt');
        opt.disabled = false; opt.textContent = 'file: ' + file.name;
        $<HTMLSelectElement>('data').value = 'loaded'; ui.data = 'loaded'; ui.name = file.name;
        await restart();
    } catch (err) { $('out').textContent = 'Load failed: ' + (err as Error).message; }
};
$('verify').onclick = () => { void startVerify(); };
$('sweep').onclick = () => { void startSweep(); };

Amigo.boot($<HTMLIFrameElement>('emu'), 'host.adf', log)
    .then(async (w) => {
        E = w.vAmigaHook;
        E.writeBytes(CODE, new Uint8Array(await (await fetch(VPLAY_URL)).arrayBuffer()));
        await restart();
        await until(() => r32(VC.MAGIC) === 0x56504c59, 5000);
        log(r32(VC.MAGIC) === 0x56504c59 ? 'running' : 'ERROR the player did not start');
        setInterval(() => { if (!busy) showStats(); }, 250);
        (window as unknown as Record<string, unknown>).vpTest = {
            startVerify, startSweep, out: () => $('out').textContent, cost: () => $('cost').textContent, checkShown,
            stats: () => ({ fused: r16(VC.FUSED), decl: r16(VC.DECL), unpack: r16(VC.PACKED) ? r32(VC.LDECS) / r16(VC.FRAMES) : 0, state: r16(VC.STATE), passes: r16(VC.PASSES), drops: r32(VC.DROPS), shown: r32(VC.SHOWN), rendered: r32(VC.RENDERED), vb: r32(VC.VB), times: busyTable() }),
        };
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
