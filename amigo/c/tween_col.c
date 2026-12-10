/*
 * tween_col: Value of a colour track at frame t: each 4-bit channel of $RGB blends on its own, like tween_num.
 * C level, empty. Made from amigo/decl/tween_col.json: the interface lives there.
 *
 * in   track (a0): 1 or more keys, sorted by t, no two on the same frame
 * in   t (d7): frame, 0..32767
 * in   ease (a4): ease tables: 5 x 256 words, each 0..256
 * out  d0: u16
 * limit  key t: 0..32767
 * limit  key value: $000..$FFF (12-bit colour)
 * limit  key ease: 0..4 (linear, in, out, inOut, hold)
 */
#include <stdint.h>

uint16_t tween_col(const uint16_t *track, uint16_t t, const int16_t *ease);
