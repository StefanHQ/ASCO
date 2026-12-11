; ---------------------------------------------------------------------------
; Amigo bench: runs one asm function over a batch of test cases, so JS can
; compare its results with the TS twin (amigo/src/bench.ts) and time it.
;
; Called by the host once per frame in vertical blank (ST_HOOK). JS writes the
; batch at BDATA and sets B_N; the bench runs it once, writes every result
; next to its case and clears B_N. With B_N = 0 it does nothing.
;
; Functions under test (the number in the high byte of B_FLAGS, see .funcs):
;   0 tween_num (amigo/decl/tween_num.json): asm level (tween.s) or C level
;     (tween_num_c.s: gcc's code behind a shim)
;   1 tween_col (amigo/decl/tween_col.json): asm level
;   2-4 its variants table, baked, nodiv (tween_var.s)
; These take a0 = track, d7 = t, a4 = ease tables and return a word in d0.
; Call mode (bit 3), the library (lib/): any registers in, any out (see .call):
;   5-8   mem_fill, its movem and blitter variants, the blitter's start only
;   9-12  mem_copy, the same
;   13    rand16
;   14-17 c2p, its merge and blitter variants, the blitter's set-up only
;
; Assembled with vasm: vasmm68k_mot -Fbin -m68000. JS loads it at BENCH ($070000).
; ---------------------------------------------------------------------------

BDATA       equ $071000

; batch header at BDATA (written by amigo/src/bench.ts)
B_N         equ 0               ; word  cases to run; cleared by the bench when done
B_FLAGS     equ 2               ; word  bit 0: dry run (the loop without the call, to time the overhead)
                                ;       bit 1: check run (see .check)
                                ;       bit 2: the C level instead of the asm level
                                ;       bit 3: call mode (see .call)
                                ;       bits 8-15: the function's number
B_RUNS      equ 4               ; word  +1 for every batch run
B_CHANGED   equ 6               ; word  check run: bit set = that register changed in a call
                                ;       (bits 0-7 d0-d7, 8-14 a0-a6, 15 sp); JS clears it
B_EASE      equ 8               ; long  ease tables: 5 x 256 words, 0..256
B_BEFORE    equ 12              ; 16 longs: d0-d7, a0-a6, sp before the last checked call
B_AFTER     equ 76              ; 16 longs: the same after it
B_TARGET    equ 140             ; long  the function this batch calls (set by the bench)
B_CASES     equ 144             ; per case 3 words: track (offset from BDATA), t, result
; a track: as the function's declared layout (for the exact functions: word n, then
; n keys of word t, word value, word ease). Extra tables a function needs sit right
; behind the ease tables (the table variant's multiply table).

bench:      movem.l d0-d7/a0-a6,-(sp)
            lea     BDATA,a5
            move.w  B_N(a5),d6
            beq.s   .out
            subq.w  #1,d6
            move.w  B_FLAGS(a5),d5
            move.l  B_EASE(a5),a4       ; a4 = ease tables
            move.w  d5,d0
            lsr.w   #8,d0               ; function number
            add.w   d0,d0
            btst    #2,d5
            beq.s   .asm
            addq.w  #1,d0               ; its C level
.asm:       add.w   d0,d0
            lea     .funcs(pc),a2
            move.w  0(a2,d0.w),d0
            lea     0(a2,d0.w),a2
            move.l  a2,B_TARGET(a5)     ; a2 = the function under test
            lea     B_CASES(a5),a3
            btst    #3,d5
            bne     .call
.next:      move.w  (a3)+,d0
            lea     0(a5,d0.w),a0       ; a0 = track
            move.w  (a3)+,d7            ; d7 = t
            btst    #1,d5
            bne.s   .check
            btst    #0,d5               ; the dry run takes the same path up to here
            bne.s   .dry
            jsr     (a2)
.dry:       move.w  d0,(a3)+            ; result
            dbf     d6,.next
.end:       clr.w   B_N(a5)
            addq.w  #1,B_RUNS(a5)
.out:       movem.l (sp)+,d0-d7/a0-a6
            rts

; Check run: is the function's declaration true? Every register that is not an
; input gets a pattern before the call, all registers are stored before and
; after it, and each one that changed sets its bit in B_CHANGED. A result that
; differs from the plain run means the function reads a register that is not
; an input.
.check:     movem.l d5-d6/a2-a3/a5,-(sp) ; the loop's own registers
            swap    d7
            move.w  #$7D7D,d7           ; t is a word: pattern in the high word
            swap    d7
            movem.l .fill(pc),d0-d6/a1-a3/a5-a6
            movem.l d0-d7/a0-a6,BDATA+B_BEFORE
            move.l  sp,BDATA+B_BEFORE+60
            pea     .back(pc)           ; call the target without using a register
            move.l  BDATA+B_TARGET,-(sp)
            rts
.back:      movem.l d0-d7/a0-a6,BDATA+B_AFTER
            move.l  sp,BDATA+B_AFTER+60
            move.l  BDATA+B_BEFORE+60,sp
            movem.l (sp)+,d5-d6/a2-a3/a5
            lea     B_BEFORE(a5),a0
            lea     B_AFTER(a5),a1
            moveq   #0,d1               ; register number
            moveq   #0,d2               ; changed bits
.cmp:       cmpm.l  (a0)+,(a1)+
            beq.s   .same
            bset    d1,d2
.same:      addq.w  #1,d1
            cmp.w   #16,d1
            bne.s   .cmp
            or.w    d2,B_CHANGED(a5)
            move.l  B_EASE(a5),a4       ; in case the function changed it
            move.l  B_AFTER(a5),d0      ; the result
            bra.s   .dry

.fill:      dc.l    $D0D0A5A5,$D1D1A5A5,$D2D2A5A5,$D3D3A5A5,$D4D4A5A5,$D5D5A5A5,$D6D6A5A5
            dc.l    $A1A15A5B,$A2A25A5B,$A3A35A5B,$A5A55A5B,$A6A65A5B

; Call mode: per case a record of 128 bytes at B_CASES:
;   0    15 longs: d0-d7, a0-a6 loaded before the call (the inputs; JS puts a
;        pattern in the other registers)
;   60   15 longs: d0-d7, a0-a6 after the call
;   120  long: the bench's sp before the call; 124: sp after it
; The function may change any register, so the bench keeps its state in the
; header. Dry run: the same loop calling a bare rts.
B_CUR       equ 12              ; long  the current record
B_LEFT      equ 16              ; word  records left - 1
B_TMP       equ 20              ; long
B_A6OUT     equ 24              ; long
B_CIA       equ 28              ; 2 words: CIA-B timer B, timer A at the end of the batch
                                ; (counted down from $FFFF:$FFFF at its start, E clock = 5
                                ; colour clocks): JS uses it to count the frames a batch took
B_BEAM      equ 32              ; 2 longs: VPOSR:VHPOSR at the batch's start and end (the
                                ; host's own, around the hook, are overwritten when a long
                                ; batch makes it run again for a missed vertical blank)
CIAB        equ $bfd000

.call:      btst    #0,d5
            beq.s   .cgo
            lea     .nop(pc),a2
            move.l  a2,B_TARGET(a5)
.cgo:       move.w  d6,B_LEFT(a5)
            lea     CIAB,a0             ; timer A counts the E clock, timer B its underflows
            move.b  #0,$e00(a0)         ; CRA, CRB: stop
            move.b  #0,$f00(a0)
            move.b  #$ff,$400(a0)       ; latches $FFFF
            move.b  #$ff,$500(a0)
            move.b  #$ff,$600(a0)
            move.b  #$ff,$700(a0)
            move.b  #$51,$f00(a0)       ; TB: start, load, count TA underflows
            move.b  #$11,$e00(a0)       ; TA: start, load, E clock, continuous
            lea     B_BEAM(a5),a1
            bsr     .beam
.cnext:     move.l  a3,BDATA+B_CUR
            move.l  sp,120(a3)
            movem.l (a3),d0-d7/a0-a6
            pea     .cret(pc)
            move.l  BDATA+B_TARGET,-(sp)
            rts
.cret:      move.l  sp,BDATA+B_TMP
            move.l  a6,BDATA+B_A6OUT
            move.l  BDATA+B_CUR,a6
            movem.l d0-d7/a0-a5,60(a6)
            move.l  BDATA+B_A6OUT,116(a6)
            move.l  BDATA+B_TMP,124(a6)
            move.l  120(a6),sp          ; the bench's stack, even if the function broke it
            lea     128(a6),a3
            lea     BDATA,a5
            subq.w  #1,B_LEFT(a5)
            bpl.s   .cnext
            lea     CIAB,a0
.cia:       moveq   #0,d0
            move.b  $700(a0),d0         ; TB high, low
            lsl.w   #8,d0
            move.b  $600(a0),d0
            moveq   #0,d1
            move.b  $500(a0),d1         ; TA high, low
            lsl.w   #8,d1
            move.b  $400(a0),d1
            cmp.b   $600(a0),d0         ; TB moved meanwhile: read again
            bne.s   .cia
            move.w  d0,B_CIA(a5)
            move.w  d1,B_CIA+2(a5)
            lea     B_BEAM+4(a5),a1
            bsr     .beam
            bra     .end
.beam:      move.l  $dff004,d0          ; VPOSR:VHPOSR; again if the line's high bit moved
            move.w  $dff004,d1
            swap    d0
            cmp.w   d0,d1
            bne.s   .beam
            swap    d0
            move.l  d0,(a1)
            rts
.nop:       rts

; per function: its asm level, its C level (0 = none; JS never asks for it)
.funcs:     dc.w    tween_num-.funcs,tween_num_c-.funcs
            dc.w    tween_col-.funcs,0
            dc.w    tween_col_tab-.funcs,0
            dc.w    tween_col_bk-.funcs,0
            dc.w    tween_col_nd-.funcs,0
            dc.w    mem_fill-.funcs,0
            dc.w    mem_fill_mv-.funcs,0
            dc.w    mem_fill_bt-.funcs,0
            dc.w    mem_fill_btgo-.funcs,0
            dc.w    mem_copy-.funcs,0
            dc.w    mem_copy_mv-.funcs,0
            dc.w    mem_copy_bt-.funcs,0
            dc.w    mem_copy_btgo-.funcs,0
            dc.w    rand16-.funcs,0
            dc.w    c2p_ex-.funcs,0
            dc.w    c2p_mg-.funcs,0
            dc.w    c2p_bt-.funcs,0
            dc.w    c2p_btgo-.funcs,0

            include "tween.s"
            include "tween_var.s"
            include "lib/mem.s"
            include "lib/rand.s"
            include "lib/c2p.s"
            include "tween_num_c.s"
