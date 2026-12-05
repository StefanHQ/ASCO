/*
 * Test 2 - a tiny editor on top of test 1's scene (step A, JS only)
 *   - click in the picture to select, drag to move (clock, copper bar)
 *   - crude inspector, synced both ways with a tiny scene graph
 *   - scrub slider: a keyframe snapshot every second, the last 5 seconds,
 *     4-frame steps (12.5 fps). A jump restores the keyframe before the
 *     target and runs the emulator forward to it.
 *
 * Every edit is logged with the frame it applies to, so a replay from a
 * keyframe repeats it. The clock shows scene time (start + frames), so it
 * also runs backwards when scrubbing.
 *
 * The scene drawing (torus, clock, copper list) is copied from test1.js,
 * so test 1 stays untouched.
 */
var Test2 = (function () {
    const { MAP, REG, PLANE_BYTES } = Amigo;
    const SIZE = 128;                   // torus area, 128 x 128
    const AREA_Y = (256 - SIZE) / 2;    // inside the bitmap
    const LEFT_X = 16;                  // playfield 1 area, word aligned
    const RIGHT_X = 176;                // playfield 2 area, word aligned
    const FIRST_LINE = 0x2C;            // first display line (DIWSTRT)
    const BAR_CENTRE = FIRST_LINE + 128;
    const KEY_EVERY = 50;               // keyframe once per second
    const KEYS_KEPT = 6;                // 5 seconds back + the current one
    const STEP = 4;                     // scrub in 4-frame steps (12.5 fps)

    const PF1_PLANES = [0, 1, 2].map(p => MAP.PF1 + p * PLANE_BYTES);
    const PF2_PLANES = [0, 1, 2].map(p => MAP.PF2 + p * PLANE_BYTES);
    const PALETTE = [
        0x000, 0x013, 0x125, 0x237, 0x359, 0x47B, 0x6AD, 0x9DF,
        0x000, 0x310, 0x520, 0x731, 0x942, 0xB63, 0xD85, 0xFB8,
    ];

    // --- the real blits: copy the left area of PF1 into the right of PF2 --
    const BLITS = (() => {
        const blits = [];
        const offs_src = AREA_Y * 40 + LEFT_X / 8, offs_dst = AREA_Y * 40 + RIGHT_X / 8;
        for (let p = 0; p < 3; p++) {
            blits.push(Amigo.blitCopy(PF1_PLANES[p] + offs_src, PF2_PLANES[p] + offs_dst,
                SIZE / 16, SIZE, 40 - SIZE / 8, 40 - SIZE / 8));
        }
        return blits;
    })();

    // --- torus mesh and renderer (JS = the "god blitter") ---------------
    const R = 1.0, r = 0.42, NU = 28, NV = 14;
    const SCALE = 60 / (R + r);
    const verts = [], tris = [];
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
    const LIGHT = (() => { const l = [-0.4, -0.6, -0.7], m = Math.hypot(...l); return l.map(x => x / m); })();
    const chunky = new Uint8Array(SIZE * SIZE);
    const zbuf = new Float32Array(SIZE * SIZE);
    const sx = new Float32Array(verts.length), sy = new Float32Array(verts.length);
    const sz = new Float32Array(verts.length), si = new Float32Array(verts.length);

    function renderTorus(t) {
        const ax = t * 0.021, ay = t * 0.033, az = t * 0.011;
        const ca = Math.cos(ax), sa = Math.sin(ax), cb = Math.cos(ay), sb = Math.sin(ay);
        const cc = Math.cos(az), sc = Math.sin(az);
        const rot = (q) => {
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

    function rasterise(a, b, c) {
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
    const CLOCK_PALETTE = [0x000];
    for (let i = 0; i < 14; i++) { const v = 15 - i; CLOCK_PALETTE.push((v << 8) | (v << 4) | v); }
    CLOCK_PALETTE.push(0x000);
    const clockImg = new Uint8Array(CLOCK * CLOCK);

    function drawClock(date) {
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
        function hand(turn, length) {
            const a = turn * Math.PI * 2, dx = Math.sin(a), dy = -Math.cos(a);
            for (let t = 0; t <= length; t += 0.5) {
                clockImg[Math.round(c + dy * t) * CLOCK + Math.round(c + dx * t)] = 15;
            }
        }
    }

    function writeClockImage(E) {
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

    function writeClockPosition(E, x, y) {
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

    function buildCopper(bar_line, copper_blits) {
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
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const TYPES = {
        Clock: {
            fields: [['x', 1], ['y', 1], ['dx', 1], ['dy', 1]],
            box: (n) => [n.props.x, n.props.y, CLOCK, CLOCK],
            drag: (n, x, y) => ({ x: clamp(Math.round(x), 0, 320 - CLOCK), y: clamp(Math.round(y), 0, 256 - CLOCK) }),
        },
        CopperBar: {
            fields: [['line', 1], ['speed', 1], ['range', 1]],
            box: (n) => [0, n.props.line - FIRST_LINE, 320, 3],
            drag: (n, x, y) => ({ line: clamp(Math.round(y) + FIRST_LINE, FIRST_LINE, 0xFD) }),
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
    const ORDER = ['clock', 'torus', 'copy', 'bar'];   // front to back

    function newScene() {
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
    let editLog = [];   // { t, id, set, hold } - applied when frame t is computed

    // The one way to change the scene (inspector, dragging). It applies at
    // the next computed frame and is replayed after a scrub.
    function edit(id, set, hold) {
        if (!running || scrub.active) return;
        editLog.push({ t: scene.t, id, set, hold });
    }

    function applyEdits() {
        for (const e of editLog) {
            if (e.t !== scene.t) continue;
            const n = scene.nodes[e.id];
            Object.assign(n.props, e.set);
            if (e.hold !== undefined) n.held = e.hold;
        }
    }

    // --- one frame of the scene ----------------------------------------------
    function setup(E) {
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

    function frame(E) {
        applyEdits();
        const n = scene.nodes;

        // torus: JS renders, c2p into playfield 1
        n.torus.phase += Number(n.torus.props.spin) || 0;
        renderTorus(n.torus.phase);
        Amigo.c2p(E.chip(), chunky, SIZE, SIZE, PF1_PLANES, 40, LEFT_X, AREA_Y);

        // copper bar
        const b = n.bar, bp = b.props;
        if (!b.held) {
            bp.line += b.dir * bp.speed;
            if (bp.line >= BAR_CENTRE + bp.range) b.dir = -1;
            else if (bp.line <= BAR_CENTRE - bp.range) b.dir = 1;
        }
        bp.line = clamp(Math.round(bp.line), FIRST_LINE, 0xFD);   // copper WAIT here covers lines < 256

        // clock: scene time, so it runs backwards when scrubbing
        const ms = scene.clockStart + scene.t * 20, sec = Math.floor(ms / 1000);
        if (sec !== scene.clockSec) {
            scene.clockSec = sec;
            drawClock(new Date(ms));
            writeClockImage(E);
        }
        const c = n.clock.props;
        if (!n.clock.held) {
            c.x += c.dx; c.y += c.dy;
            if (c.x <= 0) c.dx = Math.abs(c.dx); else if (c.x >= 320 - CLOCK) c.dx = -Math.abs(c.dx);
            if (c.y <= 0) c.dy = Math.abs(c.dy); else if (c.y >= 256 - CLOCK) c.dy = -Math.abs(c.dy);
            c.x = clamp(c.x, 0, 320 - CLOCK); c.y = clamp(c.y, 0, 256 - CLOCK);
        }
        writeClockPosition(E, c.x, c.y);

        // the real blit copy, by the CPU (host) or by the copper
        const by = n.copy.props.by;
        Amigo.setCpuBlits(E, by === 'cpu');
        E.writeWords(scene.back, buildCopper(bp.line, by === 'copper'));
        E.pokeReg(REG.COP1LCH, scene.back >>> 16);
        E.pokeReg(REG.COP1LCL, scene.back & 0xFFFF);
        E.pokeReg(REG.COPJMP1, 0);
        scene.back = scene.back === MAP.COPPER_A ? MAP.COPPER_B : MAP.COPPER_A;

        scene.t++;
    }

    // --- keyframes and scrubbing ---------------------------------------------
    let W = null, E = null, iframe = null;
    let running = false, replaying = false, hookRan = false;
    let keyframes = [];         // { t, bytes, state }
    const stats = { keyMB: 0, takeMs: 0, restoreMs: 0, forwardMs: 0, forwardFrames: 0, cost: '-' };
    const scrub = { active: false, busy: false, want: null, release: false, end: 0 };

    function takeKeyframe() {
        const t0 = performance.now();
        const info = JSON.parse(W.wasm_take_user_snapshot());
        const bytes = W.Module.HEAPU8.slice(info.address, info.address + info.size);
        W.wasm_delete_user_snapshot();
        keyframes.push({ t: scene.t, bytes, state: JSON.stringify(scene) });
        if (keyframes.length > KEYS_KEPT) keyframes.shift();
        editLog = editLog.filter(e => e.t >= keyframes[0].t);
        stats.takeMs = performance.now() - t0;
        stats.keyMB = bytes.length / 1048576;
    }

    function minT() { return keyframes.length ? Math.ceil((keyframes[0].t + 1) / STEP) * STEP : scene.t; }

    function seek(target) {
        target = clamp(target, minT(), scrub.end);
        if (target === scene.t) return;
        // the last keyframe before the target (never the target itself: a
        // restore alone does not redraw the picture)
        let kf = null;
        for (const k of keyframes) if (k.t < target) kf = k;
        if (!kf) return;
        if (target < scene.t || kf.t > scene.t) {
            const t0 = performance.now();
            W.wasm_loadfile('amigo-key.vamiga', kf.bytes);
            scene = JSON.parse(kf.state);
            stats.restoreMs = performance.now() - t0;
        } else {
            stats.restoreMs = 0;
        }
        const t1 = performance.now(), from = scene.t;
        replaying = true;
        try {
            while (scene.t < target) {
                hookRan = false;
                W.Module._wasm_execute_one_frame();
                if (!hookRan) frame(E);     // the hook skips a frame number it already reported
            }
        } finally {
            replaying = false;
        }
        stats.forwardMs = performance.now() - t1;
        stats.forwardFrames = target - from;
        if (typeof W.render_frame === 'function') W.render_frame(performance.now());
    }

    function scrubStart() {
        if (!running || scrub.active) return;
        scrub.active = true;
        scrub.end = scene.t;
        dragging = null;
        W.wasm_halt();
    }
    function scrubTo(v) {
        if (!scrub.active) return;
        scrub.want = Math.round(v / STEP) * STEP;
        if (!scrub.busy) pump();
    }
    async function pump() {
        scrub.busy = true;
        while (scrub.want !== null) {
            const t = scrub.want;
            scrub.want = null;
            try { seek(t); } catch (e) { console.error(e); }
            await new Promise(r => requestAnimationFrame(r));
        }
        scrub.busy = false;
        if (scrub.release) scrubFinish();
    }
    function scrubEnd() {
        if (!scrub.active) return;
        scrub.release = true;
        if (!scrub.busy) scrubFinish();
    }
    // Letting go plays on from here: the old "future" is dropped.
    function scrubFinish() {
        scrub.release = false;
        scrub.active = false;
        keyframes = keyframes.filter(k => k.t <= scene.t);
        editLog = editLog.filter(e => e.t < scene.t);
        W.wasm_run();
    }

    // --- viewport: Amiga screen pixels <-> page pixels -------------------------
    // The emulator canvas shows texels xOff .. xOff + clipped_width of a line
    // and lines yOff .. yOff + clipped_height (the emulator page's own values).
    // A texture line starts at the horizontal blank (HBLANK_MIN = $12 colour
    // clocks, 8 texels each), and a lores pixel is 4 texels wide, so lores
    // position p (display window left edge = $81) is texel 4p - 8 * $12.
    const TEXELS_PER_PX = 4, DIW_LEFT = 0x81, HBLANK_TEXELS = 8 * 0x12;
    let overlay = null, octx = null;

    function view() {
        const cv = W.document.getElementById('canvas');
        if (!cv) return null;
        const [xOff, yOff, cw, ch] = W.eval('[xOff, yOff, clipped_width, clipped_height]');
        const r = cv.getBoundingClientRect(), f = iframe.getBoundingClientRect(), o = overlay.getBoundingClientRect();
        const left = f.left - o.left + r.left, top = f.top - o.top + r.top;
        const sxk = r.width / cw, syk = r.height / ch;
        return {
            toX: (X) => left + (TEXELS_PER_PX * (DIW_LEFT + X) - HBLANK_TEXELS - xOff) * sxk,
            toY: (Y) => top + (FIRST_LINE + Y - yOff) * syk,
            fromX: (px) => ((px - left) / sxk + xOff + HBLANK_TEXELS) / TEXELS_PER_PX - DIW_LEFT,
            fromY: (py) => (py - top) / syk + yOff - FIRST_LINE,
        };
    }

    let selected = null, hover = null, dragging = null;

    function hit(X, Y) {
        for (const id of ORDER) {
            const n = scene.nodes[id], T = TYPES[n.type], m = T.margin || 0;
            const [bx, by, bw, bh] = T.box(n);
            if (X >= bx - m && X < bx + bw + m && Y >= by - m && Y < by + bh + m) return id;
        }
        return null;
    }

    function pointerXY(ev) {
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
                edit(dragging.id, TYPES[n.type].drag(n, p[0] - dragging.ox, p[1] - dragging.oy), true);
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
        const box = (id, colour, label) => {
            const n = scene.nodes[id], [bx, by, bw, bh] = TYPES[n.type].box(n);
            const x0 = v.toX(bx), y0 = v.toY(by), x1 = v.toX(bx + bw), y1 = v.toY(by + bh);
            octx.strokeStyle = colour;
            octx.lineWidth = 1;
            octx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(x1 - x0), Math.round(y1 - y0));
            if (label) {
                octx.font = '11px monospace';
                const tw = octx.measureText(n.name).width;
                octx.fillStyle = colour;
                octx.fillRect(Math.round(x0), Math.round(y0) - 14, tw + 6, 14);
                octx.fillStyle = '#000';
                octx.fillText(n.name, Math.round(x0) + 3, Math.round(y0) - 3);
            }
        };
        if (hover && hover !== selected) box(hover, 'rgba(255,255,255,0.45)', false);
        if (selected) box(selected, '#ffd400', true);
    }

    // --- inspector -------------------------------------------------------------
    let insp = null, inputs = [];

    function select(id) {
        selected = id;
        buildInspector();
    }

    function fmt(v) { return typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v); }

    function buildInspector() {
        insp.textContent = '';
        inputs = [];
        const h = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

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
        const n = scene.nodes[selected], T = TYPES[n.type];
        insp.appendChild(h('div', n.name, 'head'));
        insp.appendChild(h('div', 'type ' + n.type, 'hint'));
        for (const [key, kind] of T.fields) {
            const row = h('label', null, 'field');
            row.appendChild(h('span', key, 'prop'));
            let input;
            if (Array.isArray(kind)) {
                input = document.createElement('select');
                for (const opt of kind) { const o = h('option', opt); o.value = opt; input.appendChild(o); }
                input.onchange = () => edit(selected, { [key]: input.value });
            } else {
                input = document.createElement('input');
                input.type = 'number';
                input.step = String(kind);
                input.oninput = () => { const v = parseFloat(input.value); if (Number.isFinite(v)) edit(selected, { [key]: v }); };
            }
            input.value = fmt(n.props[key]);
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
            if (document.activeElement !== input) input.value = fmt(n.props[key]);
        }
        const info = document.getElementById('copycost');
        if (info) info.textContent = 'cost: ' + stats.cost;
    }

    // --- footer: slider + numbers -----------------------------------------------
    let slider = null, when = null, numbers = null;

    function refreshFooter() {
        if (!running) return;
        if (!scrub.active) {
            slider.min = minT();
            slider.max = scene.t;
            slider.value = scene.t;
            when.textContent = 'live';
        } else {
            slider.max = scrub.end;
            when.textContent = ((scene.t - scrub.end) / 50).toFixed(2) + ' s';
        }
        const kept = keyframes.reduce((s, k) => s + k.bytes.length, 0) / 1048576;
        const fr = (ms) => (ms / 20).toFixed(1) + ' frames';
        numbers.textContent =
            'keyframe ' + stats.keyMB.toFixed(1) + ' MB, save ' + stats.takeMs.toFixed(0) + ' ms (' + fr(stats.takeMs) + ') once a second' +
            ' | kept ' + keyframes.length + ' = ' + kept.toFixed(0) + ' MB' +
            ' | last jump: restore ' + stats.restoreMs.toFixed(0) + ' ms + ' + stats.forwardFrames +
            ' frames forward in ' + stats.forwardMs.toFixed(0) + ' ms';
    }

    function uiLoop() {
        try {
            drawOverlay();
            refreshInspector();
            refreshFooter();
        } catch (e) { /* emulator page busy (e.g. reloading) */ }
        requestAnimationFrame(uiLoop);
    }

    // --- start -------------------------------------------------------------------
    function start(win, frameEl, els) {
        W = win; E = win.vAmigaEd; iframe = frameEl;
        overlay = els.overlay; octx = overlay.getContext('2d');
        insp = els.inspector; slider = els.slider; when = els.when; numbers = els.numbers;
        initOverlay();
        buildInspector();
        slider.addEventListener('pointerdown', scrubStart);
        slider.addEventListener('input', () => { scrubStart(); scrubTo(Number(slider.value)); });
        slider.addEventListener('change', scrubEnd);
        slider.addEventListener('pointerup', scrubEnd);

        let first = true;
        E.onFrame(() => {
            if (replaying) { hookRan = true; frame(E); return; }
            if (scrub.active) return;
            if (first) {
                setup(E);
                frame(E);
                E.pokeReg(REG.DMACON, 0x83E0);
                first = false;
                running = true;
                return;
            }
            frame(E);
            if (scene.t % KEY_EVERY === 0) takeKeyframe();
            if (scene.t % 25 === 0) {
                const st = Amigo.status(E), by = scene.nodes.copy.props.by;
                const lines = by === 'cpu' ? st.end - st.start : st.copend - 2;
                stats.cost = by + ' ' + (lines / Amigo.LINES_PER_FRAME * 100).toFixed(1) + '% of the frame';
            }
        });
        requestAnimationFrame(uiLoop);
    }

    return { start };
})();
