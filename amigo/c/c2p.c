/*
 * c2p: Chunky (1 byte a pixel, 0..15) to 4 bitplanes, any row and plane step.
 * C level, empty. Made from amigo/decl/c2p.json: the interface lives there.
 *
 * in   chunky (a0): w*h bytes, rows one after the other, values 0..15
 * in   planes (a1): plane p, row y at planes + y*rowStep + p*planeStep
 * in   w (d0): pixels, multiple of 16, 16..1024
 * in   h (d1): rows, 1..1024
 * in   rowStep (d2): bytes from a plane row to the next (interleaved: 4*w/8)
 * in   planeStep (d3): bytes from a plane to the next (interleaved: w/8)
 * in   work (a2): w*h/2 bytes, the blitter variant only
 * out  nothing (writes memory)
 * limit  w multiple of 16
 * limit  chunky values 0..15
 * limit  addresses even
 */
#include <stdint.h>

void c2p(const uint8_t *chunky, uint8_t *planes, uint16_t w, uint16_t h, uint16_t rowStep, uint16_t planeStep, uint8_t *work);
