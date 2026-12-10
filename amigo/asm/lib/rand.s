; ---------------------------------------------------------------------------
; Amigo library: random numbers (amigo/decl/rand16.json).
; ---------------------------------------------------------------------------

; rand16: d0.w = state (not 0) -> d0.w = the next state, xorshift (7, 9, 8):
; 65535 states, then it repeats. The same seed gives the same numbers in god
; mode and on the Amiga. Uses d0-d1.
rand16:
            move.w  d0,d1
            lsl.w   #7,d1
            eor.w   d1,d0
            move.w  d0,d1
            lsr.w   #8,d1
            lsr.w   #1,d1               ; >> 9
            eor.w   d1,d0
            move.w  d0,d1
            lsl.w   #8,d1
            eor.w   d1,d0
            rts
