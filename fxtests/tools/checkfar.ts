/*
 * Maze live (test 10), step 4 check without the emulator: rays that stop at the draw distance.
 *   npx esbuild fxtests/tools/checkfar.ts --bundle --platform=node --format=esm --outfile=/tmp/checkfar.mjs && node /tmp/checkfar.mjs [poses]
 * Per map and ray spacing, without / with the stop: rays, grid steps, spans, mask edge lines, shade runs per
 * frame; and two checks: wrong columns against the truth with the stop (a ray through every column), and
 * visible changes - columns whose wall is nearer than the draw distance but whose plane changed.
 */
import { MAPS, setMap, MAP_W, MAP_H, solid, newStats, type Stats } from '../../tests/maze-live/maze';
import { patternTable, type Shade } from '../../tests/maze-live/dither';
import {
    makeTables, mapBytes, quantise, buildSpansI, castI, edgePlansI, shadeRunsI, makeThresholds, invzI, IZ_FAR, FAR_KEY, type SpanRec,
} from '../../tests/maze-live/fixed';

const NP = Number(process.argv[2]) || 300;
let seed = 777;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
const ri = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
const T = makeTables();
const sh: Shade = { planes: 2, period: 8, clean: false } as unknown as Shade;
void patternTable;
const th = makeThresholds(sh);
const keyOf = (r: SpanRec): number => ((r.side * 64 + r.plane) * 2) + (r.step > 0 ? 1 : 0);
for (let mi = 0; mi < MAPS.length; mi++) {
    setMap(mi);
    const map = mapBytes();
    const poses = [];
    for (let k = 0; k < NP; k++) {
        let x = 0, y = 0;
        do { x = ri(0, MAP_W - 1); y = ri(0, MAP_H - 1); } while (solid(x, y));
        poses.push(quantise({ x: x + 0.3 + 0.4 * rnd(), y: y + 0.3 + 0.4 * rnd(), yaw: rnd() * 2 * Math.PI }));
    }
    for (const sp of [8, 16, 32]) {
        const a = [0, 0].map(() => ({ rays: 0, steps: 0, spans: 0, edges: 0, runs: 0 }));
        let wrong = 0, visible = 0;
        for (const q of poses) {
            [false, true].forEach((far, i) => {
                const st: Stats = newStats();
                const recs = buildSpansI(q, sp, T, map, st, false, undefined, far);
                a[i].rays += st.rays; a[i].steps += st.steps; a[i].spans += recs.length;
                a[i].edges += edgePlansI(recs, { scale: 1, band: false }).plans.length;
                a[i].runs += shadeRunsI(q, recs, T, th).length;
                if (far) {
                    for (const r of recs) for (let x = r.x0; x <= r.x1; x++) {
                        const t = castI(q, x, T, map, newStats(), true), n = castI(q, x, T, map, newStats(), false);
                        if (t.key !== keyOf(r)) wrong++;
                        if (keyOf(r) !== n.key && invzI(q, x, n.side, n.plane, T) > IZ_FAR) visible++;
                        if (keyOf(r) === FAR_KEY && n.key !== FAR_KEY && invzI(q, x, n.side, n.plane, T) > IZ_FAR) visible += 0;
                    }
                }
            });
        }
        const f = (o: typeof a[0]): string => ['rays', 'steps', 'spans', 'edges', 'runs'].map((k) => k + ' ' + ((o as Record<string, number>)[k] / NP).toFixed(1)).join(', ');
        console.log(['corridors', 'open'][mi].padEnd(9) + ' sp ' + String(sp).padStart(2) + ' | no stop: ' + f(a[0]) + ' | stop: ' + f(a[1]) +
            ' | wrong ' + wrong + ', visible changes ' + visible);
    }
}
