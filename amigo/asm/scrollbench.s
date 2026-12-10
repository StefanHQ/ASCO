; ---------------------------------------------------------------------------
; Test runner for asm.scroll_frame (scroller.s): JS writes the parameters and
; the tables at SB, sets SB_GO; the host's frame hook calls this once per
; frame, which runs scroll_frame once, stores how many words it wrote and
; clears SB_GO. JS compares the words with scrollWords(scrollFrame(...)) and
; reads the cost from the host's hook timing (tests/checks/scroller-bench).
;
; Assembled with vasm: vasmm68k_mot -Fbin -m68000. JS loads it at BENCH ($070000).
; ---------------------------------------------------------------------------

SB          equ $071000
SB_GO       equ 0               ; word  1: run once (cleared when done)
SB_RUNS     equ 2               ; word  +1 per run
SB_LEN      equ 4               ; word  copper words written
SB_OUT      equ 6               ; long  where they go
SB_PAR      equ 16              ; the parameters (P_* in scroller.s)

sbench:     movem.l d0-d7/a0-a6,-(sp)
            lea     SB,a5
            tst.w   SB_GO(a5)
            beq.s   .out
            lea     SB_PAR(a5),a0
            move.l  SB_OUT(a5),a1
            move.l  a1,a2
            bsr     scroll_frame
            lea     SB,a5               ; (scroll_frame keeps it; the bench does not rely on that)
            move.l  a1,d0
            sub.l   a2,d0
            lsr.l   #1,d0
            move.w  d0,SB_LEN(a5)
            clr.w   SB_GO(a5)
            addq.w  #1,SB_RUNS(a5)
.out:       movem.l (sp)+,d0-d7/a0-a6
            rts

            include "scroller.s"
