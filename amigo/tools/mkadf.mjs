// Wraps an assembled boot block into a bootable 880K floppy image (.adf).
// Usage: node tools/mkadf.mjs <bootblock.bin> <out.adf>
import fs from 'node:fs';

const [, , input, output] = process.argv;
if (!input || !output) {
    console.error('usage: node tools/mkadf.mjs <bootblock.bin> <out.adf>');
    process.exit(1);
}

const code = fs.readFileSync(input);
if (code.length > 1024) {
    console.error(`boot block is ${code.length} bytes, the limit is 1024`);
    process.exit(1);
}
if (code.toString('latin1', 0, 3) !== 'DOS') {
    console.error('boot block does not start with "DOS"');
    process.exit(1);
}

const adf = Buffer.alloc(80 * 2 * 11 * 512); // 901120 bytes, double density
code.copy(adf, 0);

// Boot block checksum: sum of all 256 longs with end-around carry,
// stored inverted at offset 4 (computed with that field set to 0).
adf.writeUInt32BE(0, 4);
let sum = 0;
for (let i = 0; i < 1024; i += 4) {
    sum += adf.readUInt32BE(i);
    if (sum > 0xFFFFFFFF) sum = sum - 0x100000000 + 1;
}
adf.writeUInt32BE((~sum) >>> 0, 4);

fs.writeFileSync(output, adf);
console.log(`${output}: boot block ${code.length} of 1024 bytes, checksum $${adf.readUInt32BE(4).toString(16)}`);
