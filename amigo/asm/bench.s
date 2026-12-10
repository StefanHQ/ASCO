; ---------------------------------------------------------------------------
; Amigo bench: runs one asm function over a batch of test cases, so JS can
; compare its results with the TS twin (amigo/src/bench.ts) and time it.
;
; Called by the host once per frame in vertical blank (ST_HOOK). JS writes the
; batch at BDATA and sets B_N; the bench runs it once, writes every result
; next to its case and clears B_N. With B_N = 0 it does nothing.
;
; Function under test: tween_num (tween.s, interface: amigo/decl/tween_num.json).
;
; Assembled with vasm: vasmm68k_mot -Fbin -m68000. JS loads it at BENCH ($070000).
; ---------------------------------------------------------------------------

BDATA       equ $071000

; batch header at BDATA (written by amigo/src/bench.ts)
B_N         equ 0               ; word  cases to run; cleared by the bench when done
B_FLAGS     equ 2               ; word  bit 0: dry run (the loop without the call, to time the overhead)
B_RUNS      equ 4               ; word  +1 for every batch run
B_EASE      equ 8               ; long  ease tables: 5 x 256 words, 0..256
B_CASES     equ 12              ; per case 3 words: track (offset from BDATA), t, result
; a track: word n, then n keys of word t, word value, word ease

bench:      movem.l d0-d7/a0-a6,-(sp)
            lea     BDATA,a5
            move.w  B_N(a5),d6
            beq.s   .out
            subq.w  #1,d6
            move.w  B_FLAGS(a5),d5
            move.l  B_EASE(a5),a4       ; a4 = ease tables
            lea     B_CASES(a5),a3
.next:      move.w  (a3)+,d0
            lea     0(a5,d0.w),a0       ; a0 = track
            move.w  (a3)+,d7            ; d7 = t
            btst    #0,d5
            bne.s   .dry
            bsr.s   tween_num
.dry:       move.w  d0,(a3)+            ; result
            dbf     d6,.next
            clr.w   B_N(a5)
            addq.w  #1,B_RUNS(a5)
.out:       movem.l (sp)+,d0-d7/a0-a6
            rts

            include "tween.s"
