// Built-in 16 x 16 sprite images. One colour index per pixel:
// 0 = transparent, 1-3 = the pair's three sprite colours.
export const SPRITE_SIZE = 16;
export type ImgName = 'bubble' | 'checker';
export const IMG_NAMES: ImgName[] = ['bubble', 'checker'];

function make(f: (x: number, y: number) => number): Uint8Array {
    const a = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE);
    for (let y = 0; y < SPRITE_SIZE; y++) for (let x = 0; x < SPRITE_SIZE; x++) a[y * SPRITE_SIZE + x] = f(x, y);
    return a;
}

export const IMAGES: Record<ImgName, Uint8Array> = {
    // soap bubble: rim (1), a tinted crescent inside (2), a highlight (3)
    bubble: make((x, y) => {
        const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 8);
        if (d > 7.6) return 0;
        if (Math.hypot(x + 0.5 - 5.5, y + 0.5 - 5) < 1.6) return 3;
        if (d > 6.6) return 1;
        if (Math.hypot(x + 0.5 - 7, y + 0.5 - 6.5) > 6.2) return 2;
        return 0;
    }),
    // 2 x 2 checker: four 8 x 8 squares in colours 1 and 2
    checker: make((x, y) => (((x >> 3) ^ (y >> 3)) & 1) ? 2 : 1),
};

// Sprite DMA data: per line two words, plane A (bit 0) and plane B (bit 1).
export function spriteWords(img: Uint8Array): number[] {
    const out: number[] = [];
    for (let y = 0; y < SPRITE_SIZE; y++) {
        let a = 0, b = 0;
        for (let x = 0; x < SPRITE_SIZE; x++) {
            const c = img[y * SPRITE_SIZE + x], bit = 0x8000 >> x;
            if (c & 1) a |= bit;
            if (c & 2) b |= bit;
        }
        out.push(a, b);
    }
    return out;
}
