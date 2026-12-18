/*
 * Maze live (test 10), stage 0: the integer twin (tests/maze-live/fixed.ts) against the float reference,
 * on the same quantised poses, both maps. No emulator.
 *   npx esbuild fxtests/tools/checkfixed.ts --bundle --platform=node --format=esm --outfile=/tmp/checkfixed.mjs && node /tmp/checkfixed.mjs [poses]
 * Reports, per map and ray spacing: poses whose span list differs from the float one (start columns or
 * planes), wrong level columns and mask pixels against the per-column float truth (for the twin and,
 * as the baseline, for the float sparse path), the largest top-edge difference, and the work counts.
 */
import {
    MAPS, setMap, MAP_W, MAP_H, solid, camOf, buildSpans, shadeRuns, levelColumns, truth, newStats, W, type Span,
} from '../../tests/maze-live/maze';
import { edgePlans, modelMask, truthMask, diffCount } from '../../tests/maze-live/mask90';
import { makeTables, mapBytes, quantise, poseOf, buildSpansI, toSpans } from '../../tests/maze-live/fixed';

const N = Number(process.argv[2]) || 500;
const SH = { period: 8 as const, clean: false, planes: 2 as const };
const MC = { scale: 1 as const, band: false };
const T = makeTables();

function score(spans: Span[], cam: ReturnType<typeof camOf>, t: ReturnType<typeof truth>): { cols: number; mask: number } {
    const lv = levelColumns(shadeRuns(cam, spans, SH));
    let cols = 0;
    for (let x = 0; x < W; x++) if (lv[x] !== t.level[x]) cols++;
    return { cols, mask: diffCount(modelMask(edgePlans(spans, MC), MC).mask, truthMask(t.ceil, MC)) };
}

console.log('map       sp | span lists differ | wrong cols float/twin (avg, worst) | mask px float/twin (avg, worst) | max top edge diff (rows) | rays steps cells float -> twin');
for (let m = 0; m < MAPS.length; m++) {
    setMap(m);
    const map = mapBytes();
    let s = 4242; const rnd = (): number => { s = (s * 1103515245 + 12345) & 0x7FFFFFFF; return s / 0x7FFFFFFF; };
    const poses = [];
    while (poses.length < N) {
        const cx = Math.floor(rnd() * MAP_W), cy = Math.floor(rnd() * MAP_H);
        if (solid(cx, cy)) continue;
        poses.push(quantise({ x: cx + 0.3 + 0.4 * rnd(), y: cy + 0.3 + 0.4 * rnd(), yaw: rnd() * 2 * Math.PI }));
    }
    for (const sp of [8, 16, 32]) {
        let differ = 0, fc = 0, tc = 0, fcw = 0, tcw = 0, fm = 0, tm = 0, fmw = 0, tmw = 0, edge = 0;
        const fs = newStats(), ts = newStats();
        for (const q of poses) {
            const cam = camOf(poseOf(q));
            const t = truth(cam, SH);
            const f = buildSpans(cam, sp, fs);
            const iv = toSpans(buildSpansI(q, sp, T, map, ts));
            const same = f.length === iv.length && f.every((a, i) => a.x0 === iv[i].x0 && a.key === iv[i].key);
            if (!same) differ++;
            else for (let i = 0; i < f.length; i++) edge = Math.max(edge, Math.abs(f[i].ya - iv[i].ya), Math.abs(f[i].yb - iv[i].yb));
            const a = score(f, cam, t), b = score(iv, cam, t);
            fc += a.cols; tc += b.cols; fcw = Math.max(fcw, a.cols); tcw = Math.max(tcw, b.cols);
            fm += a.mask; tm += b.mask; fmw = Math.max(fmw, a.mask); tmw = Math.max(tmw, b.mask);
        }
        const n = poses.length, f2 = (v: number): string => (v / n).toFixed(2);
        console.log(MAPS[m].name.padEnd(9), String(sp).padStart(2), '|', (differ + ' of ' + n).padStart(17), '|',
            (f2(fc) + ' / ' + f2(tc) + '  (' + fcw + ', ' + tcw + ')').padStart(34), '|',
            (f2(fm) + ' / ' + f2(tm) + '  (' + fmw + ', ' + tmw + ')').padStart(31), '|', edge.toFixed(3).padStart(24), '|',
            f2(fs.rays), f2(fs.steps), f2(fs.cells), '->', f2(ts.rays), f2(ts.steps), f2(ts.cells));
    }
}
