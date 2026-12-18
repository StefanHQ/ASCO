/*
 * Maze live (test 10), path playback check without the emulator: bakes the built-in walk on both maps and
 * round-trips every packer (pack, then the decoder that mirrors the 68000's). Prints sizes: the full span
 * records (what the asm writes per frame) against the baked stream, unpacked and packed, per second of path.
 *   npx esbuild fxtests/tools/checkpath.ts --bundle --platform=node --format=esm --outfile=/tmp/checkpath.mjs && node /tmp/checkpath.mjs [frames] [spacing]
 */
import { makeTables } from '../../tests/maze-live/fixed';
import { bakeWalk, pack, unpack, PACKERS } from '../../tests/maze-live/path';

const FRAMES = Number(process.argv[2]) || 1500, SPACING = Number(process.argv[3]) || 32;
const T = makeTables();
const secs = FRAMES / 50;
let bad = 0;
for (let mi = 0; mi < 2; mi++) {
    const b = bakeWalk(mi, FRAMES, SPACING, T);
    const parts = PACKERS.map((p) => {
        const z = pack(p, b.bytes), back = unpack(p, z, b.bytes.length);
        const ok = back.length === b.bytes.length && back.every((v, k) => v === b.bytes[k]);
        if (!ok) bad++;
        return p + ' ' + Math.round(z.length / secs) + ' B/s (' + Math.round((z.length / b.rawBytes - 1) * 100) + '%)' + (ok ? '' : ' ROUND TRIP FAILED');
    });
    console.log(['corridors', 'open'][mi].padEnd(9) + ' | full records ' + Math.round(b.rawBytes / secs) + ' B/s | spans ' + (b.spans / FRAMES).toFixed(1) +
        ' a frame | ' + parts.join(' | '));
}
// random data: the packers must not break on anything
let seed = 1;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x80000000; };
for (let t = 0; t < 300; t++) {
    const n = Math.floor(rnd() * 3000), a = new Uint8Array(n), alpha = 1 + Math.floor(rnd() * 255);
    for (let k = 0; k < n; k++) a[k] = rnd() < 0.3 && k > 8 ? a[k - 1 - Math.floor(rnd() * 8)] : Math.floor(rnd() * alpha);
    for (const p of PACKERS) {
        const back = unpack(p, pack(p, a), n);
        if (back.length !== n || back.some((v, k) => v !== a[k])) { bad++; if (bad < 5) console.log('random', p, n); }
    }
}
console.log('round trips failed: ' + bad + ' (2 paths x 3 packers + 300 random inputs x 3)');
