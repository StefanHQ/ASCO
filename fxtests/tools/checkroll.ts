/*
 * Test 12 (maze roll), no emulator: the rolled mask's edge lines against the per-column truth, and the
 * whole split (drawing + copper shear) against the 3D truth on screen.
 *   npx esbuild fxtests/tools/checkroll.ts --bundle --platform=node --format=esm --outfile=/tmp/checkroll.mjs && node /tmp/checkroll.mjs [tune]
 * tune: also search the sloped lines' shifts (roof and floor) for the fewest wrong pixels.
 */
import { setMap, camOf, testPoses, newStats, type Pose } from '../../tests/maze-live/maze';
import { makeTables, mapBytes, quantise, poseOf } from '../../tests/maze-live/fixed';
import { makeU4, rollK, rollSteps, buildSpansRollI, edgesRollI, withPts } from '../../tests/maze-roll/fixed-roll';
import {
    rollOf, buildSpansRoll, edgesRoll, modelMaskRoll, truthRoll, truthMaskRoll, diffRoll, screenTruth, onScreen,
    SHIFTS, BH, SHOW, offsOf, type Shifts, type Roll,
} from '../../tests/maze-roll/roll';

const ROLLS = [-24, -16, -8, 0, 8, 16, 24];
const tune = process.argv.includes('tune');

interface Case { m: number; r: Roll; spans: ReturnType<typeof buildSpansRoll>; truth: Uint8Array; scr: Uint8Array; cam: ReturnType<typeof camOf> }
const cases: Case[] = [];
for (const m of [0, 1]) {
    setMap(m);
    const poses: Pose[] = testPoses(24);
    for (const p of poses) for (const deg of ROLLS) {
        const r = rollOf(deg), cam = camOf(p);
        const spans = buildSpansRoll(cam, 32, newStats(), r);
        cases.push({ m, r, spans, cam, truth: truthMaskRoll(truthRoll(cam, r)), scr: screenTruth(cam, r) });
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
    const s = onScreen(mask, offsOf(c.r));
    let d = 0;
    for (let i = 0; i < s.length; i++) if (s[i] !== c.scr[i]) d++;
    scrPx += d; scrWorst = Math.max(scrWorst, d);
}
const n = cases.length;
console.log(n + ' frames (2 maps x 24 poses x rolls ' + ROLLS.join(' ') + ', rays every 32)');
console.log('model vs per-column truth, px a frame: roof ' + (roof / n).toFixed(1) + ', floor ' + (floor / n).toFixed(1) +
    ', worst frame ' + worst + ' (of ' + 400 * BH + '); pixels toggled twice: ' + clashes);
console.log('on screen vs 3D truth, px a frame: ' + (scrPx / n).toFixed(1) + ' avg, ' + scrWorst + ' worst (of ' + SHOW * BH + ')');

// the integer twin (what the asm does): its mask against the truth at the same (quantised) pose and roll
const T = makeTables(), U4 = makeU4();
let ipx = 0, iworst = 0, icl = 0, ni = 0;
for (const m of [0, 1]) {
    setMap(m);
    const map = mapBytes();
    for (const p of testPoses(24)) for (const deg of ROLLS) {
        const q = quantise(p), ra = rollSteps(deg), K = rollK(q, ra, T), r = rollOf(ra / 1024 * 360);
        const spans = buildSpansRollI(q, K, 32, T, U4, map, newStats());
        const { mask, clashes } = modelMaskRoll(withPts(edgesRollI(spans, K)));
        const d = diffRoll(mask, truthMaskRoll(truthRoll(camOf(poseOf(q)), r)));
        ipx += d; iworst = Math.max(iworst, d); icl += clashes; ni++;
    }
}
console.log('integer twin vs per-column truth, px a frame: ' + (ipx / ni).toFixed(1) + ' avg, ' + iworst + ' worst; toggled twice: ' + icl);


// half height: the mask holds 90 rows, each shown on two lines
{
    let px = 0, worst = 0, cl = 0, scr = 0, scrW = 0;
    for (const c of cases) {
        setMap(c.m);                                    // the truth casts rays: on the case's own map
        const { mask, clashes } = modelMaskRoll(edgesRoll(c.spans, SHIFTS, 2), 90);
        const d = diffRoll(mask, truthMaskRoll(truthRoll(c.cam, c.r, 2), 90), undefined, 90);
        px += d; worst = Math.max(worst, d); cl += clashes;
        const s = onScreen(mask, offsOf(c.r), 2);
        let e = 0;
        for (let i = 0; i < s.length; i++) if (s[i] !== c.scr[i]) e++;
        scr += e; scrW = Math.max(scrW, e);
    }
    console.log('half height: model vs truth ' + (px / cases.length).toFixed(1) + ' / ' + worst + ' px a frame (of ' + 400 * 90 + '), toggled twice ' + cl +
        '; on screen vs 3D truth ' + (scr / cases.length).toFixed(1) + ' / ' + scrW + ' (of ' + SHOW * BH + ')');
}
