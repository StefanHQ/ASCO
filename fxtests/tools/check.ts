/*
 * Maze live (test 10): checks the sparse result against the ground truth, no emulator.
 *   npx esbuild fxtests/tools/check.ts --bundle --platform=node --format=esm --outfile=/tmp/maze-check.mjs && node /tmp/maze-check.mjs [tune]
 * Per spacing of the rays: columns whose grey is wrong, mask pixels that differ from the per-column
 * truth, edge pixels drawn twice (they cancel), and the work (rays, grid steps, spans, edges).
 * `tune` tries the line shifts of mask90.SHIFT and prints the best.
 */
import {
    MAP_TEXT, MAP_W, MAP_H, camOf, buildSpans, shadeRuns, levelColumns, truth, testPoses, newStats, W, HALF,
} from '../../tests/maze-live/maze';
import { edgePlans, modelMask, truthMask, diffCount, SHIFT, type Shift } from '../../tests/maze-live/mask90';
const MC = { scale: 1 as const, band: false };

for (const r of MAP_TEXT) if (r.length !== MAP_W) throw new Error('map row of length ' + r.length);
if (MAP_TEXT.length !== MAP_H) throw new Error('map');

const poses = testPoses(Number(process.argv[3]) || 200);
const SH = { period: 8 as const, clean: false, planes: 2 as const };

function run(spacing: number, shift: { rise: Shift; fall: Shift }): {
    badCols: number; badMask: number; clashes: number; rays: number; steps: number; cells: number; spans: number; runs: number; edges: number; worstMask: number;
} {
    let badCols = 0, badMask = 0, clashes = 0, rays = 0, steps = 0, cells = 0, spans = 0, runs = 0, edges = 0, worstMask = 0;
    for (const p of poses) {
        const cam = camOf(p);
        const st = newStats();
        const sp = buildSpans(cam, spacing, st);
        const t = truth(cam, SH);
        const lv = levelColumns(shadeRuns(cam, sp, SH));
        let bc = 0;
        for (let x = 0; x < W; x++) if (lv[x] !== t.level[x]) bc++;
        const plans = edgePlans(sp, MC, shift);
        const { mask, clashes: cl } = modelMask(plans, MC);
        const d = diffCount(mask, truthMask(t.ceil, MC));
        badCols += bc; badMask += d; clashes += cl; rays += st.rays; steps += st.steps; cells += st.cells; spans += sp.length; runs += shadeRuns(cam, sp, SH).length; edges += plans.plans.length;
        worstMask = Math.max(worstMask, d);
    }
    const n = poses.length;
    return { badCols: badCols / n, badMask: badMask / n, clashes: clashes / n, rays: rays / n, steps: steps / n, cells: cells / n, spans: spans / n, runs: runs / n, edges: edges / n, worstMask };
}

if (process.argv[2] === 'tune') {
    const opts = [-1, 0, 1];
    const best: { rise: Shift; fall: Shift } = { rise: { ...SHIFT.rise }, fall: { ...SHIFT.fall } };
    for (const cls of ['rise', 'fall'] as const) {
        let bestD = Infinity, bestS = best[cls];
        for (const sx of opts) for (const sy of opts) {
            const cand = { ...best, [cls]: { sx, sy } };
            const r = run(16, cand);
            console.log(cls, 'sx', sx, 'sy', sy, 'mask px wrong / pose', r.badMask.toFixed(2), 'clashes', r.clashes.toFixed(2));
            if (r.badMask < bestD) { bestD = r.badMask; bestS = { sx, sy }; }
        }
        best[cls] = bestS;
        console.log('best', cls, bestS, bestD.toFixed(2));
    }
} else {
    console.log('poses', poses.length, ' picture = ' + W + ' x ' + 2 * HALF + ' px, the mask is the top ' + HALF + ' rows');
    console.log('spacing | cols wrong | mask px wrong (avg / worst) | clashes | rays | grid steps | cell checks | spans | edges');
    for (const sp of [8, 16, 32]) {
        const r = run(sp, SHIFT);
        console.log(String(sp).padStart(7), '|', r.badCols.toFixed(2).padStart(10), '|',
            (r.badMask.toFixed(2) + ' / ' + r.worstMask).padStart(27), '|', r.clashes.toFixed(2).padStart(7), '|',
            r.rays.toFixed(1).padStart(4), '|', r.steps.toFixed(0).padStart(10), '|', r.cells.toFixed(0).padStart(11), '|', r.spans.toFixed(1).padStart(5), '|', r.runs.toFixed(1).padStart(4), '|', r.edges.toFixed(1).padStart(5));
    }
}
