/*
 * Maze live (test 10): a walk along each map, its span lists written as byte streams in three layouts, for
 * tools/pathpack.py to pack (RLE, LZ4, deflate).
 *   npx esbuild fxtests/tools/pathpack.ts --bundle --platform=node --format=esm --outfile=/tmp/pathpack.mjs && node /tmp/pathpack.mjs [dir] [frames] [spacing]
 *   python3 -I fxtests/tools/pathpack.py [dir] [frames]     (needs: pip install lz4)
 * The walk: forward at the page's speed (0.04 cells a frame), turning at the page's rate (0.035 rad a frame)
 * where a wall is ahead, and now and then for a look around. Layouts, per frame (count first), per span:
 *   raw        the asm's record: x0, x1, side/step, plane, iz0, iz1 (12 bytes)
 *   compactiz  x0 (9 bits) + wall (side, step, plane: 7 bits), iz0, iz1 (6 bytes)
 *   compact    x0 + wall only (2 bytes): x1 is the next span's x0, 1/z is recomputed from the wall
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { setMap, solid, walk, newStats, type Pose } from '../../tests/maze-live/maze';
import { makeTables, mapBytes, quantise, buildSpansI } from '../../tests/maze-live/fixed';

const DIR = process.argv[2] || '/tmp/pk', FRAMES = Number(process.argv[3]) || 1500, SPACING = Number(process.argv[4]) || 32;
mkdirSync(DIR, { recursive: true });
const T = makeTables();
const starts: Pose[] = [{ x: 1.5, y: 1.5, yaw: 0 }, { x: 7.5, y: 7.5, yaw: 0.4 }];
for (let mi = 0; mi < starts.length; mi++) {
    setMap(mi);
    const map = mapBytes();
    let p = starts[mi], turning = 0, seed = 5 + mi;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
    const raw: number[] = [], compact: number[] = [], compactIz: number[] = [];
    for (let f = 0; f < FRAMES; f++) {
        const ahead = (d: number, a: number): boolean => !solid(Math.floor(p.x + Math.cos(p.yaw + a) * d), Math.floor(p.y + Math.sin(p.yaw + a) * d));
        if (turning === 0 && !ahead(0.7, 0)) turning = ahead(1.0, Math.PI / 2) ? 1 : -1;
        if (turning !== 0 && ahead(1.2, 0)) turning = 0;
        if (turning === 0 && rnd() < 0.01) turning = rnd() < 0.5 ? 1 : -1;
        p = walk(p, turning === 0 ? 0.04 : 0.01, 0, turning * 0.035);
        const recs = buildSpansI(quantise(p), SPACING, T, map, newStats());
        raw.push(recs.length >> 8, recs.length & 255);
        for (const r of recs) for (const v of [r.x0, r.x1, (r.side << 8) | (r.step > 0 ? 1 : 0), r.plane, r.iz0, r.iz1]) raw.push(v >> 8, v & 255);
        compact.push(recs.length);
        compactIz.push(recs.length);
        for (const r of recs) {
            const w = (r.x0 << 7) | (r.side << 6) | ((r.step > 0 ? 1 : 0) << 5) | (r.plane & 31);
            compact.push(w >> 8, w & 255);
            compactIz.push(w >> 8, w & 255, r.iz0 >> 8, r.iz0 & 255, r.iz1 >> 8, r.iz1 & 255);
        }
    }
    writeFileSync(DIR + '/raw' + mi, Buffer.from(raw));
    writeFileSync(DIR + '/compact' + mi, Buffer.from(compact));
    writeFileSync(DIR + '/compactiz' + mi, Buffer.from(compactIz));
}
