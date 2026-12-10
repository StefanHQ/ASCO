; ---------------------------------------------------------------------------
; Amigo library: memory (amigo/decl/mem_fill.json, mem_copy.json). Each in
; three variants: a CPU loop (move.l), movem blocks, the blitter.
; Lengths in bytes, even; addresses even. The blitter variants work on chip
; RAM only and need blitter DMA on.
; ---------------------------------------------------------------------------

CUSTOM      equ $dff000
DMACONR_    equ $002
BLTCON0_    equ $040
BLTCON1_    equ $042
BLTAFWM_    equ $044
BLTAPT_     equ $050
BLTDPT_     equ $054
BLTSIZE_    equ $058
BLTAMOD_    equ $064
BLTADAT_    equ $074

; mem_fill: a0 = dst, d0.w = length (bytes, even), d1.b = value.
; Uses d0-d2, a0.
mem_fill:
            move.b  d1,d2
            lsl.w   #8,d1
            move.b  d2,d1               ; d1.w = vv
            move.w  d1,d2
            swap    d1
            move.w  d2,d1               ; d1.l = vvvv
            lsr.w   #2,d0               ; longs; carry: one word left over
            bcc.s   .l
            move.w  d1,(a0)+
.l:         subq.w  #1,d0
            bmi.s   .done
.lp:        move.l  d1,(a0)+
            dbf     d0,.lp
.done:      rts

; mem_fill, movem: 48 bytes a movem, filled from the end down.
; Uses d0-d2, a0-a1 (d3-d7, a2-a5 saved).
mem_fill_mv:
            movem.l d3-d7/a2-a5,-(sp)
            move.b  d1,d2
            lsl.w   #8,d1
            move.b  d2,d1
            move.w  d1,d2
            swap    d1
            move.w  d2,d1               ; d1.l = vvvv
            and.l   #$ffff,d0
            adda.l  d0,a0               ; a0 = the end
            divu    #48,d0              ; low: blocks of 48 bytes, high: the rest
            move.l  d1,d2
            move.l  d1,d3
            move.l  d1,d4
            move.l  d1,d5
            move.l  d1,d6
            move.l  d1,d7
            move.l  d1,a1
            move.l  d1,a2
            move.l  d1,a3
            move.l  d1,a4
            move.l  d1,a5
            swap    d0
            lsr.w   #1,d0               ; the rest in words
            bra.s   .wt
.wl:        move.w  d1,-(a0)
.wt:        dbf     d0,.wl
            swap    d0                  ; blocks
            bra.s   .bt
.bl:        movem.l d1-d7/a1-a5,-(a0)
.bt:        dbf     d0,.bl
            movem.l (sp)+,d3-d7/a2-a5
            rts

; mem_fill, blitter: D = A with the A channel off (BLTADAT = the value),
; rows of 64 words, then one row for the rest. Returns when the blit is done.
; Uses d0-d2, a0-a1.
mem_fill_bt:
            bsr.s   mem_fill_btgo
blt_wait:   btst    #6,CUSTOM+DMACONR_  ; first read: Agnus quirk
.w:         btst    #6,CUSTOM+DMACONR_
            bne.s   .w
            rts

; mem_fill_btgo: waits for the blitter, starts the fill and returns while the
; blitter works (between the two blits it waits). The CPU's share of mem_fill_bt.
mem_fill_btgo:
            lea     CUSTOM,a1
            btst    #6,DMACONR_(a1)
.w0:        btst    #6,DMACONR_(a1)
            bne.s   .w0
            move.b  d1,d2
            lsl.w   #8,d1
            move.b  d2,d1               ; d1.w = vv
            move.w  #$01f0,BLTCON0_(a1) ; D only, D = A
            move.w  #0,BLTCON1_(a1)
            move.l  #-1,BLTAFWM_(a1)
            move.w  d1,BLTADAT_(a1)
            move.l  #0,BLTAMOD_(a1)     ; A and D modulo
            move.l  a0,BLTDPT_(a1)
            lsr.w   #1,d0               ; words
            moveq   #0,d2
            move.w  d0,d2
            lsr.w   #6,d2               ; rows of 64 words
            beq.s   .rest
            move.w  d2,d1
            lsl.w   #6,d1               ; height, width 0 = 64
            move.w  d1,BLTSIZE_(a1)
            lsl.l   #7,d2               ; rows * 128 bytes
            adda.l  d2,a0
            and.w   #63,d0
            beq.s   .done
.wb:        btst    #6,DMACONR_(a1)
            bne.s   .wb
            move.l  a0,BLTDPT_(a1)
            or.w    #$40,d0             ; one row of the rest
            move.w  d0,BLTSIZE_(a1)
            rts
.rest:      tst.w   d0
            beq.s   .done
            or.w    #$40,d0
            move.w  d0,BLTSIZE_(a1)
.done:      rts

; mem_copy: a0 = src, a1 = dst, d0.w = length (bytes, even); no overlap.
; Uses d0, a0-a1.
mem_copy:
            lsr.w   #2,d0               ; longs; carry: one word left over
            bcc.s   .l
            move.w  (a0)+,(a1)+
.l:         subq.w  #1,d0
            bmi.s   .done
.lp:        move.l  (a0)+,(a1)+
            dbf     d0,.lp
.done:      rts

; mem_copy, movem: 48 bytes a movem pair. Uses d0-d2, a0-a1 (d3-d7, a2-a6 saved).
mem_copy_mv:
            movem.l d3-d7/a2-a6,-(sp)
            and.l   #$ffff,d0
            divu    #48,d0              ; low: blocks, high: the rest
            bra.s   .bt
.bl:        movem.l (a0)+,d1-d7/a2-a6
            movem.l d1-d7/a2-a6,(a1)
            lea     48(a1),a1
.bt:        dbf     d0,.bl
            swap    d0
            lsr.w   #1,d0               ; the rest in words
            bra.s   .wt
.wl:        move.w  (a0)+,(a1)+
.wt:        dbf     d0,.wl
            movem.l (sp)+,d3-d7/a2-a6
            rts

; mem_copy, blitter: D = A, rows of 64 words, then one row for the rest.
; Returns when the blit is done. Uses d0-d2, a0-a1.
mem_copy_bt:
            bsr.s   mem_copy_btgo
            bra     blt_wait

; mem_copy_btgo: waits for the blitter, starts the copy and returns while the
; blitter works. The CPU's share of mem_copy_bt.
mem_copy_btgo:
            btst    #6,CUSTOM+DMACONR_
.w0:        btst    #6,CUSTOM+DMACONR_
            bne.s   .w0
            move.w  #$09f0,CUSTOM+BLTCON0_  ; A and D, D = A
            move.w  #0,CUSTOM+BLTCON1_
            move.l  #-1,CUSTOM+BLTAFWM_
            move.l  #0,CUSTOM+BLTAMOD_
            move.l  a0,CUSTOM+BLTAPT_
            move.l  a1,CUSTOM+BLTDPT_
            lsr.w   #1,d0               ; words
            moveq   #0,d2
            move.w  d0,d2
            lsr.w   #6,d2               ; rows of 64 words
            beq.s   .rest
            move.w  d2,d1
            lsl.w   #6,d1
            move.w  d1,CUSTOM+BLTSIZE_
            lsl.l   #7,d2
            adda.l  d2,a0
            adda.l  d2,a1
            and.w   #63,d0
            beq.s   .done
.wb:        btst    #6,CUSTOM+DMACONR_
            bne.s   .wb
            move.l  a0,CUSTOM+BLTAPT_
            move.l  a1,CUSTOM+BLTDPT_
            or.w    #$40,d0
            move.w  d0,CUSTOM+BLTSIZE_
            rts
.rest:      tst.w   d0
            beq.s   .done
            or.w    #$40,d0
            move.w  d0,CUSTOM+BLTSIZE_
.done:      rts
