/*
 * rand16: The next number of a 16-bit xorshift (7, 9, 8): the same seed gives the same numbers in god mode and on the Amiga.
 * C level, empty. Made from amigo/decl/rand16.json: the interface lives there.
 *
 * in   state (d0): not 0 (0 stays 0)
 * out  d0: u16
 * limit  state 1..65535
 */
#include <stdint.h>

uint16_t rand16(uint16_t state);
