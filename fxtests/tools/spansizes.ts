/*
 * Maze live (test 10): how big one frame's data is, for storing it along a preset path.
 *   npx esbuild fxtests/tools/spansizes.ts --bundle --platform=node --format=esm --outfile=/tmp/spansizes.mjs && node /tmp/spansizes.mjs [views] [spacing]
 * Random views on both maps (integer twin, fixed.ts): span list, shade runs and mask blit list in bytes,
 * avg / worst, in the asm's memory layout.
 */
import { MAPS, setMap, MAP_W, MAP_H, solid, newStats } from '../../tests/maze-live/maze';
import { makeTables, mapBytes, quantise, buildSpansI, shadeRunsI, makeThresholds, maskListI } from '../../tests/maze-live/fixed';

const N = Number(process.argv[2]) || 600, SPACING = Number(process.argv[3]) || 32;
let seed = 99;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
const ri = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
const T = makeTables();
const th = makeThresholds({ planes: 2, period: 8, clean: false } as never);
for (let mi = 0; mi < MAPS.length; mi++) {
    setMap(mi);
    const map = mapBytes();
    const v = { spans: [] as number[], runs: [] as number[], list: [] as number[] };
    for (let k = 0; k < N; k++) {
        let x = 0, y = 0;
        do { x = ri(0, MAP_W - 1); y = ri(0, MAP_H - 1); } while (solid(x, y));
        const q = quantise({ x: x + 0.3 + 0.4 * rnd(), y: y + 0.3 + 0.4 * rnd(), yaw: rnd() * 2 * Math.PI });
        const s = buildSpansI(q, SPACING, T, map, newStats());
        v.spans.push(s.length);
        v.runs.push(shadeRunsI(q, s, T, th).length);
        v.list.push(maskListI(s, 0x12000, { scale: 1, band: false }, 'full').length);
    }
    const f = (a: number[], b: number): string => (a.reduce((p, c) => p + c, 0) / a.length * b).toFixed(0) + ' / ' + Math.max(...a) * b;
    console.log(['corridors', 'open'][mi].padEnd(9), '| span list bytes', f(v.spans, 12), '| runs bytes', f(v.runs, 6),
        '| blit list bytes', f(v.list, 2), '| spans max', Math.max(...v.spans));
}
