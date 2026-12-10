/*
 * mem_copy: Copies len bytes from src to dst.
 * C level, empty. Made from amigo/decl/mem_copy.json: the interface lives there.
 *
 * in   src (a0): even address
 * in   dst (a1): even address; src and dst do not overlap
 * in   len (d0): bytes, even, 0..65534 (low word)
 * out  nothing (writes memory)
 * limit  src and dst even, not overlapping
 * limit  len even, 0..65534
 */
#include <stdint.h>

void mem_copy(const uint8_t *src, uint8_t *dst, uint16_t len);
