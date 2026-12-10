/*
 * Amigo library: memory, the TS twins of amigo/asm/lib/mem.s (mem_fill,
 * mem_copy; declarations in amigo/decl/). They work on a byte copy of chip RAM
 * at the same addresses, so their result can be compared byte for byte.
 */

/** mem_fill: len bytes of value at dst. */
export function memFill(mem: Uint8Array, dst: number, len: number, value: number): void {
    mem.fill(value & 0xFF, dst, dst + len);
}

/** mem_copy: len bytes from src to dst (they do not overlap). */
export function memCopy(mem: Uint8Array, src: number, dst: number, len: number): void {
    mem.copyWithin(dst, src, src + len);
}
