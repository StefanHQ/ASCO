/*
 * tween_num: Value of a number track (e.g. a position) at frame t: the integer tween between its keys.
 * C level, empty. Made from amigo/decl/tween_num.json: the interface lives there.
 *
 * in   track (a0): word n (1 or more keys), then n keys of: word t, word value, word ease; keys sorted by t, no two on the same frame
 * in   t (d7): frame, 0..32767
 * in   ease (a4): ease tables: 5 x 256 words, each 0..256
 * out  d0: s16
 * limit  key t: 0..32767
 * limit  key value: -16384..16383 (the difference of two neighbours must fit in 16 bits)
 * limit  key ease: 0..4 (linear, in, out, inOut, hold)
 */
#include <stdint.h>

int16_t tween_num(const uint16_t *track, uint16_t t, const int16_t *ease);
