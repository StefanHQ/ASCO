/*
 * Amigo library: c2p, the TS twin of amigo/asm/lib/c2p.s (declaration in
 * amigo/decl/c2p.json). Works on a byte copy of chip RAM at the same addresses.
 */

/**
 * c2p: chunky (1 byte a pixel, 0..15, rows of w bytes) to 4 bitplanes.
 * Plane p, row y at planes + y*rowStep + p*planeStep; pixel 0 = bit 7 of a row's first byte.
 */
export function c2p(mem: Uint8Array, chunky: number, planes: number, w: number, h: number, rowStep: number, planeStep: number): void {
    for (let y = 0; y < h; y++) {
        const src = chunky + y * w;
        for (let b = 0; b < w >> 3; b++)
            for (let p = 0; p < 4; p++) {
                let v = 0;
                for (let k = 0; k < 8; k++) v = (v << 1) | ((mem[src + b * 8 + k] >> p) & 1);
                mem[planes + y * rowStep + p * planeStep + b] = v;
            }
    }
}

/**
 * The blitter variant's input: packed chunky, 2 pixels a byte, in the order its
 * 2 passes need. 4 quarters of w*h/8 bytes; quarter k holds the pixels with
 * x mod 4 = k, row by row, one word per 16 pixels: word g holds pixels
 * 16g+k, +4, +8, +12, high nibble first. A renderer can write this order directly.
 */
export function c2pPackBlit(pixels: Uint8Array, w: number, h: number): Uint8Array {
    const q = (w * h) >> 3, out = new Uint8Array(q * 4), words = w >> 4;
    for (let k = 0; k < 4; k++)
        for (let y = 0; y < h; y++)
            for (let g = 0; g < words; g++) {
                const px = (i: number) => pixels[y * w + g * 16 + i * 4 + k] & 15;
                const at = k * q + (y * words + g) * 2;
                out[at] = (px(0) << 4) | px(1);
                out[at + 1] = (px(2) << 4) | px(3);
            }
    return out;
}
