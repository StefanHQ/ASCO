; ---------------------------------------------------------------------------
; asm.scroll_frame: one frame of a scrolling, Y-scaled and skewed playfield,
; as copper words. The 68000 twin of scrollFrame + scrollWords in
; amigo/src/scroller.ts (same 16.16 maths, same words; see that file's header).
;
; In:   a0 = parameters (P_*, below), a1 = where the copper words go
; Out:  a1 = just past the last word written (no END: the caller goes on)
; Keeps every other register.
;
; Per frame: one 32/16 divide (two divu), two 32 x 16 multiplies.
; Per line: two adds steps the row and the column (16.16), a row offset from a
; table (no multiply), and copper writes only where the fine scroll or the
; modulo changes. A line whose modulo jump does not fit 16 bits gets its plane
; pointers instead.
; ---------------------------------------------------------------------------

P_X         equ 0               ; word  picture's left on the screen (clamped to +-1024)
P_Y         equ 2               ; word  its top (clamped to +-512)
P_SY        equ 4               ; word  Y scale in % (clamped to 10..1000; <= 0: off)
P_SKEW      equ 6               ; word  skew in degrees (clamped to +-85)
P_VIS       equ 8               ; word  0: off
P_H         equ 10              ; word  bitmap rows, 1..512
P_PLANES    equ 12              ; word  1..5
P_PADL      equ 14              ; word  blank columns left of the bitmap in the buffer
P_ROWS      equ 16              ; word  buffer rows: h + 2
P_BASE      equ 18              ; long  first plane in chip RAM
P_PLANEB    equ 22              ; long  bytes per plane
P_TAN       equ 26              ; long  -> tan(-85..85 degrees), 171 longs, 16.16
P_ROWOFF    equ 30              ; long  -> byte offset of each buffer row, P_ROWS longs

SC_LINE0    equ $2C             ; beam line of display line 0
SC_FETCH    equ 42              ; bytes fetched per line (21 words)

; flags in d6 (bits 0-7: the line)
SCF_WAIT    equ 8               ; this line's wait is written
SCF_JUMP    equ 9               ; this line needs its plane pointers (set by the line before)
SCF_WRAP    equ 10              ; the wait past beam line 255 is written

scroll_frame:
            movem.l d0-d7/a2-a6,-(sp)
            move.w  #$092,(a1)+         ; DDFSTRT $30: one word early, for the fine scroll
            move.w  #$0030,(a1)+
            move.w  P_SY(a0),d0
            tst.w   P_VIS(a0)
            beq     .off
            tst.w   d0
            ble     .off
            ; sy clamped, inv = floor(100 * 65536 / sy) in d3
            cmp.w   #10,d0
            bge.s   .sy1
            moveq   #10,d0
.sy1:       cmp.w   #1000,d0
            ble.s   .sy2
            move.w  #1000,d0
.sy2:       moveq   #100,d1
            divu    d0,d1               ; d1 = 100 % sy : 100 / sy
            move.w  d1,d3
            swap    d3                  ; whole part in the high word
            clr.w   d1                  ; remainder << 16
            divu    d0,d1
            move.w  d1,d3               ; fraction
            ; k = tan(skew) in d5
            move.w  P_SKEW(a0),d1
            cmp.w   #-85,d1
            bge.s   .sk1
            moveq   #-85,d1
.sk1:       cmp.w   #85,d1
            ble.s   .sk2
            moveq   #85,d1
.sk2:       add.w   #85,d1
            add.w   d1,d1
            add.w   d1,d1
            move.l  P_TAN(a0),a3
            move.l  0(a3,d1.w),d5
            ; n = 1 - 2y - h in d1 (word)
            move.w  P_Y(a0),d0
            cmp.w   #-512,d0
            bge.s   .y1
            move.w  #-512,d0
.y1:        cmp.w   #512,d0
            ble.s   .y2
            move.w  #512,d0
.y2:        moveq   #1,d1
            sub.w   d0,d1
            sub.w   d0,d1
            sub.w   P_H(a0),d1
            ; row0 = floor(n * inv / 2) + h * 32768 in d2
            move.l  d3,d0
            bsr     .mul
            asr.l   #1,d0
            moveq   #0,d2
            move.w  P_H(a0),d2
            swap    d2
            lsr.l   #1,d2
            add.l   d0,d2
            ; col0 = 32768 - floor(n * k / 2) in d4, step -k in d5
            move.l  d5,d0
            bsr     .mul
            asr.l   #1,d0
            move.l  #32768,d4
            sub.l   d0,d4
            neg.l   d5
            ; x clamped, kept in .xval for .at
            move.w  P_X(a0),d0
            cmp.w   #-1024,d0
            bge.s   .x1
            move.w  #-1024,d0
.x1:        cmp.w   #1024,d0
            ble.s   .x2
            move.w  #1024,d0
.x2:        lea     .xval(pc),a3
            move.w  d0,(a3)
            move.l  P_ROWOFF(a0),a2
            ; line 0: its offset and fine scroll
            bsr     .at                 ; d0 = offset, a3 = fine
            move.l  d0,d7
            move.l  a3,a6
            ; BPLCON0 and the plane pointers
            move.w  #$100,(a1)+
            move.w  P_PLANES(a0),d0
            ror.w   #4,d0
            or.w    #$0200,d0
            move.w  d0,(a1)+
            bsr     .ptrs
            move.l  #$10000,a5          ; the modulo written last: none yet (out of word range)
            move.l  #-1,a4              ; the fine scroll written last: none yet
            moveq   #0,d6               ; line 0, no flags
            ; the loop: line L in d6.b, its offset in d7, its fine scroll in a6
.line:      bclr    #SCF_WAIT,d6
            cmp.b   #255,d6
            beq.s   .last
            bsr     .at                 ; line L + 1: d0 = offset, a3 = fine
.last:      btst    #SCF_JUMP,d6
            beq.s   .nojump
            bclr    #SCF_JUMP,d6
            bsr     .wait
            movem.l d0-d1,-(sp)
            bsr     .ptrs
            movem.l (sp)+,d0-d1
.nojump:    cmp.l   a6,a4
            beq.s   .samefine
            bsr     .wait
            move.w  #$102,(a1)+         ; BPLCON1
            move.w  a6,(a1)+
            move.l  a6,a4
.samefine:  cmp.b   #255,d6
            beq.s   .next
            move.l  d0,d1               ; modulo = next offset - this one - fetch
            sub.l   d7,d1
            sub.l   #SC_FETCH,d1
            add.l   #$8000,d1           ; fits a signed word?
            cmp.l   #$FFFF,d1
            bhi.s   .jump
            sub.l   #$8000,d1
            cmpa.w  d1,a5               ; d1.w sign-extended against the last one
            beq.s   .next
            bsr     .wait
            move.w  #$108,(a1)+         ; BPL1MOD
            move.w  d1,(a1)+
            move.w  #$10A,(a1)+         ; BPL2MOD
            move.w  d1,(a1)+
            move.w  d1,a5
            bra.s   .next
.jump:      bset    #SCF_JUMP,d6        ; the next line gets its pointers
.next:      move.l  d0,d7
            move.l  a3,a6
            addq.b  #1,d6
            bne     .line
            movem.l (sp)+,d0-d7/a2-a6
            rts

.off:       move.w  #$100,(a1)+         ; BPLCON0: no planes
            move.w  #$0200,(a1)+
            movem.l (sp)+,d0-d7/a2-a6
            rts

; d0 = offset of the next line to step (d2 row, d4 column, 16.16), a3 = its fine
; scroll * 17 (both playfields), then steps d2 and d4. Uses d1. x: the clamped
; one in .xval (written in setup).
.at:        move.l  d2,d0
            add.l   d3,d2
            swap    d0                  ; row = floor(acc / 65536)
            move.l  d4,d1
            add.l   d5,d4
            tst.w   d0
            bmi.s   .above
            cmp.w   P_H(a0),d0
            bge.s   .below
            swap    d1                  ; column + x
            sub.w   .xval(pc),d1
            add.w   P_PADL(a0),d1       ; X: the buffer column at the screen's left
            addq.w  #1,d0               ; buffer row
            bra.s   .have
.above:     moveq   #0,d0               ; the blank row above
            move.w  P_PADL(a0),d1
            bra.s   .have
.below:     move.w  P_ROWS(a0),d0       ; the blank row below
            subq.w  #1,d0
            move.w  P_PADL(a0),d1
.have:      move.w  d1,a3               ; X
            add.w   d0,d0
            add.w   d0,d0
            move.l  0(a2,d0.w),d0       ; the row's offset
            add.w   #15,d1              ; + first word fetched: ((X + 15) >> 4) * 2 - 2
            lsr.w   #3,d1
            and.w   #$FFFE,d1
            subq.w  #2,d1
            ext.l   d1
            add.l   d1,d0
            move.w  a3,d1               ; fine scroll = -X & 15, both playfields
            neg.w   d1
            and.w   #15,d1
            move.w  d1,a3
            lsl.w   #4,d1
            add.w   d1,a3
            rts
.xval:      dc.w    0

; plane pointers for offset d7: P_PLANES pairs of moves. Uses d0, d1.
.ptrs:      move.l  d2,-(sp)
            move.l  P_BASE(a0),d0
            add.l   d7,d0
            move.w  P_PLANES(a0),d2
            subq.w  #1,d2
            move.w  #$0E0,d1            ; BPL1PTH
.ptr:       move.w  d1,(a1)+
            swap    d0
            move.w  d0,(a1)+
            addq.w  #2,d1
            move.w  d1,(a1)+
            swap    d0
            move.w  d0,(a1)+
            addq.w  #2,d1
            add.l   P_PLANEB(a0),d0
            dbf     d2,.ptr
            move.l  (sp)+,d2
            rts

; the line's wait, once, before its first move (none on line 0: its moves are at the top)
.wait:      bset    #SCF_WAIT,d6
            bne.s   .waited
            tst.b   d6
            beq.s   .waited
            move.l  d1,-(sp)
            moveq   #0,d1
            move.b  d6,d1
            add.w   #SC_LINE0,d1
            cmp.w   #255,d1
            ble.s   .nowrap
            bset    #SCF_WRAP,d6
            bne.s   .nowrap
            move.l  #$FFDFFFFE,(a1)+    ; past beam line 255
.nowrap:    lsl.w   #8,d1
            or.w    #$07,d1
            move.w  d1,(a1)+
            move.w  #$FFFE,(a1)+
            move.l  (sp)+,d1
.waited:    rts

; d0.l = d0.l * d1.w (signed, low 32 bits). Uses d6, d7.
.mul:       move.w  d1,d7
            bpl.s   .mpos
            neg.w   d7
.mpos:      move.l  d0,d6
            swap    d6
            muls    d7,d6               ; high word x |b|
            swap    d6
            clr.w   d6
            mulu    d7,d0               ; low word x |b|
            add.l   d6,d0
            tst.w   d1
            bpl.s   .mdone
            neg.l   d0
.mdone:     rts
