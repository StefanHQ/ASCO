; ---------------------------------------------------------------------------
; Amigo tween: the 68000 twin of amigo/src/tween.ts (integer tween).
; Included by player.s and bench.s. Interfaces: amigo/decl/tween_num.json, tween_col.json.
; a0 = track, d7 = t, a4 = ease tables.
; Result in d0. Uses d0-d3, a0-a1.

; seg: a1 = left key of the segment around t; d1 = 0 inside a segment,
; 1 before the first key (a1 = first) or after the last (a1 = last)
seg:        move.w  (a0)+,d1            ; n
            move.l  a0,a1
            cmp.w   (a1),d7
            ble.s   .flat               ; t <= first key
            subq.w  #2,d1
            bmi.s   .flat               ; one key: hold it
.find:      cmp.w   6(a1),d7
            blt.s   .inside             ; t < next key
            addq.l  #6,a1
            dbf     d1,.find
.flat:      moveq   #1,d1               ; a1 = first or last key
            rts
.inside:    moveq   #0,d1
            rts

; factor: d2 = ease[ease][p], p = ((t - t0) << 8) / (t1 - t0)
factor:     moveq   #0,d2
            move.w  d7,d2
            sub.w   (a1),d2
            lsl.l   #8,d2
            move.w  6(a1),d3
            sub.w   (a1),d3
            divu    d3,d2               ; p in the low word (0..255)
            move.w  4(a1),d3            ; ease id
            lsl.w   #8,d3
            add.w   d2,d3
            add.w   d3,d3
            move.w  0(a4,d3.w),d2       ; 0..256
            rts

tween_num:  bsr.s   seg
            move.w  2(a1),d0            ; v0
            tst.w   d1
            bne.s   .done
            bsr.s   factor
            move.w  8(a1),d1            ; v1
            sub.w   d0,d1
            muls    d2,d1
            add.l   #128,d1
            asr.l   #8,d1
            add.w   d1,d0               ; v0 + (((v1 - v0) * e + 128) >> 8)
.done:      rts

tween_step: bsr.s   seg
            move.w  2(a1),d0            ; hold the key's value
            rts

; colour: each 4-bit channel of $RGB blends like tween_num
tween_col:  bsr.s   seg
            move.w  2(a1),d0
            tst.w   d1
            bne.s   .done
            bsr.s   factor              ; d2 = e
            movem.l d4-d5,-(sp)
            moveq   #0,d0
            moveq   #8,d3               ; channel shift: 8, 4, 0
.ch:        move.w  2(a1),d4
            lsr.w   d3,d4
            and.w   #15,d4              ; a
            move.w  8(a1),d5
            lsr.w   d3,d5
            and.w   #15,d5              ; b
            sub.w   d4,d5
            muls    d2,d5
            add.l   #128,d5
            asr.l   #8,d5
            add.w   d5,d4               ; a + (((b - a) * e + 128) >> 8)
            lsl.w   d3,d4
            or.w    d4,d0
            subq.w  #4,d3
            bpl.s   .ch
            movem.l (sp)+,d4-d5
.done:      rts
