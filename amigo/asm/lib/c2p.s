; ---------------------------------------------------------------------------
; Amigo library: c2p, chunky to 4 bitplanes (amigo/decl/c2p.json).
;
; In:  a0 = chunky: 1 byte a pixel, values 0..15, rows of w bytes, one after the other
;      a1 = planes: plane p, row y at a1 + y*d2 + p*d3; pixel 0 = bit 7 of a row's first byte
;      d0.w = w (pixels, multiple of 16), d1.w = h (rows, 1 or more)
;      d2.w = row step, d3.w = plane step (bytes; interleaved: 4*w/8 and w/8,
;             separate planes: w/8 and h*w/8)
;      a2 = work buffer of w*h/2 bytes (the blitter variant only)
; Changes d0, d1, a0 (the others are saved).
;
; Variants:
;   c2p_ex  exact (the label c2p is an Apollo 68080 mnemonic in vasm): one pixel at a time, 4 shifts (lsr / addx)
;   c2p_mg  merge: 16 pixels in 4 longs, packed to nibbles, then 4 merges (swaps of
;           8, 1, 16, 2 bits) leave the 4 plane words in 2 registers
;   c2p_bt  blitter, 2 passes of 2 merges each, from packed chunky in the order the
;           passes need (see c2pPackBlit in amigo/src/lib/c2p.ts); c2p_btgo writes the
;           same registers without starting a blit: the CPU's share
; ---------------------------------------------------------------------------

BLTBPT_     equ $04c
BLTCMOD_    equ $060            ; long write: C, B modulos
BLTDMOD_    equ $066
BLTCDAT_    equ $070

; a2-a5 = planes 0-3 of row 0, d5.l = what to add to a plane pointer after a row.
; Uses d4.
c2p_ptrs:   moveq   #0,d4
            move.w  d3,d4
            movea.l a1,a2
            lea     0(a2,d4.l),a3
            lea     0(a3,d4.l),a4
            lea     0(a4,d4.l),a5
            moveq   #0,d5
            move.w  d2,d5
            moveq   #0,d4
            move.w  d0,d4
            lsr.w   #3,d4
            sub.l   d4,d5
            rts

; exact: 8 pixels give one byte per plane.
c2p_ex:     movem.l d2-d7/a2-a6,-(sp)
            bsr     c2p_ptrs
            movea.l d5,a6               ; a6 = plane row modulo
            subq.w  #1,d1               ; rows - 1
            lsr.w   #3,d0
            subq.w  #1,d0               ; bytes in a plane row - 1
.row:       move.w  d0,d7
.byte:      rept    8
            move.b  (a0)+,d4
            lsr.b   #1,d4               ; plane 0 bit into X
            addx.b  d2,d2
            lsr.b   #1,d4
            addx.b  d3,d3
            lsr.b   #1,d4
            addx.b  d5,d5
            lsr.b   #1,d4
            addx.b  d6,d6
            endr
            move.b  d2,(a2)+
            move.b  d3,(a3)+
            move.b  d5,(a4)+
            move.b  d6,(a5)+
            dbf     d7,.byte
            adda.l  a6,a2
            adda.l  a6,a3
            adda.l  a6,a4
            adda.l  a6,a5
            dbf     d1,.row
            movem.l (sp)+,d2-d7/a2-a6
            rts

; merge: per 16 pixels (bit address in a long, high to low: byte, nibble, bit):
;   pack   d0 = p0-3 << 4 | p4-7, d2 = p8-11 << 4 | p12-15
;   then each merge swaps the register bit (d0 / d2) with one bit of the position:
;   8 bits (x0 <> x3), 1 bit (q0 <> x0), 16 bits (x1 <> q0), 2 bits (q1 <> x1)
;   d0 = plane 3 : plane 2, d2 = plane 1 : plane 0
c2p_mg:     movem.l d2-d7/a2-a6,-(sp)
            bsr     c2p_ptrs
            move.w  d0,-(sp)            ; 6(sp): w
            move.w  d1,-(sp)            ; 4(sp): rows left
            move.l  d5,-(sp)            ; 0(sp): plane row modulo
            move.l  #$00ff00ff,d5
            move.l  #$55555555,d6
            move.l  #$33333333,d7
.row:       moveq   #0,d4
            move.w  6(sp),d4
            lea     0(a0,d4.l),a6       ; end of the chunky row
.grp:       movem.l (a0)+,d0-d3
            lsl.l   #4,d0
            or.l    d1,d0
            lsl.l   #4,d2
            or.l    d3,d2
            move.l  d2,d4               ; merge 8
            lsr.l   #8,d4
            eor.l   d0,d4
            and.l   d5,d4
            eor.l   d4,d0
            lsl.l   #8,d4
            eor.l   d4,d2
            move.l  d2,d4               ; merge 1
            lsr.l   #1,d4
            eor.l   d0,d4
            and.l   d6,d4
            eor.l   d4,d0
            add.l   d4,d4
            eor.l   d4,d2
            swap    d2                  ; merge 16
            move.w  d2,d4
            move.w  d0,d2
            move.w  d4,d0
            swap    d2
            move.l  d2,d4               ; merge 2
            lsr.l   #2,d4
            eor.l   d0,d4
            and.l   d7,d4
            eor.l   d4,d0
            lsl.l   #2,d4
            eor.l   d4,d2
            move.w  d2,(a2)+            ; plane 0
            move.w  d0,(a4)+            ; plane 2
            swap    d2
            swap    d0
            move.w  d2,(a3)+            ; plane 1
            move.w  d0,(a5)+            ; plane 3
            cmpa.l  a6,a0
            blo.s   .grp
            move.l  (sp),d4
            adda.l  d4,a2
            adda.l  d4,a3
            adda.l  d4,a4
            adda.l  d4,a5
            subq.w  #1,4(sp)
            bne.s   .row
            addq.l  #8,sp
            movem.l (sp)+,d2-d7/a2-a6
            rts

; blitter: a0 = packed chunky, 4 quarters of Q = w*h/8 bytes. Quarter k holds the
; pixels with x mod 4 = k; its words go row by row, 16 pixels a word, and word g of
; a row holds pixels 16g+k, +4, +8, +12 (high nibble first).
; A merge of n bits of pairs A, B, with mask m (the low n bits of every 2n):
;   A' = A & ~m | (B >> n) & m       ascending, B shifted:   D = A~C | BC, C = m
;   B' = (A << n) & ~m | B & m       descending, A shifted:  the same minterm
; Pass 1 (n = 2): A = quarters 0-1, B = quarters 2-3 (2Q bytes each) -> work buffer
;   A' = planes 3-2 still merged, B' = planes 1-0.
; Pass 2 (n = 1), per half: A = its first Q bytes, B = the next Q -> A' plane 3 (1),
;   B' plane 2 (0), as rows of w/16 words with the plane's row step.
c2p_bt:     movem.l d2-d7/a2-a6,-(sp)
            moveq   #0,d7               ; start the blits
            bra.s   c2p_btx
c2p_btgo:   movem.l d2-d7/a2-a6,-(sp)
            moveq   #1,d7               ; set up only
c2p_btx:    lea     CUSTOM,a6
            moveq   #0,d4
            move.w  d0,d4
            mulu    d1,d4
            lsr.l   #3,d4               ; d4 = Q: bytes of a quarter (= words of half a pass)
            move.l  d4,d5
            add.l   d5,d5               ; d5 = 2Q
            bsr     blt_wait
            move.l  #-1,BLTAFWM_(a6)
            clr.l   BLTCMOD_(a6)
            clr.l   BLTAMOD_(a6)
            move.w  #$3333,BLTCDAT_(a6)
            move.l  #$0dd82000,BLTCON0_(a6) ; pass 1, A': ascending, B >> 2
            move.l  a0,BLTAPT_(a6)
            lea     0(a0,d5.l),a3
            move.l  a3,BLTBPT_(a6)
            move.l  a2,BLTDPT_(a6)
            move.l  d4,d6
            bsr.s   c2p_run
            move.l  #$2dd80002,BLTCON0_(a6) ; pass 1, B': descending, A << 2
            lea     -2(a3),a4           ; last word of A
            move.l  a4,BLTAPT_(a6)
            lea     -2(a3,d5.l),a4      ; last word of B
            move.l  a4,BLTBPT_(a6)
            lea     0(a2,d5.l),a4
            lea     -2(a4,d5.l),a4      ; last word of the work buffer
            move.l  a4,BLTDPT_(a6)
            move.l  d4,d6
            bsr.s   c2p_run
            move.w  #$5555,BLTCDAT_(a6) ; pass 2
            lsr.w   #3,d0               ; d0 = w/8
            move.w  d2,d6
            sub.w   d0,d6
            move.w  d6,BLTDMOD_(a6)     ; D modulo: row step - w/8
            move.w  d0,d6
            lsr.w   #1,d6
            and.w   #63,d6              ; w/16 words (64 = 0)
            movea.w d1,a3
            lsl.w   #6,d1
            or.w    d1,d6               ; d6 = BLTSIZE: h rows
            move.w  a3,d1
            subq.w  #1,d1
            mulu    d2,d1               ; (h-1) * row step
            and.l   #$ffff,d0
            add.l   d0,d1
            subq.l  #2,d1               ; d1 = offset of a plane's last word
            moveq   #0,d0
            move.w  d3,d0               ; d0 = plane step
            lea     0(a1,d0.l),a3       ; half 0 -> plane 3 (A'), plane 2 (B')
            lea     0(a3,d0.l),a3
            lea     0(a3,d0.l),a4
            movea.l a2,a5
            bsr.s   c2p_half
            lea     0(a1,d0.l),a4       ; half 1 -> plane 1 (A'), plane 0 (B')
            movea.l a1,a3
            lea     0(a2,d5.l),a5
            bsr.s   c2p_half
            movem.l (sp)+,d2-d7/a2-a6
            rts

; Pass 1: d6 = words in a row (contiguous): rows of 64 words, then the rest.
c2p_run:    move.w  d6,-(sp)
            lsr.l   #6,d6
            beq.s   .rest
            lsl.w   #6,d6               ; rows, width 0 = 64 words
            tst.w   d7
            bne.s   .rest
            move.w  d6,BLTSIZE_(a6)
            bsr     blt_wait
.rest:      move.w  (sp)+,d6
            and.w   #63,d6
            beq.s   .done
            or.w    #$40,d6             ; one row
            tst.w   d7
            bne.s   .done
            move.w  d6,BLTSIZE_(a6)
            bra     blt_wait
.done:      rts

; Pass 2, one half: a5 = its base in the work buffer, a4 = plane for A', a3 = plane
; for B'; d4 = Q, d5 = 2Q, d6 = BLTSIZE, d1 = offset of a plane's last word. Uses a0.
c2p_half:   move.l  #$0dd81000,BLTCON0_(a6) ; A': ascending, B >> 1
            move.l  a5,BLTAPT_(a6)
            lea     0(a5,d4.l),a0
            move.l  a0,BLTBPT_(a6)
            move.l  a4,BLTDPT_(a6)
            bsr.s   c2p_go
            move.l  #$1dd80002,BLTCON0_(a6) ; B': descending, A << 1
            lea     -2(a0),a0           ; last word of A
            move.l  a0,BLTAPT_(a6)
            lea     -2(a5,d5.l),a0      ; last word of B
            move.l  a0,BLTBPT_(a6)
            lea     0(a3,d1.l),a0
            move.l  a0,BLTDPT_(a6)
c2p_go:     tst.w   d7
            bne.s   .no
            move.w  d6,BLTSIZE_(a6)
            bra     blt_wait
.no:        rts
