; ---------------------------------------------------------------------------
; Variants of the colour tween (amigo/decl/tween_col.json, "variants"): the
; 68000 twins of amigo/src/tween_var.ts. Included by bench.s after tween.s
; (table uses its seg and factor). All: d7 = t, result $0RGB in d0.
; ---------------------------------------------------------------------------

EASE_BYTES  equ 2560                ; the ease tables: 5 x 256 words

; table: a0 = track, a4 = ease tables with the multiply table right behind
; them (row e of 32 bytes, byte 15 + diff = ((diff * e + 128) >> 8)).
; Each channel is a + table[e][b - a]: no muls. Uses d0-d3, a0-a1 (d4 saved).
tween_col_tab:
            bsr     seg
            move.w  2(a1),d0
            tst.w   d1
            bne.s   .done
            bsr     factor              ; d2 = e, 0..256
            lsl.w   #5,d2               ; e * 32
            lea     EASE_BYTES+15(a4),a0
            adda.w  d2,a0               ; a0 = row e + 15
            move.l  d4,-(sp)
            move.w  2(a1),d1            ; a
            move.w  8(a1),d2            ; b
            move.w  d1,d3               ; red
            lsr.w   #8,d3
            move.w  d2,d4
            lsr.w   #8,d4
            sub.w   d3,d4
            add.b   0(a0,d4.w),d3
            move.w  d3,d0
            lsl.w   #4,d0
            move.w  d1,d3               ; green
            lsr.w   #4,d3
            and.w   #15,d3
            move.w  d2,d4
            lsr.w   #4,d4
            and.w   #15,d4
            sub.w   d3,d4
            add.b   0(a0,d4.w),d3
            or.w    d3,d0
            lsl.w   #4,d0
            moveq   #15,d3              ; blue
            and.w   d1,d3
            moveq   #15,d4
            and.w   d2,d4
            sub.w   d3,d4
            add.b   0(a0,d4.w),d3
            or.w    d3,d0
            move.l  (sp)+,d4
.done:      rts

; baked: a0 = baked track: word t0, word n, then n colours (frames t0 ..).
; Before t0 the first colour, after the last frame the last. Uses d0-d2, a0.
tween_col_bk:
            move.w  d7,d1
            sub.w   (a0)+,d1            ; i = t - t0
            bmi.s   .first
            move.w  (a0)+,d2            ; n
            cmp.w   d2,d1
            blt.s   .in
            move.w  d2,d1
            subq.w  #1,d1               ; after the last frame: hold it
.in:        add.w   d1,d1
            move.w  0(a0,d1.w),d0
            rts
.first:     move.w  2(a0),d0
            rts

; seg10: seg for 10-byte keys (t, v, ease, mant, sh)
seg10:      move.w  (a0)+,d1            ; n
            move.l  a0,a1
            cmp.w   (a1),d7
            ble.s   .flat               ; t <= first key
            subq.w  #2,d1
            bmi.s   .flat               ; one key: hold it
.find:      cmp.w   10(a1),d7
            blt.s   .inside             ; t < next key
            lea     10(a1),a1
            dbf     d1,.find
.flat:      moveq   #1,d1
            rts
.inside:    moveq   #0,d1
            rts

; nodiv: a0 = track of 10-byte keys: t, v, ease, mant, sh (the step of the
; segment to the next key). p = (dt * mant) >> sh instead of the divu; then
; as tween_col. Uses d0-d3, a0-a1 (d4-d5 saved).
tween_col_nd:
            bsr.s   seg10
            move.w  2(a1),d0
            tst.w   d1
            bne.s   .done
            moveq   #0,d2
            move.w  d7,d2
            sub.w   (a1),d2             ; dt
            mulu    6(a1),d2            ; dt * mant
            move.w  8(a1),d3
            lsr.l   d3,d2               ; p
            move.w  4(a1),d3            ; ease id
            lsl.w   #8,d3
            add.w   d2,d3
            add.w   d3,d3
            move.w  0(a4,d3.w),d2       ; e, 0..256
            movem.l d4-d5,-(sp)
            moveq   #0,d0
            moveq   #8,d3               ; channel shift: 8, 4, 0
.ch:        move.w  2(a1),d4
            lsr.w   d3,d4
            and.w   #15,d4              ; a
            move.w  12(a1),d5
            lsr.w   d3,d5
            and.w   #15,d5              ; b
            sub.w   d4,d5
            muls    d2,d5
            add.l   #128,d5
            asr.l   #8,d5
            add.w   d5,d4
            lsl.w   d3,d4
            or.w    d4,d0
            subq.w  #4,d3
            bpl.s   .ch
            movem.l (sp)+,d4-d5
.done:      rts
