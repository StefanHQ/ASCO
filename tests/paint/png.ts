/*
 * PNG in and out for the paint document.
 * In: the browser decodes the picture; if the file has a palette (PLTE chunk), its
 * colours are read in index order, so an indexed PNG keeps its palette order.
 * Out: a real indexed PNG (8-bit palette), written here: the canvas can only save true colour.
 */

/** The palette of an indexed PNG as $RGB colours in index order, or null (true colour, or not a PNG). */
export function readPlte(buf: ArrayBuffer): number[] | null {
    const d = new DataView(buf);
    if (d.byteLength < 8 || d.getUint32(0) !== 0x89504E47) return null;
    for (let o = 8; o + 8 <= d.byteLength;) {
        const len = d.getUint32(o), type = d.getUint32(o + 4);
        if (type === 0x504C5445) {                                   // PLTE
            const out: number[] = [];
            for (let i = 0; i + 2 < len; i += 3) out.push(Math.round(d.getUint8(o + 8 + i) / 17) << 8 | Math.round(d.getUint8(o + 9 + i) / 17) << 4 | Math.round(d.getUint8(o + 10 + i) / 17));
            return out;
        }
        if (type === 0x49444154) return null;                        // IDAT: no palette before the pixels
        o += 12 + len;
    }
    return null;
}

export interface Picture { w: number; h: number; data: Uint8ClampedArray; plte: number[] | null; }
export async function decodePicture(file: File): Promise<Picture> {
    const buf = await file.arrayBuffer(), bmp = await createImageBitmap(new Blob([buf]));
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, data: ctx.getImageData(0, 0, bmp.width, bmp.height).data, plte: readPlte(buf) };
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc(bytes: Uint8Array): number { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function chunk(type: string, body: Uint8Array): Uint8Array {
    const out = new Uint8Array(12 + body.length), v = new DataView(out.buffer);
    v.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    v.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
    return out;
}

/** An indexed PNG: `pixels` are palette indices (w x h), `palette` the $RGB colours. */
export async function encodeIndexedPng(w: number, h: number, pixels: Uint8Array, palette: number[]): Promise<Blob> {
    const head = new Uint8Array(13), hv = new DataView(head.buffer);
    hv.setUint32(0, w); hv.setUint32(4, h); head[8] = 8; head[9] = 3;      // 8 bits, colour type 3 = palette
    const plte = new Uint8Array(palette.length * 3);
    palette.forEach((c, i) => { plte[i * 3] = (c >> 8) * 17; plte[i * 3 + 1] = ((c >> 4) & 15) * 17; plte[i * 3 + 2] = (c & 15) * 17; });
    const raw = new Uint8Array((w + 1) * h);                               // each row: filter byte 0, then the indices
    for (let y = 0; y < h; y++) raw.set(pixels.subarray(y * w, y * w + w), y * (w + 1) + 1);
    const zip = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    return new Blob([new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', head), chunk('PLTE', plte), chunk('IDAT', zip), chunk('IEND', new Uint8Array(0))] as BlobPart[], { type: 'image/png' });
}

/**
 * Reads an indexed PNG (colour type 3: 1, 2, 4 or 8 bits per pixel, not interlaced) as its palette indices and
 * palette, exactly as stored. Throws with a plain reason for any other PNG.
 */
export async function decodeIndexedPng(buf: ArrayBuffer): Promise<{ w: number; h: number; px: Uint8Array; palette: number[] }> {
    const d = new DataView(buf), u = new Uint8Array(buf);
    if (d.byteLength < 8 || d.getUint32(0) !== 0x89504E47) throw new Error('not a PNG');
    let w = 0, h = 0, depth = 0, type = -1, interlace = 0, palette: number[] = [];
    const idat: Uint8Array[] = [];
    for (let o = 8; o + 8 <= d.byteLength;) {
        const len = d.getUint32(o), t = String.fromCharCode(u[o + 4], u[o + 5], u[o + 6], u[o + 7]), body = u.subarray(o + 8, o + 8 + len);
        if (t === 'IHDR') { w = d.getUint32(o + 8); h = d.getUint32(o + 12); depth = u[o + 16]; type = u[o + 17]; interlace = u[o + 20]; }
        else if (t === 'PLTE') { palette = []; for (let i = 0; i + 2 < len; i += 3) palette.push(Math.round(body[i] / 17) << 8 | Math.round(body[i + 1] / 17) << 4 | Math.round(body[i + 2] / 17)); }
        else if (t === 'IDAT') idat.push(body);
        else if (t === 'IEND') break;
        o += 12 + len;
    }
    if (type !== 3) throw new Error('not an indexed PNG (export it from a paint document)');
    if (interlace) throw new Error('interlaced PNGs are not read');
    if (![1, 2, 4, 8].includes(depth) || !w || !h) throw new Error('unusual PNG');
    const raw = new Uint8Array(await new Response(new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const stride = Math.ceil(w * depth / 8), bpp = 1;                 // bytes per pixel for the filters: at least 1
    if (raw.length < h * (stride + 1)) throw new Error('the PNG is cut short');
    const rows = new Uint8Array(h * stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const out = rows.subarray(y * stride, (y + 1) * stride), up = y ? rows.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
        for (let i = 0; i < stride; i++) {
            const a = i >= bpp ? out[i - bpp] : 0, b = up[i], c = i >= bpp ? up[i - bpp] : 0;
            let v = src[i];
            if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
            else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
            out[i] = v & 255;
        }
    }
    const px = new Uint8Array(w * h), mask = (1 << depth) - 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const bit = x * depth, byte = rows[y * stride + (bit >> 3)];
        px[y * w + x] = (byte >> (8 - depth - (bit & 7))) & mask;
    }
    return { w, h, px, palette };
}
