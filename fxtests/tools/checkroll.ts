/*
 * Test 12 (maze roll), no emulator: the rolled mask's edge lines against the per-column truth, and the
 * whole split (drawing + copper shear) against the 3D truth on screen.
 *   npx esbuild fxtests/tools/checkroll.ts --bundle --platform=node --format=esm --outfile=/tmp/checkroll.mjs && node /tmp/checkroll.mjs [tune]
 * tune: also search the sloped lines' shifts (roof and floor) for the fewest wrong pixels.
 */
import { setMap, camOf, testPoses, newStats, type Pose } from '../../tests/maze-live/maze';
import {
    rollOf, buildSpansRoll, edgesRoll, modelMaskRoll, truthRoll, truthMaskRoll, diffRoll, screenTruth, onScreen,
    SHIFTS, BH, SHOW, type Shifts, type Roll,
} from '../../tests/maze-roll/roll';

const ROLLS = [-24, -16, -8, 0, 8, 16, 24];
const tune = process.argv.includes('tune');

interface Case { r: Roll; spans: ReturnType<typeof buildSpansRoll>; truth: Uint8Array; scr: Uint8Array; cam: ReturnType<typeof camOf> }
const cases: Case[] = [];
for (const m of [0, 1]) {
    setMap(m);
    const poses: Pose[] = testPoses(24);
    for (const p of poses) for (const deg of ROLLS) {
        const r = rollOf(deg), cam = camOf(p);
        const spans = buildSpansRoll(cam, 32, newStats(), r);
        cases.push({ r, spans, cam, truth: truthMaskRoll(truthRoll(cam, r)), scr: screenTruth(cam, r) });
    }
}

function score(sh: Shifts, floor: boolean): number {
    let n = 0;
    for (const c of cases) n += diffRoll(modelMaskRoll(edgesRoll(c.spans, sh)).mask, c.truth, { r: c.r, floor });
    return n;
}

if (tune) {
    for (const floor of [false, true]) {
        let best = Infinity, bestSh = SHIFTS;
        for (const rsx of [-2, -1, 0, 1]) for (const rsy of [-1, 0, 1]) for (const fsx of [-2, -1, 0, 1]) for (const fsy of [-1, 0, 1]) {
            const k = { rise: { sx: rsx, sy: rsy }, fall: { sx: fsx, sy: fsy } };
            const sh: Shifts = floor ? { roof: SHIFTS.roof, floor: k } : { roof: k, floor: SHIFTS.floor };
            const n = score(sh, floor);
            if (n < best) { best = n; bestSh = sh; }
        }
        console.log((floor ? 'floor' : 'roof ') + ' best shifts ' + JSON.stringify(floor ? bestSh.floor : bestSh.roof) + ': ' +
            (best / cases.length).toFixed(1) + ' px a frame');
    }
}

let roof = 0, floor = 0, worst = 0, clashes = 0, scrPx = 0, scrWorst = 0;
for (const c of cases) {
    const { mask, clashes: cl } = modelMaskRoll(edgesRoll(c.spans));
    const a = diffRoll(mask, c.truth, { r: c.r, floor: false }), b = diffRoll(mask, c.truth, { r: c.r, floor: true });
    roof += a; floor += b; worst = Math.max(worst, a + b); clashes += cl;
    const s = onScreen(mask, c.r);
    let d = 0;
    for (let i = 0; i < s.length; i++) if (s[i] !== c.scr[i]) d++;
    scrPx += d; scrWorst = Math.max(scrWorst, d);
}
const n = cases.length;
console.log(n + ' frames (2 maps x 24 poses x rolls ' + ROLLS.join(' ') + ', rays every 32)');
console.log('model vs per-column truth, px a frame: roof ' + (roof / n).toFixed(1) + ', floor ' + (floor / n).toFixed(1) +
    ', worst frame ' + worst + ' (of ' + 400 * BH + '); pixels toggled twice: ' + clashes);
console.log('on screen vs 3D truth, px a frame: ' + (scrPx / n).toFixed(1) + ' avg, ' + scrWorst + ' worst (of ' + SHOW * BH + ')');
