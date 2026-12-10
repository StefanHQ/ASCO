/*
 * asm.scroll_frame (amigo/asm/scroller.s, run by scrollbench.s) against its TS level
 * (scrollFrame + scrollWords): random states and layouts, the copper words compared word
 * for word, and the routine's cost from the host's hook timing, in % of a PAL frame.
 * Dev server only (not built): npm run dev, then /check-scroller.html (next to the test pages: the emulator is emu/ beside the page). Needs
 * public/scrollbench.bin (amigo/prebuilt/). Result in window.result.
 */
import * as Amigo from '../../amigo/src/amigo';
import { frameLoop } from '../../amigo/src/frames';
import { loadBench } from '../../amigo/src/bench';
import { hookCost, FRAME_CLOCKS } from '../../amigo/src/player';
import { scrollLayout, scrollFrame, scrollWords, lineSources, rowOffsets, TAN_TABLE, SCROLL_BASE, type ScrollState } from '../../amigo/src/scroller';

const SB = 0x071000, PAR = SB + 16, TAN = SB + 0x40, ROWOFF = SB + 0x400, OUT = SB + 0x1000;
const log = (s: string) => { document.getElementById('log')!.textContent += '\n' + s; };
let seed = 12345;
const rnd = (lo: number, hi: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return lo + seed % (hi - lo + 1); };

async function main() {
    const w = await Amigo.boot(document.getElementById('emu') as HTMLIFrameElement, 'host.adf', log);
    const code = new Uint8Array(await (await fetch('scrollbench.bin')).arrayBuffer());
    let ready = false;
    const loop = frameLoop(w, () => { loadBench(w.vAmigaHook, code); ready = true; }, () => { /* nothing */ });
    while (!ready) await new Promise(r => setTimeout(r, 50));
    const E = w.vAmigaHook, step = () => loop.stepQuiet();
    E.writeWords(TAN, TAN_TABLE.flatMap(v => [(v >>> 16) & 0xFFFF, v & 0xFFFF]));
    let cases = 0, bad = 0, worst = 0, sum = 0, first: unknown = null, words = 0;
    const special: ScrollState[] = [
        { x: 0, y: 0, sy: 100, skew: 0, vis: true }, { x: 0, y: 0, sy: 100, skew: 0, vis: false },
        { x: -2000, y: 900, sy: 5, skew: 99, vis: true }, { x: 2000, y: -900, sy: 3000, skew: -99, vis: true },
        { x: 100, y: 40, sy: 10, skew: 85, vis: true }, { x: 100, y: 40, sy: 1000, skew: -85, vis: true },
    ];
    for (let i = 0; i < 400; i++) {
        const w0 = rnd(1, 200), h = rnd(1, 300), planes = rnd(1, 5);
        const s: ScrollState = special[i] ?? { x: rnd(-300, 400), y: rnd(-300, 300), sy: rnd(10, 400), skew: rnd(-60, 60), vis: rnd(0, 9) > 0 };
        // a layout wide enough for this state (as the export makes it over a whole animation)
        let cmin = 0, cmax = 0;
        for (const src of lineSources(s, w0, h)) if (src.row >= 0) { cmin = Math.min(cmin, src.col); cmax = Math.max(cmax, src.col); }
        const lay = scrollLayout(w0, h, planes, cmin, cmax);
        const want = scrollWords(scrollFrame(lay, SCROLL_BASE, s));
        if (want.length > 4096) continue;
        E.writeWords(ROWOFF, rowOffsets(lay).flatMap(v => [v >>> 16, v & 0xFFFF]));
        const par = [s.x, s.y, s.sy, s.skew, s.vis ? 1 : 0, h, planes, lay.padL, lay.rows,
            SCROLL_BASE >>> 16, SCROLL_BASE & 0xFFFF, lay.planeBytes >>> 16, lay.planeBytes & 0xFFFF, TAN >>> 16, TAN & 0xFFFF, ROWOFF >>> 16, ROWOFF & 0xFFFF];
        E.writeWords(PAR, par.map(v => v & 0xFFFF));
        E.write32(SB + 6, OUT);
        E.write16(SB, 1);
        for (let k = 0; E.read16(SB) !== 0; k++) { if (k === 4) throw new Error('the bench did not run'); step(); }
        const n = E.read16(SB + 4), got = Array.from({ length: n }, (_, j) => E.read16(OUT + j * 2));
        const cost = hookCost(E) / FRAME_CLOCKS;
        cases++; worst = Math.max(worst, cost); sum += cost; words = Math.max(words, n);
        const diff = got.findIndex((v, j) => v !== want[j]);
        if (n !== want.length || diff >= 0) {
            bad++;
            if (!first) first = { s, w: w0, h, planes, n, want: want.length, at: diff, got: got.slice(Math.max(0, diff - 2), diff + 6).map(v => v.toString(16)), exp: want.slice(Math.max(0, diff - 2), diff + 6).map(v => v.toString(16)) };
        }
    }
    // named scenes: the cost of typical frames (the ship of the paint test, and a full-screen picture)
    const scenes: Record<string, { w: number; h: number; planes: number; s: ScrollState }> = {
        'ship still': { w: 96, h: 64, planes: 4, s: { x: 100, y: 90, sy: 100, skew: 0, vis: true } },
        'ship scaled': { w: 96, h: 64, planes: 4, s: { x: 100, y: 90, sy: 40, skew: 0, vis: true } },
        'ship skewed': { w: 96, h: 64, planes: 4, s: { x: 100, y: 90, sy: 100, skew: 30, vis: true } },
        'ship both': { w: 96, h: 64, planes: 4, s: { x: 100, y: 90, sy: 150, skew: 30, vis: true } },
        'ship off': { w: 96, h: 64, planes: 4, s: { x: 100, y: 90, sy: 100, skew: 0, vis: false } },
        'screen still': { w: 320, h: 256, planes: 4, s: { x: 0, y: 0, sy: 100, skew: 0, vis: true } },
        'screen skewed': { w: 320, h: 256, planes: 4, s: { x: 0, y: 0, sy: 100, skew: 20, vis: true } },
        'screen both': { w: 320, h: 256, planes: 4, s: { x: 0, y: 0, sy: 70, skew: 20, vis: true } },
    };
    const sceneCost: Record<string, string> = {};
    for (const [name, c] of Object.entries(scenes)) {
        let cmin = 0, cmax = 0;
        for (const src of lineSources(c.s, c.w, c.h)) if (src.row >= 0) { cmin = Math.min(cmin, src.col); cmax = Math.max(cmax, src.col); }
        const lay = scrollLayout(c.w, c.h, c.planes, cmin, cmax), s = c.s;
        const want = scrollWords(scrollFrame(lay, SCROLL_BASE, s));
        E.writeWords(ROWOFF, rowOffsets(lay).flatMap(v => [v >>> 16, v & 0xFFFF]));
        E.writeWords(PAR, [s.x, s.y, s.sy, s.skew, s.vis ? 1 : 0, c.h, c.planes, lay.padL, lay.rows, SCROLL_BASE >>> 16, SCROLL_BASE & 0xFFFF,
            lay.planeBytes >>> 16, lay.planeBytes & 0xFFFF, TAN >>> 16, TAN & 0xFFFF, ROWOFF >>> 16, ROWOFF & 0xFFFF].map(v => v & 0xFFFF));
        E.write32(SB + 6, OUT); E.write16(SB, 1);
        for (let k = 0; E.read16(SB) !== 0; k++) { if (k === 4) throw new Error('the bench did not run'); step(); }
        const n = E.read16(SB + 4), ok = n === want.length && want.every((v, j) => v === E.read16(OUT + j * 2));
        sceneCost[name] = `${(hookCost(E) / FRAME_CLOCKS * 100).toFixed(2)}% cop ${n / 2}${ok ? '' : ' WRONG'}`;
    }
    const result = { sceneCost, cases, bad, first, worstPct: +(worst * 100).toFixed(2), avgPct: +(sum / Math.max(1, cases) * 100).toFixed(2), maxWords: words };
    (window as unknown as { result: unknown }).result = result;
    log(JSON.stringify(result));
}
main().catch(e => { log('error: ' + (e as Error).message); (window as unknown as { result: unknown }).result = { error: String(e) }; });
