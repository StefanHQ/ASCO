/*
 * Maze live (test 10), step 3 check without the emulator: does the corner rule find the same boundaries as
 * bisection, and how close are both to the truth (a ray through every column)?
 *   npx esbuild fxtests/tools/checkcorners.ts --bundle --platform=node --format=esm --outfile=/tmp/checkcorners.mjs && node /tmp/checkcorners.mjs [poses]
 * Per map and ray spacing: rays per frame and wrong columns per frame (the span's plane is not the plane the
 * column's own ray hits) for bisection, corners without rays, and the variant named by the second argument:
 * 'verified' (each corner checked by a ray either side) or 'shared' (only corners both faces end at).
 */
import { MAPS, setMap, MAP_W, MAP_H, solid, newStats, type Stats } from '../../tests/maze-live/maze';
import { makeTables, mapBytes, quantise, buildSpansI, castI, type SpanRec } from '../../tests/maze-live/fixed';

const NP = Number(process.argv[2]) || 300;
const MODE = (process.argv[3] || 'verified') as 'verified' | 'shared';
let seed = 4242;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
const ri = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
const T = makeTables();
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
        const acc = { bis: { rays: 0, wrong: 0, worst: 0 }, cor: { rays: 0, wrong: 0, worst: 0 }, ver: { rays: 0, wrong: 0, worst: 0 }, diff: 0, vcorners: 0 };
        for (const q of poses) {
            const truth: number[] = [];
            for (let x = 0; x < 320; x++) truth.push(castI(q, x, T, map, newStats()).key);
            const wrong = (recs: SpanRec[]): number => {
                let n = 0;
                for (const r of recs) for (let x = r.x0; x <= r.x1; x++) if (keyOf(r) !== truth[x]) n++;
                return n;
            };
            const sb: Stats = newStats(), sc: Stats = newStats();
            const b = buildSpansI(q, sp, T, map, sb, false), c = buildSpansI(q, sp, T, map, sc, true);   // bisection, corners
            const sv: Stats = newStats(), cs = { corners: 0 };
            const v = buildSpansI(q, sp, T, map, sv, MODE, cs);
            const wv = wrong(v);
            acc.ver.rays += sv.rays; acc.ver.wrong += wv; acc.ver.worst = Math.max(acc.ver.worst, wv); acc.vcorners += cs.corners;
            const wb = wrong(b), wc = wrong(c);
            acc.bis.rays += sb.rays; acc.bis.wrong += wb; acc.bis.worst = Math.max(acc.bis.worst, wb);
            acc.cor.rays += sc.rays; acc.cor.wrong += wc; acc.cor.worst = Math.max(acc.cor.worst, wc);
            if (JSON.stringify(b.map((r) => [r.x0, r.x1, keyOf(r)])) !== JSON.stringify(c.map((r) => [r.x0, r.x1, keyOf(r)]))) acc.diff++;
        }
        const f = (a: { rays: number; wrong: number; worst: number }): string =>
            'rays ' + (a.rays / NP).toFixed(1) + ', wrong columns ' + (a.wrong / NP).toFixed(2) + ' (worst ' + a.worst + ')';
        console.log(['corridors', 'open'][mi].padEnd(9) + ' sp ' + String(sp).padStart(2) + ' | bisection: ' + f(acc.bis) +
            ' | corners: ' + f(acc.cor) + ' | ' + MODE + ': ' + f(acc.ver) + ', corners ' + (acc.vcorners / NP).toFixed(1));
    }
}
