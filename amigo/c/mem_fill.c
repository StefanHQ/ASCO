/*
 * mem_fill: Fills len bytes at dst with one byte value.
 * C level, empty. Made from amigo/decl/mem_fill.json: the interface lives there.
 *
 * in   dst (a0): even address
 * in   len (d0): bytes, even, 0..65534 (low word)
 * in   value (d1): low byte
 * out  nothing (writes memory)
 * limit  dst even
 * limit  len even, 0..65534
 */
#include <stdint.h>

void mem_fill(uint8_t *dst, uint16_t len, uint8_t value);
