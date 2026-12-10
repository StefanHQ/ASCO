/*
 * Amigo library: random numbers, the TS twin of amigo/asm/lib/rand.s.
 */

/** rand16: the next state of a 16-bit xorshift (7, 9, 8); state not 0, 65535 states. */
export function rand16(state: number): number {
    let x = state & 0xFFFF;
    x ^= (x << 7) & 0xFFFF;
    x ^= x >>> 9;
    x ^= (x << 8) & 0xFFFF;
    return x;
}
