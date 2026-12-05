/*
 * Test 1
 *   - dual playfield, 6 lores bitplanes, set once through registers
 *   - copper bar (colour 0), 2 lines, moving +-50 lines around the centre
 *   - left:  Amigo blit - JS draws a gouraud torus straight into playfield 1
 *   - right: Amiga blit - the blitter copies it into playfield 2,
 *            driven either by the CPU (host) or by the copper
 *   - clock: 64 x 64, 4 attached sprite pairs (colours 17-31), redrawn every
 *            second, bouncing off the screen edges, in front of everything
 */
import * as Amigo from '../amigo/src/amigo';
import type { VAmigaHook, Status } from '../amigo/src/amigo';

type Mode = 'cpu' | 'copper';

const { MAP, REG, PLANE_BYTES } = Amigo;
const SIZE = 128;                   // torus area, 128 x 128
const AREA_Y = (256 - SIZE) / 2;    // inside the bitmap
const LEFT_X = 16;                  // playfield 1 area, word aligned
const RIGHT_X = 176;                // playfield 2 area, word aligned
const BAR_CENTRE = 44 + 128;        // first display line + half the screen
const BAR_RANGE = 50;

const PF1_PLANES = [0, 1, 2].map(p => MAP.PF1 + p * PLANE_BYTES);
const PF2_PLANES = [0, 1, 2].map(p => MAP.PF2 + p * PLANE_BYTES);

// Palette: 0 copper bar background, 1-7 left torus, 9-15 right torus
const PALETTE = [
    0x000, 0x013, 0x125, 0x237, 0x359, 0x47B, 0x6AD, 0x9DF,
    0x000, 0x310, 0x520, 0x731, 0x942, 0xB63, 0xD85, 0xFB8,
];

// --- the real blits: copy the left area of PF1 into the right of PF2 --
function torusBlits(): Amigo.Blit[] {
    const blits: Amigo.Blit[] = [];
    const offs_src = AREA_Y * 40 + LEFT_X / 8;
    const offs_dst = AREA_Y * 40 + RIGHT_X / 8;
    for (let p = 0; p < 3; p++) {
        blits.push(Amigo.blitCopy(PF1_PLANES[p] + offs_src, PF2_PLANES[p] + offs_dst,
            SIZE / 16, SIZE, 40 - SIZE / 8, 40 - SIZE / 8));
    }
    return blits;
}
const BLITS = torusBlits();

// --- torus mesh and renderer (JS = the "god blitter") ---------------
type Vec3 = [number, number, number];
const R = 1.0, r = 0.42, NU = 28, NV = 14;
const SCALE = 60 / (R + r);         // orthographic: never leaves 128 x 128
const verts: { p: Vec3; n: Vec3 }[] = [], tris: [number, number, number][] = [];
for (let i = 0; i < NU; i++) {
    const u = i / NU * Math.PI * 2;
    for (let j = 0; j < NV; j++) {
        const v = j / NV * Math.PI * 2;
        const cx = Math.cos(u), sx = Math.sin(u), cv = Math.cos(v), sv = Math.sin(v);
        verts.push({
            p: [(R + r * cv) * cx, (R + r * cv) * sx, r * sv],
            n: [cv * cx, cv * sx, sv],
        });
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
        let y1 = y * ca - z * sa, z1 = y * sa + z * ca;             // X
        let x2 = x * cb + z1 * sb, z2 = -x * sb + z1 * cb;          // Y
        return [x2 * cc - y1 * sc, x2 * sc + y1 * cc, z2];          // Z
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
            const level = Math.min(6, Math.floor(i * 6 + BAYER[(y & 3) * 4 + (x & 3)]));
            chunky[o] = 1 + level;                                  // colours 1..7
        }
    }
}

// --- clock: 64 x 64, 15 colours, as 4 attached sprite pairs ------------
const CLOCK = 64;
const SPR_BYTES = 4 + CLOCK * 4 + 4;            // POS/CTL, 64 lines, end
const SPR_ADDR = [0, 1, 2, 3, 4, 5, 6, 7].map(n => MAP.SPRITES + n * 0x200);
// colours 17-30: white in the centre to dark grey at the edge, 31: hands
const CLOCK_PALETTE: number[] = [0x000];
for (let i = 0; i < 14; i++) {
    const v = 15 - i;                           // $FFF .. $222: 14 distinct greys
    CLOCK_PALETTE.push((v << 8) | (v << 4) | v);
}
CLOCK_PALETTE.push(0x000);
const clock = new Uint8Array(CLOCK * CLOCK);    // 0 transparent, 1-14 face, 15 hands

function drawClock(date: Date): void {
    const c = (CLOCK - 1) / 2, radius = CLOCK / 2;
    for (let y = 0; y < CLOCK; y++) {
        for (let x = 0; x < CLOCK; x++) {
            const d = Math.hypot(x - c, y - c) / radius;
            clock[y * CLOCK + x] = d < 1 ? 1 + Math.min(13, Math.floor(d * 14)) : 0;
        }
    }
    const sec = date.getSeconds(), min = date.getMinutes() + sec / 60;
    hand(min / 60, 20);
    hand(sec / 60, 28);
    function hand(turn: number, length: number): void {
        const a = turn * Math.PI * 2, dx = Math.sin(a), dy = -Math.cos(a);
        for (let t = 0; t <= length; t += 0.5) {
            clock[Math.round(c + dy * t) * CLOCK + Math.round(c + dx * t)] = 15;
        }
    }
}

// Image -> sprite data. Pair k shows columns 16k..16k+15. In an attached
// pair the even sprite holds colour bits 0-1, the odd sprite bits 2-3.
function writeClockImage(E: VAmigaHook): void {
    const ram = E.chip();
    for (let k = 0; k < 4; k++) {
        const even = SPR_ADDR[2 * k] + 4, odd = SPR_ADDR[2 * k + 1] + 4;
        for (let y = 0; y < CLOCK; y++) {
            let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
            for (let x = 0; x < 16; x++) {
                const v = clock[y * CLOCK + 16 * k + x];
                b0 = (b0 << 1) | (v & 1); b1 = (b1 << 1) | ((v >> 1) & 1);
                b2 = (b2 << 1) | ((v >> 2) & 1); b3 = (b3 << 1) | ((v >> 3) & 1);
            }
            const o = y * 4;
            ram[even + o] = b0 >> 8; ram[even + o + 1] = b0; ram[even + o + 2] = b1 >> 8; ram[even + o + 3] = b1;
            ram[odd + o] = b2 >> 8; ram[odd + o + 1] = b2; ram[odd + o + 2] = b3 >> 8; ram[odd + o + 3] = b3;
        }
    }
}

// Position: control words of all 8 sprites. x, y are screen pixels.
function writeClockPosition(E: VAmigaHook, x: number, y: number): void {
    const vstart = 0x2C + y, vstop = vstart + CLOCK;
    for (let n = 0; n < 8; n++) {
        const hstart = 0x80 + x + 16 * (n >> 1);
        const pos = ((vstart & 0xFF) << 8) | ((hstart >> 1) & 0xFF);
        const ctl = ((vstop & 0xFF) << 8) | ((n & 1) ? 0x80 : 0) |
            ((vstart >> 8) << 2) | ((vstop >> 8) << 1) | (hstart & 1);
        E.write16(SPR_ADDR[n], pos);
        E.write16(SPR_ADDR[n] + 2, ctl);
    }
}

// --- copper list -------------------------------------------------------
function buildCopper(bar_line: number, copper_blits: boolean): number[] {
    const cop = new Amigo.Copper();
    for (let p = 0; p < 3; p++) {
        cop.move32(REG.BPL1PTH + (p * 2) * 4, PF1_PLANES[p]);     // BPL1/3/5
        cop.move32(REG.BPL1PTH + (p * 2 + 1) * 4, PF2_PLANES[p]); // BPL2/4/6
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

// --- run ---------------------------------------------------------------
const state = {
    mode: 'cpu' as Mode, bar: BAR_CENTRE, dir: 1, t: 0, back: MAP.COPPER_A as number,
    clock_x: 40, clock_y: 30, clock_dx: 2, clock_dy: 1, clock_sec: -1,
};

function setup(E: VAmigaHook): void {
    const chip = E.chip();
    chip.fill(0, MAP.PF1, MAP.PF1 + 3 * PLANE_BYTES);
    chip.fill(0, MAP.PF2, MAP.PF2 + 3 * PLANE_BYTES);
    E.write32(MAP.BLANK_SPR, 0);
    for (const a of SPR_ADDR) chip.fill(0, a, a + SPR_BYTES);   // ends with 0,0
    E.writeWords(MAP.BLIT_LIST, Amigo.cpuBlitList(BLITS));

    E.pokeReg(REG.DMACON, 0x7FFF);
    E.pokeReg(REG.BPLCON0, 0x6600);     // 6 planes, dual playfield, colour
    E.pokeReg(REG.BPLCON1, 0x0000);
    E.pokeReg(REG.BPLCON2, 0x0024);     // sprites in front of both playfields
    E.pokeReg(REG.DIWSTRT, 0x2C81);
    E.pokeReg(REG.DIWSTOP, 0x2CC1);
    E.pokeReg(REG.DDFSTRT, 0x0038);
    E.pokeReg(REG.DDFSTOP, 0x00D0);
    E.pokeReg(REG.BPL1MOD, 0);
    E.pokeReg(REG.BPL2MOD, 0);
    E.pokeReg(REG.COPCON, 0x0002);      // copper may write blitter registers
    PALETTE.forEach((c, i) => E.pokeReg(REG.COLOR00 + i * 2, c));
    CLOCK_PALETTE.forEach((c, i) => E.pokeReg(REG.COLOR00 + (16 + i) * 2, c));
}

function frame(E: VAmigaHook): void {
    // Amigo blit: render and write the left torus (zero emulated time)
    renderTorus(state.t++);
    Amigo.c2p(E.chip(), chunky, SIZE, SIZE, PF1_PLANES, 40, LEFT_X, AREA_Y);

    // copper bar: 1 line per frame, +-50 around the centre
    state.bar += state.dir;
    if (state.bar >= BAR_CENTRE + BAR_RANGE || state.bar <= BAR_CENTRE - BAR_RANGE) state.dir = -state.dir;

    // clock: new image once per second, position every frame
    const now = new Date();
    if (now.getSeconds() !== state.clock_sec) {
        state.clock_sec = now.getSeconds();
        drawClock(now);
        writeClockImage(E);
    }
    state.clock_x += state.clock_dx;
    state.clock_y += state.clock_dy;
    if (state.clock_x <= 0 || state.clock_x >= 320 - CLOCK) state.clock_dx = -state.clock_dx;
    if (state.clock_y <= 0 || state.clock_y >= 256 - CLOCK) state.clock_dy = -state.clock_dy;
    writeClockPosition(E, state.clock_x, state.clock_y);

    // Amiga blit: CPU (host runs the list) or copper (in the list)
    Amigo.setCpuBlits(E, state.mode === 'cpu');
    const list = buildCopper(state.bar, state.mode === 'copper');
    E.writeWords(state.back, list);
    E.pokeReg(REG.COP1LCH, state.back >>> 16);
    E.pokeReg(REG.COP1LCL, state.back & 0xFFFF);
    E.pokeReg(REG.COPJMP1, 0);
    state.back = state.back === MAP.COPPER_A ? MAP.COPPER_B : MAP.COPPER_A;
}

const Test1 = {
    start(E: VAmigaHook, onStatus: (st: Status, mode: Mode) => void): void {
        let first = true;
        E.onFrame(() => {
            if (first) {
                setup(E);
                frame(E);
                E.pokeReg(REG.DMACON, 0x83E0);  // DMA, bitplanes, copper, blitter, sprites
                first = false;
                return;
            }
            frame(E);
            if (state.t % 25 === 0) onStatus(Amigo.status(E), state.mode);
        });
    },
    setMode(mode: Mode): void { state.mode = mode; },
};

// --- page ----------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const log = (s: string): void => { $('log').textContent = s; };
const cost = $('cost');
const pct = (lines: number): string => (lines / Amigo.LINES_PER_FRAME * 100).toFixed(1) + '% of the frame';

function showStatus(st: Status, mode: Mode): void {
    const lines = mode === 'cpu' ? st.end - st.start : st.copend - 2;
    cost.textContent = mode.toUpperCase() + ' ' + pct(lines) + ' (' + lines + ' lines)';
}
for (const id of ['cpu', 'copper'] as const) {
    $(id).onclick = () => {
        Test1.setMode(id);
        $('cpu').classList.toggle('on', id === 'cpu');
        $('copper').classList.toggle('on', id === 'copper');
        cost.textContent = '-';
    };
}

let emuWin: Amigo.EmuWindow | null = null;
$('dbg').onclick = () => {
    const out = $('dbgout');
    if (out.style.display !== 'none') { out.style.display = 'none'; return; }
    out.textContent = emuWin && emuWin.vAmigaHook.debug ? emuWin.vAmigaHook.debug() : 'emulator not ready';
    out.style.display = 'block';
};

Amigo.boot($<HTMLIFrameElement>('emu'), 'host.adf', log)
    .then((w) => { emuWin = w; Test1.start(w.vAmigaHook, showStatus); log('running'); })
    .catch((e: Error) => { log('ERROR ' + e.message); console.error(e); });
