; ---------------------------------------------------------------------------
; tween_num at the C level: the shim between the declaration's registers
; (amigo/decl/tween_num.json: a0 = track, d7 = t, a4 = ease tables, result d0)
; and gcc's calling convention (arguments on the stack, result in d0; gcc code
; keeps d2-d7/a2-a6 and may change d0-d1/a0-a1).
; The code is amigo/c/tween_num.c, compiled by amigo/tools/build-c.sh.
; ---------------------------------------------------------------------------
tween_num_c:
            move.l  a4,-(sp)            ; ease
            moveq   #0,d0
            move.w  d7,d0
            move.l  d0,-(sp)            ; t
            move.l  a0,-(sp)            ; track
            bsr.s   .c
            lea     12(sp),sp
            rts
            even
.c:         incbin  "../prebuilt/tween_num_c.bin"
            even
