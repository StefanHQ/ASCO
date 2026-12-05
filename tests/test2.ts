/*
 * Test 2 - a tiny editor on top of test 1's scene (step A, JS only)
 *   - click in the picture to select, drag to move (clock, copper bar)
 *   - crude inspector, synced both ways with a tiny scene graph
 *   - timeline from the start of the demo, length 1-60 s; transport: start,
 *     step back, play/pause, step forward, end, loop
 *   - scrubbing, two ways (toggle):
 *     god:  JS recreates any frame from a saved scene state (~1 KB a second)
 *           and the emulator draws it; 1-frame steps
 *     real: emulator snapshots (~11 MB a second), restore and run forward;
 *           4-frame steps
 *
 * Every edit is logged with the frame it applies to, so a replay from a
 * keyframe repeats it. The clock shows scene time (start + frames), so it
 * also runs backwards when scrubbing.
 *
 * The scene drawing (torus, clock, copper list) is copied from test1.js,
 * so test 1 stays untouched.
 */
import * as Amigo from '../amigo/src/amigo';
import type { EmuWindow, VAmigaHook } from '../amigo/src/amigo';

const { MAP, REG, PLANE_BYTES } = Amigo;
const SIZE = 128;                   // torus area, 128 x 128
const AREA_Y = (256 - SIZE) / 2;    // inside the bitmap
const LEFT_X = 16;                  // playfield 1 area, word aligned
const RIGHT_X = 176;                // playfield 2 area, word aligned
const FIRST_LINE = 0x2C;            // first display line (DIWSTRT)
const BAR_CENTRE = FIRST_LINE + 128;
const KEY_EVERY = 50;               // keyframe once per second
const STEP = 4;                     // real scrubbing: 4-frame steps (12.5 fps)

const PF1_PLANES = [0, 1, 2].map(p => MAP.PF1 + p * PLANE_BYTES);
const PF2_PLANES = [0, 1, 2].map(p => MAP.PF2 + p * PLANE_BYTES);
const PALETTE = [
    0x000, 0x013, 0x125, 0x237, 0x359, 0x47B, 0x6AD, 0x9DF,
    0x000, 0x310, 0x520, 0x731, 0x942, 0xB63, 0xD85, 0xFB8,
];

// --- the real blits: copy the left area of PF1 into the right of PF2 --
const BLITS = ((): Amigo.Blit[] => {
    const blits: Amigo.Blit[] = [];
    const offs_src = AREA_Y * 40 + LEFT_X / 8, offs_dst = AREA_Y * 40 + RIGHT_X / 8;
    for (let p = 0; p < 3; p++) {
        blits.push(Amigo.blitCopy(PF1_PLANES[p] + offs_src, PF2_PLANES[p] + offs_dst,
            SIZE / 16, SIZE, 40 - SIZE / 8, 40 - SIZE / 8));
    }
    return blits;
})();

// --- torus mesh and renderer (JS = the "god blitter") ---------------
type Vec3 = [number, number, number];
const R = 1.0, r = 0.42, NU = 28, NV = 14;
const SCALE = 60 / (R + r);
const verts: { p: Vec3; n: Vec3 }[] = [], tris: [number, number, number][] = [];
for (let i = 0; i < NU; i++) {
    const u = i / NU * Math.PI * 2;
    for (let j = 0; j < NV; j++) {
        const v = j / NV * Math.PI * 2;
        const cx = Math.cos(u), sx = Math.sin(u), cv = Math.cos(v), sv = Math.sin(v);
        verts.push({ p: [(R + r * cv) * cx, (R + r * cv) * sx, r * sv], n: [cv * cx, cv * sx, sv] });
    }
}
for (let i = 0; i < NU; i++) {
    for (let j = 0; j < NV; j++) {
        const a = i * NV + j, b = ((i + 1) % NU) * NV + j;
        const c = ((i + 1) % NU) * NV + (j + 1) % NV, d = i * NV + (j + 1) % NV;
        tris.push([a, b, c], [a, c, d]);
    }
}
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
const LIGHT = ((): Vec3 => { const l: Vec3 = [-0.4, -0.6, -0.7], m = Math.hypot(...l); return [l[0] / m, l[1] / m, l[2] / m]; })();
const chunky = new Uint8Array(SIZE * SIZE);
const zbuf = new Float32Array(SIZE * SIZE);
const sx = new Float32Array(verts.length), sy = new Float32Array(verts.length);
const sz = new Float32Array(verts.length), si = new Float32Array(verts.length);

function renderTorus(t: number): void {
    const ax = t * 0.021, ay = t * 0.033, az = t * 0.011;
    const ca = Math.cos(ax), sa = Math.sin(ax), cb = Math.cos(ay), sb = Math.sin(ay);
    const cc = Math.cos(az), sc = Math.sin(az);
    const rot = (q: Vec3): Vec3 => {
        let x = q[0], y = q[1], z = q[2];
        let y1 = y * ca - z * sa, z1 = y * sa + z * ca;
        let x2 = x * cb + z1 * sb, z2 = -x * sb + z1 * cb;
        return [x2 * cc - y1 * sc, x2 * sc + y1 * cc, z2];
    };
    for (let k = 0; k < verts.length; k++) {
        const p = rot(verts[k].p), n = rot(verts[k].n);
        sx[k] = SIZE / 2 + p[0] * SCALE;
        sy[k] = SIZE / 2 + p[1] * SCALE;
        sz[k] = p[2];
        const d = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
        si[k] = 0.12 + 0.88 * Math.max(0, d);
    }
    chunky.fill(0);
    zbuf.fill(Infinity);
    for (const [a, b, c] of tris) rasterise(a, b, c);
}

function rasterise(a: number, b: number, c: number): void {
    const x0 = sx[a], y0 = sy[a], x1 = sx[b], y1 = sy[b], x2 = sx[c], y2 = sy[c];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-6) return;
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxx = Math.min(SIZE - 1, Math.ceil(Math.max(x0, x1, x2)));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxy = Math.min(SIZE - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let y = miny; y <= maxy; y++) {
        const py = y + 0.5;
        for (let x = minx; x <= maxx; x++) {
            const px = x + 0.5;
            let w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
            let w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
            let w2 = 1 - w0 - w1;
            if (w0 < 0 || w1 < 0 || w2 < 0) continue;
            const z = w0 * sz[a] + w1 * sz[b] + w2 * sz[c];
            const o = y * SIZE + x;
            if (z >= zbuf[o]) continue;
            zbuf[o] = z;
            const i = w0 * si[a] + w1 * si[b] + w2 * si[c];
            chunky[o] = 1 + Math.min(6, Math.floor(i * 6 + BAYER[(y & 3) * 4 + (x & 3)]));
        }
    }
}

// --- clock: 64 x 64, 15 colours, as 4 attached sprite pairs ------------
const CLOCK = 64;
const SPR_BYTES = 4 + CLOCK * 4 + 4;
const SPR_ADDR = [0, 1, 2, 3, 4, 5, 6, 7].map(n => MAP.SPRITES + n * 0x200);
const CLOCK_PALETTE: number[] = [0x000];
for (let i = 0; i < 14; i++) { const v = 15 - i; CLOCK_PALETTE.push((v << 8) | (v << 4) | v); }
CLOCK_PALETTE.push(0x000);
const clockImg = new Uint8Array(CLOCK * CLOCK);

function drawClock(date: Date): void {
    const c = (CLOCK - 1) / 2, radius = CLOCK / 2;
    for (let y = 0; y < CLOCK; y++) {
        for (let x = 0; x < CLOCK; x++) {
            const d = Math.hypot(x - c, y - c) / radius;
            clockImg[y * CLOCK + x] = d < 1 ? 1 + Math.min(13, Math.floor(d * 14)) : 0;
        }
    }
    const sec = date.getSeconds(), min = date.getMinutes() + sec / 60;
    hand(min / 60, 20);
    hand(sec / 60, 28);
    function hand(turn: number, length: number): void {
        const a = turn * Math.PI * 2, dx = Math.sin(a), dy = -Math.cos(a);
        for (let t = 0; t <= length; t += 0.5) {
            clockImg[Math.round(c + dy * t) * CLOCK + Math.round(c + dx * t)] = 15;
        }
    }
}

function writeClockImage(E: VAmigaHook): void {
    const ram = E.chip();
    for (let k = 0; k < 4; k++) {
        const even = SPR_ADDR[2 * k] + 4, odd = SPR_ADDR[2 * k + 1] + 4;
        for (let y = 0; y < CLOCK; y++) {
            let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
            for (let x = 0; x < 16; x++) {
                const v = clockImg[y * CLOCK + 16 * k + x];
                b0 = (b0 << 1) | (v & 1); b1 = (b1 << 1) | ((v >> 1) & 1);
                b2 = (b2 << 1) | ((v >> 2) & 1); b3 = (b3 << 1) | ((v >> 3) & 1);
            }
            const o = y * 4;
            ram[even + o] = b0 >> 8; ram[even + o + 1] = b0; ram[even + o + 2] = b1 >> 8; ram[even + o + 3] = b1;
            ram[odd + o] = b2 >> 8; ram[odd + o + 1] = b2; ram[odd + o + 2] = b3 >> 8; ram[odd + o + 3] = b3;
        }
    }
}

function writeClockPosition(E: VAmigaHook, x: number, y: number): void {
    x = Math.round(x); y = Math.round(y);
    const vstart = FIRST_LINE + y, vstop = vstart + CLOCK;
    for (let n = 0; n < 8; n++) {
        const hstart = 0x80 + x + 16 * (n >> 1);
        const pos = ((vstart & 0xFF) << 8) | ((hstart >> 1) & 0xFF);
        const ctl = ((vstop & 0xFF) << 8) | ((n & 1) ? 0x80 : 0) |
            ((vstart >> 8) << 2) | ((vstop >> 8) << 1) | (hstart & 1);
        E.write16(SPR_ADDR[n], pos);
        E.write16(SPR_ADDR[n] + 2, ctl);
    }
}

function buildCopper(bar_line: number, copper_blits: boolean): number[] {
    const cop = new Amigo.Copper();
    for (let p = 0; p < 3; p++) {
        cop.move32(REG.BPL1PTH + (p * 2) * 4, PF1_PLANES[p]);
        cop.move32(REG.BPL1PTH + (p * 2 + 1) * 4, PF2_PLANES[p]);
    }
    for (let s = 0; s < 8; s++) cop.move32(REG.SPR0PTH + s * 4, SPR_ADDR[s]);
    if (copper_blits) {
        cop.wait(2);
        Amigo.copperBlits(cop, BLITS);
    }
    cop.wait(bar_line).move(REG.COLOR00, 0x800);
    cop.wait(bar_line + 1).move(REG.COLOR00, 0xF00);
    cop.wait(bar_line + 2).move(REG.COLOR00, 0x000);
    return cop.end().words;
}

// --- scene graph ---------------------------------------------------------
// The scene is plain data (JSON), so it can be saved with a keyframe.
// TYPES holds what a node type can do: its inspector fields, its box in
// screen pixels (320 x 256, 0,0 = top left of the display window) and
// how dragging changes it.
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

type By = 'cpu' | 'copper';
type Props = Record<string, number | string>;
interface ClockNode { type: 'Clock'; name: string; props: { x: number; y: number; dx: number; dy: number }; held: boolean; }
interface TorusNode { type: 'Torus'; name: string; props: { spin: number }; phase: number; }
interface CopyNode { type: 'BlitCopy'; name: string; props: { by: By }; }
interface BarNode { type: 'CopperBar'; name: string; props: { line: number; speed: number; range: number }; dir: number; held: boolean; }
type SceneNode = ClockNode | TorusNode | CopyNode | BarNode;
interface Scene {
    t: number; back: number; clockStart: number; clockSec: number;
    nodes: { clock: ClockNode; torus: TorusNode; copy: CopyNode; bar: BarNode };
}
type NodeId = keyof Scene['nodes'];
type Box = [x: number, y: number, w: number, h: number];
interface NodeType {
    fields: [key: string, kind: number | string[]][];   // number = input step, list = choices
    box(n: SceneNode): Box;
    drag?(n: SceneNode, x: number, y: number): Props;
    margin?: number;
}
interface Edit { t: number; id: NodeId; set: Props; hold?: boolean; }

const TYPES: Record<SceneNode['type'], NodeType> = {
    Clock: {
        fields: [['x', 1], ['y', 1], ['dx', 1], ['dy', 1]],
        box: (n) => { const p = (n as ClockNode).props; return [p.x, p.y, CLOCK, CLOCK]; },
        drag: (_n, x, y) => ({ x: clamp(Math.round(x), 0, 320 - CLOCK), y: clamp(Math.round(y), 0, 256 - CLOCK) }),
    },
    CopperBar: {
        fields: [['line', 1], ['speed', 1], ['range', 1]],
        box: (n) => [0, (n as BarNode).props.line - FIRST_LINE, 320, 3],
        drag: (_n, _x, y) => ({ line: clamp(Math.round(y) + FIRST_LINE, FIRST_LINE, 0xFD) }),
        margin: 3,
    },
    Torus: {
        fields: [['spin', 0.1]],
        box: () => [LEFT_X, AREA_Y, SIZE, SIZE],
    },
    BlitCopy: {
        fields: [['by', ['cpu', 'copper']]],
        box: () => [RIGHT_X, AREA_Y, SIZE, SIZE],
    },
};
const ORDER: NodeId[] = ['clock', 'torus', 'copy', 'bar'];   // front to back

function newScene(): Scene {
    return {
        t: 0, back: MAP.COPPER_A, clockStart: Date.now(), clockSec: -1,
        nodes: {
            clock: { type: 'Clock', name: 'Clock (sprites)', props: { x: 40, y: 30, dx: 2, dy: 1 }, held: false },
            torus: { type: 'Torus', name: 'Torus (JS draws PF1)', props: { spin: 1 }, phase: 0 },
            copy: { type: 'BlitCopy', name: 'Torus copy (blitter to PF2)', props: { by: 'cpu' } },
            bar: { type: 'CopperBar', name: 'Copper bar', props: { line: BAR_CENTRE, speed: 1, range: 50 }, dir: 1, held: false },
        },
    };
}

let scene = newScene();
let editLog: Edit[] = [];   // { t, id, set, hold } - applied when frame t is computed

// The one way to change the scene (inspector, dragging). While playing
// it applies at the next computed frame. While paused it goes into the
// frame on screen, and that frame is rendered again at once. Either way
// it is logged with its frame, so a replay repeats it, and saved states
// after it are out of date.
function edit(id: NodeId, set: Props, hold?: boolean): void {
    if (!running || scrub.active) return;
    const t = playing ? scene.t : Math.max(START + 1, scene.t - 2);
    editLog.push({ t, id, set, hold });
    keyframes = keyframes.filter(k => k.t <= t);
    sceneKeys = sceneKeys.filter(k => k.t <= t);
    if (!playing) { reseek = true; if (!busy) pump(); }
}

function applyEdits() {
    for (const e of editLog) {
        if (e.t !== scene.t) continue;
        const n = scene.nodes[e.id];
        Object.assign(n.props, e.set);
        if (e.hold !== undefined) (n as { held?: boolean }).held = e.hold;
    }
}

// --- one frame of the scene ----------------------------------------------
function setup(E: VAmigaHook): void {
    const chip = E.chip();
    chip.fill(0, MAP.PF1, MAP.PF1 + 3 * PLANE_BYTES);
    chip.fill(0, MAP.PF2, MAP.PF2 + 3 * PLANE_BYTES);
    E.write32(MAP.BLANK_SPR, 0);
    for (const a of SPR_ADDR) chip.fill(0, a, a + SPR_BYTES);
    E.writeWords(MAP.BLIT_LIST, Amigo.cpuBlitList(BLITS));
    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x6600);
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0024);
    E.pokeReg(REG.DIWSTRT, 0x2C81);
    E.pokeReg(REG.DIWSTOP, 0x2CC1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    E.pokeReg(REG.COPCON, 0x0002);
    PALETTE.forEach((c, i) => E.pokeReg(REG.COLOR00 + i * 2, c));
    CLOCK_PALETTE.forEach((c, i) => E.pokeReg(REG.COLOR00 + (16 + i) * 2, c));
}

// A frame is sim (the scene logic, what a 68000 game loop would do) and
// output (write the frame into the Amiga), then t moves on. God-mode
// scrubbing runs sim alone to get to any frame, then outputs only there.
function sim() {
    applyEdits();
    const n = scene.nodes;
    n.torus.phase += Number(n.torus.props.spin) || 0;

    const b = n.bar, bp = b.props;
    if (!b.held) {
        bp.line += b.dir * bp.speed;
        if (bp.line >= BAR_CENTRE + bp.range) b.dir = -1;
        else if (bp.line <= BAR_CENTRE - bp.range) b.dir = 1;
    }
    bp.line = clamp(Math.round(bp.line), FIRST_LINE, 0xFD);   // copper WAIT here covers lines < 256

    const c = n.clock.props;
    if (!n.clock.held) {
        c.x += c.dx; c.y += c.dy;
        if (c.x <= 0) c.dx = Math.abs(c.dx); else if (c.x >= 320 - CLOCK) c.dx = -Math.abs(c.dx);
        if (c.y <= 0) c.dy = Math.abs(c.dy); else if (c.y >= 256 - CLOCK) c.dy = -Math.abs(c.dy);
        c.x = clamp(c.x, 0, 320 - CLOCK); c.y = clamp(c.y, 0, 256 - CLOCK);
    }
}

function output(E: VAmigaHook): void {
    const n = scene.nodes;

    // torus: JS renders, c2p into playfield 1
    renderTorus(n.torus.phase);
    Amigo.c2p(E.chip(), chunky, SIZE, SIZE, PF1_PLANES, 40, LEFT_X, AREA_Y);

    // clock: scene time, so it runs backwards when scrubbing
    const ms = scene.clockStart + scene.t * 20, sec = Math.floor(ms / 1000);
    if (sec !== scene.clockSec) {
        scene.clockSec = sec;
        drawClock(new Date(ms));
        writeClockImage(E);
    }
    writeClockPosition(E, n.clock.props.x, n.clock.props.y);

    // the real blit copy, by the CPU (host) or by the copper
    const by = n.copy.props.by;
    Amigo.setCpuBlits(E, by === 'cpu');
    E.writeWords(scene.back, buildCopper(n.bar.props.line, by === 'copper'));
    E.pokeReg(REG.COP1LCH, scene.back >>> 16);
    E.pokeReg(REG.COP1LCL, scene.back & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    scene.back = scene.back === MAP.COPPER_A ? MAP.COPPER_B : MAP.COPPER_A;
}

function frame(E: VAmigaHook): void {
    sim();
    output(E);
    scene.t++;
}
// --- timeline, saved states, scrubbing ------------------------------------
// The timeline runs from the start of the demo to `end` (a setting).
// God scrubbing (default): a scene state (JSON, ~1 KB) is saved once a
// second; a jump simulates in JS from the last one before the target and
// lets the emulator draw one frame. Any frame, 1-frame steps.
// Real scrubbing: emulator snapshots (~11 MB) once a second; a jump
// restores one and runs the emulator forward. 4-frame steps.
const START = 1;                    // t of the start state (after setup)
let end = 10 * 50;                  // timeline length in frames
let W!: EmuWindow, E!: VAmigaHook, iframe!: HTMLIFrameElement;
let running = false, hookMode: 'replay' | 'quiet' | null = null, hookRan = false;
let playing = true, scrubMode: 'god' | 'real' = 'god', loop = false, pendingEnd = false;
let keyframes: { t: number; bytes: Uint8Array; state: string }[] = [];                 // real: { t, bytes, state }, sorted; [0] = start, always kept
let sceneKeys: { t: number; state: string }[] = [];                 // god: { t, state }, sorted; [0] = start, always kept
let busy = false, reseek = false;
const stats = { keyMB: 0, takeMs: 0, restoreMs: 0, forwardMs: 0, forwardFrames: 0,
                godMs: 0, godSim: 0, cost: '-' };
const scrub = { active: false, want: null as number | null, release: false, resume: false };
const step = () => (scrubMode === 'god' ? 1 : STEP);
const gridUp = (t: number): number => Math.ceil(t / step()) * step();
const gridDown = (t: number): number => Math.floor(t / step()) * step();

function addKey() {
    const t0 = performance.now();
    const info: { address: number; size: number } = JSON.parse(W.wasm_take_user_snapshot());
    const bytes = W.Module.HEAPU8.slice(info.address, info.address + info.size);
    W.wasm_delete_user_snapshot();
    keyframes = keyframes.filter(k => k.t !== scene.t);
    keyframes.push({ t: scene.t, bytes, state: JSON.stringify(scene) });
    keyframes.sort((a, b) => a.t - b.t);
    stats.takeMs = performance.now() - t0;
    stats.keyMB = bytes.length / 1048576;
}
function wantKey(t: number): boolean {
    return scrubMode === 'real' && t % KEY_EVERY === 0 && t <= end && !keyframes.some(k => k.t === t);
}
function addSceneKey() {
    if (scene.t > end || sceneKeys.some(k => k.t === scene.t)) return;
    sceneKeys.push({ t: scene.t, state: JSON.stringify(scene) });
    sceneKeys.sort((a, b) => a.t - b.t);
}
function afterFrame() {
    if (scene.t % KEY_EVERY === 0) addSceneKey();
    if (wantKey(scene.t)) addKey();
}

// god shows frame t-2 and leaves t-1 written, like a real run does
function rangeMin() { return scrubMode === 'god' ? START + 2 : gridUp(START + 1); }
function rangeMax() { return gridDown(end); }

function seek(target: number, force?: boolean): void {
    target = clamp(target, rangeMin(), rangeMax());
    if (target === scene.t && !force) return;
    if (scrubMode === 'god') godSeek(target); else realSeek(target, force);
    forceRender();
    requestAnimationFrame(() => { if (!playing) forceRender(); });
}

// God: simulate to frame target-2 in JS, write it, let the emulator draw
// it, then write target-1 (the frame a real run would have waiting).
function godSeek(target: number): void {
    const t0 = performance.now(), base = target - 2;
    if (scene.t > base) {
        let k = sceneKeys[0];
        for (const s of sceneKeys) if (s.t <= base) k = s;
        scene = JSON.parse(k.state);
    } else {
        // simulate on from here, unless a saved state is closer
        for (const s of sceneKeys) if (s.t <= base && s.t > scene.t) scene = JSON.parse(s.state);
    }
    const from = scene.t;
    while (scene.t < base) { sim(); scene.t++; if (scene.t % KEY_EVERY === 0) addSceneKey(); }
    scene.clockSec = -1;            // the clock image in chip RAM may be from another second
    frame(E);
    hookMode = 'quiet';
    try { W.Module._wasm_execute_one_frame(); } finally { hookMode = null; }
    frame(E);
    stats.godSim = base - from;
    stats.godMs = performance.now() - t0;
}

// Real: restore the last snapshot before the target and run forward.
function realSeek(target: number, force?: boolean): void {
    let kf: (typeof keyframes)[number] | null = null;
    for (const k of keyframes) if (k.t < target) kf = k;
    if (!kf) return;
    if (force || target < scene.t || kf.t > scene.t) {
        const t0 = performance.now();
        W.wasm_loadfile('amigo-key.vamiga', kf.bytes);
        scene = JSON.parse(kf.state);
        stats.restoreMs = performance.now() - t0;
    } else {
        stats.restoreMs = 0;
    }
    const t1 = performance.now(), from = scene.t;
    hookMode = 'replay';
    try {
        while (scene.t < target) {
            hookRan = false;
            W.Module._wasm_execute_one_frame();
            if (!hookRan) frame(E);     // the hook skips a frame number it already reported
            afterFrame();
        }
    } finally {
        hookMode = null;
    }
    stats.forwardMs = performance.now() - t1;
    stats.forwardFrames = target - from;
}

// Draw the emulator picture now. The emulator page's GPU path skips a
// frame whose number it has drawn already, and after a restore the same
// number comes back, so reset its "last drawn" number first. Drawn once
// more on the next refresh, in case the page cleared its canvas after a
// restore (it does so when it gets the restore's video format message).
function forceRender() {
    try { W.eval('if (typeof frameNr !== "undefined") frameNr = -2;'); } catch (e) { /* software path */ }
    if (typeof W.render_frame === 'function') W.render_frame(performance.now());
}

// Real mode pauses on its 4-frame grid (paused edits are shown by
// rendering the paused frame again, which needs a grid frame there).
function pause() {
    if (!playing) return;
    playing = false;
    W.wasm_halt();
    const g = gridUp(scene.t);
    if (g !== scene.t) seek(g);
}
function play() {
    if (playing || !running) return;
    if (scene.t >= rangeMax()) seek(rangeMin());
    playing = true;
    W.wasm_run();
}
// Jump keeps playing if it was playing; a step pauses.
function jump(target: number): void {
    const was = playing;
    pause();
    seek(target);
    if (was) play();
}
function stepBy(dir: number): void {
    pause();
    seek(dir < 0 ? gridUp(scene.t) - step() : gridDown(scene.t) + step());
}

async function setScrubMode(m: 'god' | 'real'): Promise<void> {
    if (m === scrubMode || !running) return;
    const was = playing, at = scene.t;
    pause();
    scrubMode = m;
    if (m === 'real') {
        // run through the timeline once from the start snapshot to take the
        // snapshots, then go back to where we were
        setStatus('building snapshots');
        await new Promise<void>(r => setTimeout(r, 50));
        realSeek(rangeMax(), true);
        seek(clamp(gridDown(at), rangeMin(), rangeMax()));
        setStatus('running');
    } else {
        keyframes = keyframes.slice(0, 1);     // free all but the start snapshot
    }
    if (was) play();
    updateButtons();
}

function setLength(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    end = clamp(Math.round(seconds), 1, 60) * 50;
    keyframes = keyframes.filter(k => k.t <= end);
    sceneKeys = sceneKeys.filter(k => k.t <= end);
    if (running && !playing && scene.t > rangeMax()) seek(rangeMax());
}

// slider dragging: jumps are queued so only the latest one runs
function scrubStart() {
    if (!running || scrub.active) return;
    scrub.active = true;
    scrub.resume = playing;
    dragging = null;
    pause();
}
function scrubTo(v: number): void {
    if (!scrub.active) return;
    scrub.want = gridDown(v);
    if (!busy) pump();
}
function scrubEnd() {
    if (!scrub.active) return;
    scrub.release = true;
    if (!busy) scrubFinish();
}
function scrubFinish() {
    scrub.release = false;
    scrub.active = false;
    if (scrub.resume) play();
}
async function pump() {
    busy = true;
    while (scrub.want !== null || reseek) {
        try {
            if (scrub.want !== null) {
                const t = scrub.want;
                scrub.want = null;
                seek(t, reseek);
            } else {
                seek(scene.t, true);
            }
            reseek = false;
        } catch (e) { console.error(e); reseek = false; }
        await new Promise<void>(r => requestAnimationFrame(() => r()));
    }
    busy = false;
    if (scrub.release) scrubFinish();
}

// --- viewport: Amiga screen pixels <-> page pixels -------------------------
// The emulator canvas shows texels xOff .. xOff + clipped_width of a line
// and lines yOff .. yOff + clipped_height (the emulator page's own values).
// A texture line starts at the horizontal blank (HBLANK_MIN = $12 colour
// clocks, 8 texels each), and a lores pixel is 4 texels wide, so lores
// position p (display window left edge = $81) is texel 4p - 8 * $12.
const TEXELS_PER_PX = 4, DIW_LEFT = 0x81, HBLANK_TEXELS = 8 * 0x12;
let overlay!: HTMLCanvasElement, octx!: CanvasRenderingContext2D;

function view() {
    const cv = W.document.getElementById('canvas');
    if (!cv) return null;
    const [xOff, yOff, cw, ch] = W.eval('[xOff, yOff, clipped_width, clipped_height]') as number[];
    const r = cv.getBoundingClientRect(), f = iframe.getBoundingClientRect(), o = overlay.getBoundingClientRect();
    const left = f.left - o.left + r.left, top = f.top - o.top + r.top;
    const sxk = r.width / cw, syk = r.height / ch;
    return {
        toX: (X: number) => left + (TEXELS_PER_PX * (DIW_LEFT + X) - HBLANK_TEXELS - xOff) * sxk,
        toY: (Y: number) => top + (FIRST_LINE + Y - yOff) * syk,
        fromX: (px: number) => ((px - left) / sxk + xOff + HBLANK_TEXELS) / TEXELS_PER_PX - DIW_LEFT,
        fromY: (py: number) => (py - top) / syk + yOff - FIRST_LINE,
    };
}

let selected: NodeId | null = null, hover: NodeId | null = null;
let dragging: { id: NodeId; ox: number; oy: number } | null = null;

function hit(X: number, Y: number): NodeId | null {
    for (const id of ORDER) {
        const n = scene.nodes[id], T = TYPES[n.type], m = T.margin || 0;
        const [bx, by, bw, bh] = T.box(n);
        if (X >= bx - m && X < bx + bw + m && Y >= by - m && Y < by + bh + m) return id;
    }
    return null;
}

function pointerXY(ev: PointerEvent): [number, number] | null {
    const v = view(), o = overlay.getBoundingClientRect();
    if (!v) return null;
    return [v.fromX(ev.clientX - o.left), v.fromY(ev.clientY - o.top)];
}

function initOverlay() {
    overlay.addEventListener('pointerdown', (ev) => {
        if (!running || scrub.active) return;
        const p = pointerXY(ev);
        if (!p) return;
        const id = hit(p[0], p[1]);
        select(id);
        if (id && TYPES[scene.nodes[id].type].drag) {
            const [bx, by] = TYPES[scene.nodes[id].type].box(scene.nodes[id]);
            dragging = { id, ox: p[0] - bx, oy: p[1] - by };
            overlay.setPointerCapture(ev.pointerId);
            edit(id, {}, true);
        }
    });
    overlay.addEventListener('pointermove', (ev) => {
        const p = pointerXY(ev);
        if (!p) return;
        if (dragging) {
            const n = scene.nodes[dragging.id];
            edit(dragging.id, TYPES[n.type].drag!(n, p[0] - dragging.ox, p[1] - dragging.oy), true);
        } else {
            hover = running ? hit(p[0], p[1]) : null;
        }
    });
    const up = () => {
        if (dragging) edit(dragging.id, {}, false);
        dragging = null;
    };
    overlay.addEventListener('pointerup', up);
    overlay.addEventListener('pointercancel', up);
    overlay.addEventListener('contextmenu', (ev) => ev.preventDefault());
}

function drawOverlay() {
    const dpr = window.devicePixelRatio || 1;
    const w = overlay.clientWidth, h = overlay.clientHeight;
    if (overlay.width !== Math.round(w * dpr) || overlay.height !== Math.round(h * dpr)) {
        overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr);
    }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, w, h);
    if (!running) return;
    const v = view();
    if (!v) return;
    const box = (id: NodeId, colour: string): void => {
        const n = scene.nodes[id], [bx, by, bw, bh] = TYPES[n.type].box(n);
        const x0 = v.toX(bx), y0 = v.toY(by), x1 = v.toX(bx + bw), y1 = v.toY(by + bh);
        octx.strokeStyle = colour;
        octx.lineWidth = 1;
        octx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(x1 - x0), Math.round(y1 - y0));
    };
    if (hover && hover !== selected) box(hover, 'rgba(255,255,255,0.45)');
    if (selected) box(selected, '#ffd400');
}

// --- inspector -------------------------------------------------------------
let insp!: HTMLElement, inputs: { key: string; input: HTMLInputElement | HTMLSelectElement }[] = [];

function select(id: NodeId | null): void {
    selected = id;
    buildInspector();
}

function fmt(v: unknown): string { return typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v); }

function buildInspector() {
    insp.textContent = '';
    inputs = [];
    const h = (tag: string, text?: string | null, cls?: string): HTMLElement => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

    insp.appendChild(h('div', 'Scene', 'head'));
    for (const id of ORDER) {
        const row = h('div', scene.nodes[id].name, 'node' + (id === selected ? ' sel' : ''));
        row.onclick = () => select(id);
        insp.appendChild(row);
    }
    if (!selected) {
        insp.appendChild(h('div', 'Click something in the picture.', 'hint'));
        return;
    }
    const id = selected, n = scene.nodes[id], T = TYPES[n.type];
    insp.appendChild(h('div', n.name, 'head'));
    insp.appendChild(h('div', 'type ' + n.type, 'hint'));
    for (const [key, kind] of T.fields) {
        const row = h('label', null, 'field');
        row.appendChild(h('span', key, 'prop'));
        let input: HTMLInputElement | HTMLSelectElement;
        if (Array.isArray(kind)) {
            const sel = input = document.createElement('select');
            for (const opt of kind) { const o = document.createElement('option'); o.textContent = opt; o.value = opt; sel.appendChild(o); }
            sel.onchange = () => edit(id, { [key]: sel.value });
        } else {
            const inp = input = document.createElement('input');
            inp.type = 'number';
            inp.step = String(kind);
            inp.oninput = () => { const v = parseFloat(inp.value); if (Number.isFinite(v)) edit(id, { [key]: v }); };
        }
        input.value = fmt((n.props as Props)[key]);
        row.appendChild(input);
        insp.appendChild(row);
        inputs.push({ key, input });
    }
    if (n.type === 'BlitCopy') {
        const info = h('div', '', 'hint');
        info.id = 'copycost';
        insp.appendChild(info);
    }
}

function refreshInspector() {
    if (!selected) return;
    const n = scene.nodes[selected];
    for (const { key, input } of inputs) {
        if (document.activeElement !== input) input.value = fmt((n.props as Props)[key]);
    }
    const info = document.getElementById('copycost');
    if (info) info.textContent = 'cost: ' + stats.cost;
}

// --- transport bar, slider, info --------------------------------------------
let els: Elements | null = null;
function setStatus(s: string): void { if (els) els.status.textContent = s; }

const ICON: Record<string, string> = {
    start: '<rect x="4" y="5" width="2" height="14"/><path d="M13 5 6.5 12 13 19zM20 5l-6.5 7 6.5 7z"/>',
    back: '<path d="M16 5 8 12l8 7z"/>',
    play: '<path d="M7 4v16l13-8z"/>',
    pause: '<rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/>',
    fwd: '<path d="M8 5l8 7-8 7z"/>',
    end: '<path d="M4 5l6.5 7L4 19zM11 5l6.5 7-6.5 7z"/><rect x="18" y="5" width="2" height="14"/>',
    loop: '<path d="M4 13V11a5 5 0 0 1 5-5h9M15 3l3 3-3 3M20 11v2a5 5 0 0 1-5 5H6M9 21l-3-3 3-3" fill="none" stroke="currentColor" stroke-width="2"/>',
};
const svg = (name: string): string => '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">' + ICON[name] + '</svg>';

function buildTransport(bar: HTMLElement): void {
    const btn = (id: string, title: string, fn: () => unknown): HTMLButtonElement => {
        const b = document.createElement('button');
        b.id = id; b.title = title; b.onclick = fn;
        bar.appendChild(b);
        return b;
    };
    const gap = () => { const s = document.createElement('span'); s.className = 'gap'; bar.appendChild(s); };
    btn('t-mode', 'Scrubbing: god (JS recreates any frame) / real (emulator snapshots)',
        () => setScrubMode(scrubMode === 'god' ? 'real' : 'god')).classList.add('wide');
    gap();
    const len = document.createElement('label');
    len.className = 'len';
    len.title = 'Timeline length (1-60 s)';
    len.innerHTML = '<input id="t-len" type="number" min="1" max="60" value="' + end / 50 + '"> s';
    bar.appendChild(len);
    document.getElementById('t-len')!.addEventListener('change', (ev) => setLength(parseFloat((ev.target as HTMLInputElement).value)));
    gap();
    btn('t-start', 'Go to the start', () => running && jump(rangeMin())).innerHTML = svg('start');
    btn('t-back', 'One step back', () => running && stepBy(-1)).innerHTML = svg('back');
    btn('t-play', 'Play / pause', () => { if (playing) pause(); else play(); updateButtons(); });
    btn('t-fwd', 'One step forward', () => running && stepBy(1)).innerHTML = svg('fwd');
    btn('t-end', 'Go to the end', () => running && jump(rangeMax())).innerHTML = svg('end');
    gap();
    btn('t-loop', 'Loop the timeline', () => { loop = !loop; updateButtons(); }).innerHTML = svg('loop');
    updateButtons();
}

let shown: Record<string, string> = {};
function updateButtons() {
    const el = (id: string): HTMLElement => document.getElementById(id)!;
    const set = (id: string, html: string): void => { if (shown[id] !== html) { el(id).innerHTML = html; shown[id] = html; } };
    set('t-mode', scrubMode === 'god' ? 'god' : 'real');
    el('t-mode').classList.toggle('on', scrubMode === 'real');
    set('t-play', svg(playing ? 'pause' : 'play'));
    el('t-loop').classList.toggle('on', loop);
    const len = el('t-len') as HTMLInputElement;
    if (document.activeElement !== len) len.value = String(end / 50);
}

function refreshFooter() {
    if (!running || !els) return;
    const lo = rangeMin(), hi = rangeMax(), slider = els.slider;
    slider.min = String(lo);
    slider.max = String(Math.max(lo, hi));
    slider.step = String(step());
    if (!scrub.active) slider.value = String(clamp(gridDown(scene.t), lo, hi));
    els.when.textContent = (scene.t / 50).toFixed(2) + ' / ' + (end / 50).toFixed(2) + ' s';
    updateButtons();
    const kept = keyframes.reduce((s, k) => s + k.bytes.length, 0) / 1048576;
    const godKB = sceneKeys.reduce((s, k) => s + k.state.length, 0) / 1024;
    els.numbers.textContent = scrubMode === 'god'
        ? 'god jump: ' + stats.godSim + ' frames simulated + 1 emulator frame in ' + stats.godMs.toFixed(1) + ' ms' +
          ' | scene states kept ' + sceneKeys.length + ' = ' + godKB.toFixed(0) + ' KB'
        : 'real jump: restore ' + stats.restoreMs.toFixed(0) + ' ms + ' + stats.forwardFrames +
          ' frames forward in ' + stats.forwardMs.toFixed(0) + ' ms' +
          ' | snapshots kept ' + keyframes.length + ' = ' + kept.toFixed(0) + ' MB (' + stats.keyMB.toFixed(1) +
          ' MB each, save ' + stats.takeMs.toFixed(0) + ' ms)';
}

function uiLoop() {
    try {
        if (pendingEnd) {
            // playback reached the end of the timeline
            pendingEnd = false;
            pause();
            if (loop) { seek(rangeMin()); play(); } else seek(rangeMax());
        }
        drawOverlay();
        refreshInspector();
        refreshFooter();
    } catch (e) { /* emulator page busy (e.g. reloading) */ }
    requestAnimationFrame(uiLoop);
}

// --- start -------------------------------------------------------------------
function start(win: EmuWindow, frameEl: HTMLIFrameElement, elements: Elements): void {
    W = win; E = win.vAmigaHook; iframe = frameEl; els = elements;
    overlay = elements.overlay; octx = overlay.getContext('2d')!;
    insp = elements.inspector;
    initOverlay();
    buildInspector();
    buildTransport(elements.transport);
    const slider = elements.slider;
    slider.addEventListener('pointerdown', scrubStart);
    slider.addEventListener('input', () => { scrubStart(); scrubTo(Number(slider.value)); });
    slider.addEventListener('change', scrubEnd);
    slider.addEventListener('pointerup', scrubEnd);

    let first = true;
    E.onFrame(() => {
        if (hookMode === 'replay') { hookRan = true; frame(E); return; }
        if (hookMode === 'quiet' || !playing) return;
        if (first) {
            setup(E);
            frame(E);
            E.pokeReg(REG.DMACON, 0x83E0);
            first = false;
            running = true;
            addKey();                       // the start snapshot, always kept
            addSceneKey();                  // the start state, always kept
            return;
        }
        if (scene.t >= end) { pendingEnd = true; return; }
        frame(E);
        afterFrame();
        if (scene.t % 25 === 0) {
            const st = Amigo.status(E), by = scene.nodes.copy.props.by;
            const lines = by === 'cpu' ? st.end - st.start : st.copend - 2;
            stats.cost = by + ' ' + (lines / Amigo.LINES_PER_FRAME * 100).toFixed(1) + '% of the frame';
        }
    });
    requestAnimationFrame(uiLoop);
}

// --- page ----------------------------------------------------------------
interface Elements {
    overlay: HTMLCanvasElement; inspector: HTMLElement; transport: HTMLElement;
    slider: HTMLInputElement; when: HTMLElement; numbers: HTMLElement; status: HTMLElement;
}
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const statusEl = $('status');
const log = (s: string): void => { statusEl.textContent = s; };
const frameEl = $<HTMLIFrameElement>('emu');
Amigo.boot(frameEl, 'host.adf', log)
    .then((w) => {
        start(w, frameEl, {
            overlay: $<HTMLCanvasElement>('overlay'),
            inspector: $('inspector'),
            transport: $('transport'),
            slider: $<HTMLInputElement>('slider'),
            when: $('when'),
            numbers: $('numbers'),
            status: statusEl,
        });
        log('running');
    })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
