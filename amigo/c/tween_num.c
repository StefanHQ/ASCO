/*
 * tween_num: Value of a number track (e.g. a position) at frame t: the integer tween between its keys.
 * C level, the twin of tweenNumber (amigo/src/tween.ts) and tween_num (amigo/asm/tween.s).
 * Interface: amigo/decl/tween_num.json. gcc passes arguments on the stack, so on
 * the Amiga this is called through a shim (amigo/asm/tween_num_c.s) that takes the
 * declaration's registers.
 *
 * in   track: word n (1 or more keys), then n keys of: word t, word value, word ease
 * in   t: frame, 0..32767
 * in   ease: ease tables, 5 x 256 words, each 0..256
 * limits: key t 0..32767; key value -16384..16383; key ease 0..4
 */
#include <stdint.h>

typedef struct { uint16_t t; int16_t v; uint16_t ease; } Key;

/* 32 bits / 16 bits = 16 bits: one divu. Plain C would call a slow library divide on the 68000. */
static inline uint16_t div32_16(uint32_t n, uint16_t d) {
    __asm__("divu.w %1,%0" : "+d"(n) : "dm"(d));
    return (uint16_t)n;
}

int16_t tween_num(const uint16_t *track, uint16_t t, const int16_t *ease) {
    uint16_t n = *track;
    const Key *k = (const Key *)(track + 1);
    if (t <= k->t) return k->v;                         /* before the first key */
    for (n--; n; n--, k++) {
        if (t < k[1].t) {                               /* between k and the next key */
            uint16_t p = div32_16((uint32_t)(uint16_t)(t - k->t) << 8, k[1].t - k->t);
            int16_t e = ease[(k->ease << 8) + p];
            int16_t dv = k[1].v - k->v;
            return k->v + (int16_t)(((int32_t)dv * e + 128) >> 8);
        }
    }
    return k->v;                                        /* after the last key */
}
