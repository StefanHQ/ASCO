/*
 * Maze live (test 10), stage 3 check without the emulator: the integer edge lines (fixed.ts planRowsI,
 * edgePlansI) against the float ones (mask90.ts planRows, edgePlans).
 *   npx esbuild fxtests/tools/checkedges.ts --bundle --platform=node --format=esm --outfile=/tmp/checkedges.mjs && node /tmp/checkedges.mjs [lines] [poses]
 * 1. Random lines and row ranges, the kind edgePlans makes (columns -1 .. 320, rows from far above the
 *    screen down to the mask's bottom): every field of the plan must match, and null where null.
 * 2. Random poses on both maps, ray spacings 8 / 16 / 32, scale 1 / 2, band off / on: the blit list words
 *    from the integer edges must equal the ones from the float edges.
 */
import { MAPS, setMap, MAP_W, MAP_H, solid, newStats } from '../../tests/maze-live/maze';
import { planRows, edgePlans, maskBlits, type RowPlan } from '../../tests/maze-live/mask90';
import { cpuBlitList } from '../../amigo/src/amigo';
import { makeTables, mapBytes, quantise, buildSpansI, toSpans, planRowsI, maskListI } from '../../tests/maze-live/fixed';

const NL = Number(process.argv[2]) || 2_000_000;
const NP = Number(process.argv[3]) || 300;
let seed = 12345;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
const ri = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));

const same = (a: RowPlan | null, b: RowPlan | null): boolean => {
    if (!a || !b) return a === b;
    return a.x1 === b.x1 && a.y1 === b.y1 && a.xMajor === b.xMajor && a.left === b.left && a.major === b.major &&
        a.minor === b.minor && a.err0 === b.err0 && a.steps === b.steps;
};
let bad = 0, nulls = 0, clipped = 0;
for (let n = 0; n < NL; n++) {
    const ax = ri(-1, 320), bx = rnd() < 0.3 ? ax : ri(-1, 320);
    const ay = ri(-500, 91), by = ri(-500, 91);
    const lo = ri(0, 90), hi = ri(lo, 91);
    const f = planRows(ax, ay, bx, by, lo, hi), i = planRowsI(ax, ay, bx, by, lo, hi);
    if (!f) nulls++;
    else if (f.y1 !== Math.min(ay, by) || f.steps !== f.major + 1) clipped++;
    if (!same(f, i)) { if (bad < 5) console.log('line', [ax, ay, bx, by, lo, hi], JSON.stringify(f && { ...f, pts: 0 }), JSON.stringify(i)); bad++; }
}
console.log('1. lines: ' + NL + ', clipped ' + clipped + ', empty ' + nulls + ', different: ' + bad);

const T = makeTables();
let lists = 0, badLists = 0;
for (let mi = 0; mi < MAPS.length; mi++) {
    setMap(mi);
    const map = mapBytes();
    for (let k = 0; k < NP; k++) {
        let x = 0, y = 0;
        do { x = ri(0, MAP_W - 1); y = ri(0, MAP_H - 1); } while (solid(x, y));
        const q = quantise({ x: x + 0.3 + 0.4 * rnd(), y: y + 0.3 + 0.4 * rnd(), yaw: rnd() * 2 * Math.PI });
        for (const sp of [8, 16, 32]) {
            const recs = buildSpansI(q, sp, T, map, newStats());
            for (const cfg of [{ scale: 1 as const, band: false }, { scale: 2 as const, band: false }, { scale: 1 as const, band: true }, { scale: 2 as const, band: true }]) {
                const a = maskListI(recs, 0x012000, cfg, 'full');
                const b = cpuBlitList(maskBlits(edgePlans(toSpans(recs), cfg), 0x012000, cfg, 'full'));
                lists++;
                if (a.length !== b.length || a.some((v, j) => v !== b[j])) { if (badLists < 3) console.log('list', mi, q, sp, cfg); badLists++; }
            }
        }
    }
}
console.log('2. blit lists: ' + lists + ', different: ' + badLists);
