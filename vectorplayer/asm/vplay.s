; ---------------------------------------------------------------------------
; vplay: vector mask player (ASCO vectorplayer, track 1)
;
; Plays a VPL2 line-list stream (vectorplayer/tools, tests/mask-fill/vpl.ts) on
; the real 68000 + OCS: every frame is cleared, its outline edges drawn (one
; pixel per row, XOR) and the shape filled by the blitter, into a ring of
; 320x180 one-plane slots. The main loop renders ahead as far as the ring
; allows; the vertical blank shows the next finished slot every HOLD frames.
;
; Pipeline (playing): while the blitter fills frame k in its slot, the CPU
; prepares frame k+1 in the next slot: clear (blitter, first), prepass (lists),
; dots and CPU edges. Then the CPU feeds frame k+1's lines. Frame k's fill is
; started by the blitter interrupt the moment the clear is done. When the ring
; is full the fill runs while the CPU idles; the vertical blank marks it ready. Single frames (command 2)
; use the plain serial order (render_core).
;
; Edges: the blitter draws long ones. Edges of CPUMAX rows or fewer go to the
; CPU: 1 row = a "dot" (one eor), more rows = a y-major CPU edge (exact
; Bresenham, the same pixels the blitter would draw). x-major edges of more
; than one row always go to the blitter. CPUMAX 0 = blitter only.
;
; Loaded by the page at CODE ($060000). JS sets ST_HOOK to it; on the first
; call (inside the host's vertical blank) the player takes the machine over:
; own stack, own level 3 handler, own main loop. JS then only talks through
; the control block VCTL (commands in, counters and timings out).
;
; Assembled with vasm: vasmm68k_mot -quiet -Fbin -m68000 -o vplay.bin vplay.s
; ---------------------------------------------------------------------------

            org     $060000

CUSTOM      equ     $dff000
DMACONR     equ     $002
VPOSR       equ     $004
VHPOSR      equ     $006
INTENAR     equ     $01c
INTREQR     equ     $01e
BLTCON0     equ     $040
BLTAFWM     equ     $044
BLTCPTH     equ     $048
BLTCPTL     equ     $04a
BLTAPTH     equ     $050
BLTAPTL     equ     $052
BLTDPTH     equ     $054
BLTDPTL     equ     $056
BLTSIZE     equ     $058
BLTCMOD     equ     $060
BLTBMOD     equ     $062
BLTAMOD     equ     $064
BLTDMOD     equ     $066
BLTBDAT     equ     $072
COP1LCH     equ     $080
COPJMP1     equ     $088
DIWSTRT     equ     $08e
DIWSTOP     equ     $090
DDFSTRT     equ     $092
DDFSTOP     equ     $094
DMACON      equ     $096
INTENA      equ     $09a
INTREQ      equ     $09c
BPL1PTH     equ     $0e0
BPL1PTL     equ     $0e2
BPLCON0     equ     $100
BPLCON1     equ     $102
BPLCON2     equ     $104
BPL1MOD     equ     $108
COLOR00     equ     $180
COLOR01     equ     $182

; host status block (amigo/host/host.s)
STATUS      equ     $07f800
ST_FRAME    equ     4
ST_HOOK     equ     22

; memory (all chip RAM below 512 KB except the data)
SLOTBASE    equ     $030000         ; ring slots, 16 x 7200 bytes max
SLOTBYTES   equ     40*180
ROWS        equ     180
BLTFULL     equ     (ROWS<<6)!20    ; BLTSIZE of a whole slot: 180 rows x 20 words
VCTL        equ     $064000         ; control block shared with JS
BLITLIST    equ     $06a000         ; per frame: blitter lines, 14 bytes each
CPULIST     equ     $070000         ; per frame: CPU edges, 14 bytes each
DOTLIST     equ     $074000         ; per frame: dots, 4 bytes each
RTAB        equ     $075800         ; per row y (4 bytes): y * 40, 65536 / (2 y) + 1 (for the steps of flat lines)
XTAB        equ     $076000         ; per x (8 bytes): BLTCON0, word offset, mask, byte offset
STACKTOP    equ     $07e000

; control block (JS writes the J fields, the player the P fields)
VC_MAGIC    equ     0       ; l P  'VPLY' when running
VC_CMD      equ     4       ; w J  1 start, 2 render frame VC_ARG into slot 0 and halt, 3 halt; cleared when taken
VC_STATE    equ     6       ; w P  0 halted, 1 playing, 3 single frame done, $ff bad data
VC_SLOTS    equ     8       ; w J  ring slots (2..16)
VC_CPUMAX   equ     10      ; w J  edges of this many rows or fewer go to the CPU (0 = blitter only)
VC_ARG      equ     12      ; w J  frame for command 2
VC_DATA     equ     14      ; l J  address of the VPL1 stream
VC_PLAYING  equ     18      ; w P  the vertical blank shows frames
VC_HOLD     equ     20      ; w P  vertical blanks per frame (from the stream)
VC_FRAMES   equ     22      ; w P  frames in the stream
VC_TICK     equ     24      ; w P  vertical blanks to the next frame
VC_SSLOT    equ     26      ; w P  slot on screen
VC_RSLOT    equ     28      ; w P  slot being rendered
VC_SHOWF    equ     30      ; w P  stream index of the frame on screen
VC_SHOWN    equ     32      ; l P  frames shown - 1 (-1 before the first)
VC_RENDERED equ     36      ; l P  frames rendered (finished)
VC_DROPS    equ     40      ; l P  frame ticks where the next frame was not ready
VC_PSTART   equ     44      ; l P  VC_DROPS when the current pass started
VC_PDROPS   equ     48      ; l P  drops in the last full pass
VC_PASSES   equ     52      ; w P  full passes shown
VC_DFRAME   equ     54      ; w P  next stream frame to render
VC_DPTR     equ     56      ; l P  its address
VC_VB       equ     60      ; l P  vertical blanks
VC_LINEBASE equ     64      ; l P  313 x vertical blanks (the clock: + beam line)
VC_DONE     equ     68      ; w P  command 2: the frame rendered
VC_LAST     equ     70      ; w P  command 2: its busy lines
VC_SLOTSL   equ     72      ; l P  ring slots as a long
VC_BEND     equ     76      ; l P  end of this frame's lists
VC_CEND     equ     80      ; l P
VC_DEND     equ     84      ; l P
VC_RPASSES  equ     88      ; w P  full passes rendered
VC_T        equ     92      ; 7 l P  clock at the phase borders of the last frame
VC_PH       equ     120     ; 6 l P  phase line sums of the current pass (see step)
VC_LPH      equ     144     ; 6 l P  the same for the last full pass
VC_SLOTTAB  equ     168     ; 16 l P slot addresses
VC_PEND     equ     232     ; w P  a frame has its lines and waits for its fill
VC_FWANT    equ     234     ; w P  that fill is not started yet (set with VC_PEND, cleared by startfill)
VC_PSLOT    equ     236     ; l P  its slot
VC_PIDX     equ     240     ; w P  its stream index x 2
VC_IDLE     equ     242     ; w P  the main loop waits in stop (the vertical blank may finish the pending frame)
VC_FBOX     equ     244     ; 4 b P  box of the frame being prepared: first word, last word, first row, last row
VC_PBOX     equ     248     ; 4 b P  box of the pending frame (its fill)
VC_SLOTBOX  equ     256     ; 16 x 4 b P  per slot: the box its content covers (cleared before reuse)
VC_TIMES    equ     512     ; w P  per stream frame: busy lines of its last render

; ---------------------------------------------------------------------------
; Entry: called by the host's level 3 handler (ST_HOOK). Never returns.
; ---------------------------------------------------------------------------
vp_entry:   move.w  #$2700,sr
            lea     STACKTOP,sp
            lea     CUSTOM,a6
            lea     VCTL,a5
            clr.l   STATUS+ST_HOOK
            move.w  #$7fff,INTENA(a6)
            move.w  #$7fff,INTREQ(a6)
            move.w  #$7fff,INTREQ(a6)
            lea     level3(pc),a0
            move.l  a0,$6c.w
            bsr     waitblit

            ; row table: y * 40 and the reciprocals 65536 / (2 y) + 1
            lea     RTAB,a0
            moveq   #0,d0
            moveq   #0,d2
            move.w  #ROWS-1,d1
.rt:        move.w  d0,(a0)+
            moveq   #0,d3
            tst.w   d2
            beq.s   .r0
            move.l  #65536,d3
            move.w  d2,d4
            add.w   d4,d4
            divu    d4,d3
            addq.w  #1,d3
.r0:        move.w  d3,(a0)+
            add.w   #40,d0
            addq.w  #1,d2
            dbf     d1,.rt
            ; x table: BLTCON0 ((x & 15) << 12 + $0b4a), word offset, mask, byte offset
            lea     XTAB,a0
            moveq   #0,d0
.xt:        move.w  d0,d1
            and.w   #15,d1
            ror.w   #4,d1
            or.w    #$0b4a,d1
            move.w  d1,(a0)+
            move.w  d0,d1
            lsr.w   #4,d1
            add.w   d1,d1
            move.w  d1,(a0)+
            moveq   #7,d1
            and.w   d0,d1
            move.w  #$80,d2
            lsr.b   d1,d2
            move.w  d2,(a0)+
            move.w  d0,d1
            lsr.w   #3,d1
            move.w  d1,(a0)+
            addq.w  #1,d0
            cmp.w   #320,d0
            blo.s   .xt

            ; display: one plane, 320x180 at the same screen place as the god-mode page
            move.w  #$7fff,DMACON(a6)
            move.w  #$0200,BPLCON0(a6)
            move.w  #0,BPLCON1(a6)
            move.w  #0,BPLCON2(a6)
            move.w  #0,BPL1MOD(a6)
            move.w  #$5281,DIWSTRT(a6)      ; line $2c + 38
            move.w  #$06c1,DIWSTOP(a6)      ; line $2c + 218 ($106)
            move.w  #$0038,DDFSTRT(a6)
            move.w  #$00d0,DDFSTOP(a6)
            move.w  #$0012,COLOR00(a6)
            move.w  #$0fb5,COLOR01(a6)
            move.l  #-1,BLTAFWM(a6)         ; first and last word masks
            move.w  #$0200,cop_con0+2
            lea     cop(pc),a0
            move.l  a0,COP1LCH(a6)
            move.w  d0,COPJMP1(a6)
            move.w  #$83c0,DMACON(a6)       ; DMA, bitplanes, copper, blitter

            clr.w   VC_PLAYING(a5)
            clr.w   VC_STATE(a5)
            clr.l   VC_VB(a5)
            clr.l   VC_LINEBASE(a5)
            move.l  #$56504c59,VC_MAGIC(a5) ; 'VPLY'
            move.w  #$c020,INTENA(a6)       ; master + vertical blank
            move.w  #$2000,sr

; ---------------------------------------------------------------------------
; Main loop: commands, then work while a ring slot is free
; ---------------------------------------------------------------------------
main:       move.w  VC_CMD(a5),d0
            bne.s   .cmd
            cmp.w   #1,VC_STATE(a5)
            bne.s   .idle
            bsr     step
            tst.w   d0
            bne.s   main
.idle:      move.w  #1,VC_IDLE(a5)
            stop    #$2000                  ; until the next vertical blank
            clr.w   VC_IDLE(a5)
            bra.s   main
.cmd:       clr.w   VC_CMD(a5)
            move.w  #$0040,INTENA(a6)       ; no blitter interrupt outside a step
            cmp.w   #1,d0
            bne.s   .c2
            bsr     start
            bra.s   main
.c2:        cmp.w   #2,d0
            bne.s   .c3
            bsr     single
            bra.s   main
.c3:        clr.w   VC_PLAYING(a5)
            bsr     waitblit
            clr.w   VC_PEND(a5)
            clr.w   VC_FWANT(a5)
            clr.w   VC_STATE(a5)
            bra.s   main

; checks the stream header and patches CPUMAX; Z clear = bad data
header:     move.l  VC_DATA(a5),a0
            cmp.l   #$56504c32,(a0)         ; 'VPL2'
            bne.s   .bad
            move.w  4(a0),VC_FRAMES(a5)
            beq.s   .bad
            move.w  6(a0),VC_HOLD(a5)
            move.w  VC_CPUMAX(a5),cpumaxp+2 ; self-modifying: the classify compare
            moveq   #0,d0                   ; Z set: good
            rts
.bad:       move.w  #$ff,VC_STATE(a5)
            moveq   #1,d0                   ; Z clear
            rts

; command 1: (re)start playing from frame 0
start:      clr.w   VC_PLAYING(a5)
            bsr     waitblit
            clr.w   VC_PEND(a5)
            clr.w   VC_FWANT(a5)
            bsr     header
            bne     .out
            move.l  VC_DATA(a5),a0
            addq.l  #8,a0
            move.l  a0,VC_DPTR(a5)
            clr.w   VC_DFRAME(a5)
            move.w  VC_SLOTS(a5),d0
            cmp.w   #2,d0
            bhs.s   .s1
            moveq   #2,d0
.s1:        cmp.w   #16,d0
            bls.s   .s2
            moveq   #16,d0
.s2:        move.w  d0,VC_SLOTS(a5)
            ext.l   d0
            move.l  d0,VC_SLOTSL(a5)
            lea     VC_SLOTTAB(a5),a0       ; slot addresses
            move.l  #SLOTBASE,d1
            subq.w  #1,d0
            move.w  d0,VC_SSLOT(a5)         ; the screen "shows" the last slot before the first frame
.s3:        move.l  d1,d2                   ; no slot crosses a 64 KB page: the line
            add.l   #SLOTBYTES-1,d2         ; pointers' high words stay put for a frame
            swap    d2
            move.l  d1,d3
            swap    d3
            cmp.w   d3,d2
            beq.s   .s5
            clr.w   d1
            add.l   #$10000,d1
.s5:        move.l  d1,(a0)+
            add.l   #SLOTBYTES,d1
            dbf     d0,.s3
            clr.w   VC_RSLOT(a5)
            move.w  #-1,VC_SHOWF(a5)
            move.l  #-1,VC_SHOWN(a5)
            clr.l   VC_RENDERED(a5)
            clr.l   VC_DROPS(a5)
            clr.l   VC_PSTART(a5)
            clr.l   VC_PDROPS(a5)
            clr.w   VC_PASSES(a5)
            clr.w   VC_RPASSES(a5)
            move.w  #1,VC_TICK(a5)
            lea     VC_PH(a5),a0
            moveq   #11,d0
.s4:        clr.l   (a0)+                   ; VC_PH and VC_LPH
            dbf     d0,.s4
            lea     VC_SLOTBOX(a5),a0       ; every slot: clear it all at its first use
            moveq   #15,d0
.s6:        move.l  #$001300b3,(a0)+        ; words 0..19, rows 0..179
            dbf     d0,.s6
            move.w  #$0200,cop_con0+2       ; blank until the first frame
            move.w  #1,VC_STATE(a5)
.out:       rts

; command 2: render one frame (VC_ARG) into slot 0, show it, halt
single:     clr.w   VC_PLAYING(a5)
            bsr     waitblit
            clr.w   VC_PEND(a5)
            clr.w   VC_FWANT(a5)
            bsr     header
            bne     .out
            move.l  VC_DATA(a5),a4
            addq.l  #8,a4
            move.w  VC_ARG(a5),d7
            bra.s   .sn
.skip:      addq.l  #4,a4                   ; box
            move.w  (a4)+,d0                ; rings
            bra.s   .rn
.r:         move.w  (a4)+,d1                ; vertices
            lsl.w   #2,d1
            add.w   d1,a4
.rn:        dbf     d0,.r
.sn:        dbf     d7,.skip
            lea     SLOTBASE,a3
            bsr     render_core
            move.l  VC_T+20(a5),d0
            sub.l   VC_T(a5),d0
            move.w  d0,VC_LAST(a5)
            move.l  a3,d0
            move.w  d0,cop_ptl+2
            swap    d0
            move.w  d0,cop_pth+2
            move.w  #$1200,cop_con0+2
            move.w  VC_ARG(a5),VC_DONE(a5)
            move.w  #3,VC_STATE(a5)
.out:       rts

; ---------------------------------------------------------------------------
; step: one frame of the pipeline. d0 = 0 when the ring is full (nothing to do).
; Phases (clock in VC_T, sums in VC_PH):
;   0 wait for the last lines, start the clear   3 dots and CPU edges
;   1 prepass (fill of the previous frame starts) 4 wait for that fill
;   2 wait to start that fill                     5 feed the blitter lines
; ---------------------------------------------------------------------------
step:       move.l  VC_RENDERED(a5),d0
            moveq   #0,d1
            move.w  VC_PEND(a5),d1
            add.l   d1,d0                   ; the frame to prepare
            sub.l   VC_SHOWN(a5),d0
            cmp.l   VC_SLOTSL(a5),d0
            blt.s   .go
            tst.w   VC_PEND(a5)             ; ring full: start the pending fill and idle
            beq.s   .full
            tst.w   VC_FWANT(a5)
            beq.s   .full                   ; already running: the vertical blank marks it ready
            bsr     waitblit                ; its lines
            bsr     startfill
.full:      move.w  #1,VC_PLAYING(a5)       ; (keep) playing
            moveq   #0,d0
            rts

.go:        bsr     now
            move.l  d0,VC_T(a5)
            move.w  VC_RSLOT(a5),d0
            lsl.w   #2,d0
            lea     VC_SLOTTAB(a5),a0
            move.l  (a0,d0.w),a3            ; this frame's slot
            bsr     waitblit                ; the previous frame's lines
            move.w  VC_RSLOT(a5),d0
            lsl.w   #2,d0
            lea     VC_SLOTBOX(a5),a0
            add.w   d0,a0
            bsr     clearbox                ; only the box this slot's old frame covers
            beq.s   .noclr
            tst.w   VC_FWANT(a5)
            beq.s   .nf
            move.w  #$0040,INTREQ(a6)       ; a fill waits: the blitter interrupt
            move.w  #$8040,INTENA(a6)       ; starts it when the clear is done
            bra.s   .nf
.noclr:     tst.w   VC_FWANT(a5)            ; nothing to clear: the blitter is free now
            beq.s   .nf
            bsr     startfill
.nf:        bsr     now
            move.l  d0,VC_T+4(a5)
            move.l  VC_DPTR(a5),a4
            bsr     prepass
            bsr     now
            move.l  d0,VC_T+8(a5)
            tst.w   VC_PEND(a5)
            beq.s   .nop
.wf:        tst.w   VC_FWANT(a5)            ; until the interrupt has started the fill:
            bne.s   .wf                     ; then the clear is done
            bra.s   .t3
.nop:       bsr     waitblit                ; no fill: wait for the clear itself
.t3:        bsr     now
            move.l  d0,VC_T+12(a5)
            bsr     dots                    ; the blitter fills the other slot meanwhile
            bsr     cpuedges
            bsr     now
            move.l  d0,VC_T+16(a5)
            bsr     waitblit                ; the fill
            tst.w   VC_PEND(a5)
            beq.s   .t5
            addq.l  #1,VC_RENDERED(a5)      ; the previous frame is ready
.t5:        bsr     now
            move.l  d0,VC_T+20(a5)
            move.w  #40,BLTCMOD(a6)         ; line constants
            move.w  #40,BLTDMOD(a6)
            move.l  #$ffff8000,BLTBDAT(a6)  ; BLTBDAT = $ffff, BLTADAT = $8000
            move.w  #0,BLTAPTH(a6)
            bsr     feed                    ; the last lines run on into the next step
            bsr     now
            move.l  d0,VC_T+24(a5)
            move.l  a3,VC_PSLOT(a5)
            move.l  VC_FBOX(a5),VC_PBOX(a5) ; its fill covers its box
            move.w  VC_RSLOT(a5),d0
            lsl.w   #2,d0
            lea     VC_SLOTBOX(a5),a0
            move.l  VC_FBOX(a5),(a0,d0.w)   ; and the slot is dirty there from now on
            move.w  #1,VC_PEND(a5)          ; this frame waits for its fill
            move.w  #1,VC_FWANT(a5)         ; not started yet
            move.w  VC_DFRAME(a5),d7
            add.w   d7,d7
            move.w  d7,VC_PIDX(a5)
            move.l  VC_T+24(a5),d0          ; this frame's time
            sub.l   VC_T(a5),d0
            lea     VC_TIMES(a5),a0
            move.w  d0,(a0,d7.w)
            lea     VC_T(a5),a0             ; phase sums
            lea     VC_PH(a5),a1
            moveq   #5,d1
.ph:        move.l  4(a0),d0
            sub.l   (a0)+,d0
            add.l   d0,(a1)+
            dbf     d1,.ph
            addq.w  #1,VC_DFRAME(a5)
            move.w  VC_DFRAME(a5),d0
            cmp.w   VC_FRAMES(a5),d0
            blo.s   .same
            lea     VC_PH(a5),a0            ; a full pass prepared
            lea     VC_LPH(a5),a1
            moveq   #5,d1
.lp:        move.l  (a0),(a1)+
            clr.l   (a0)+
            dbf     d1,.lp
            addq.w  #1,VC_RPASSES(a5)
            clr.w   VC_DFRAME(a5)
            move.l  VC_DATA(a5),a4
            addq.l  #8,a4
.same:      move.l  a4,VC_DPTR(a5)
            move.w  VC_RSLOT(a5),d0
            addq.w  #1,d0
            cmp.w   VC_SLOTS(a5),d0
            blo.s   .ns
            moveq   #0,d0
.ns:        move.w  d0,VC_RSLOT(a5)
            moveq   #1,d0
            rts

; starts the fill of the pending frame: its box (VC_PBOX) in its slot (VC_PSLOT).
; An empty box starts nothing. Keeps all registers (called from level 3 too).
startfill:  movem.l d0-d2/a0-a1,-(sp)
            lea     VCTL+VC_PBOX,a0
            clr.w   VCTL+VC_FWANT
            moveq   #0,d0
            moveq   #0,d1
            move.b  2(a0),d0                ; first row
            move.b  3(a0),d1                ; last row
            sub.w   d0,d1                   ; rows - 1
            bmi.s   .none                   ; empty frame: nothing to fill
            moveq   #0,d0
            move.b  3(a0),d0
            mulu    #40,d0
            moveq   #0,d2
            move.b  1(a0),d2                ; last word
            add.w   d2,d0
            add.w   d2,d0                   ; descending: start at the box's last word
            move.l  VCTL+VC_PSLOT,a1
            add.l   d0,a1
            moveq   #0,d0
            move.b  (a0),d0                 ; first word
            sub.w   d0,d2
            addq.w  #1,d2                   ; words per row
            addq.w  #1,d1                   ; rows
            lsl.w   #6,d1
            or.w    d2,d1                   ; BLTSIZE
            add.w   d2,d2
            neg.w   d2
            add.w   #40,d2                  ; modulo: 40 - 2 x words
            lea     CUSTOM,a0
            move.l  #$09f00012,BLTCON0(a0)  ; fill: A to D, descending, exclusive fill
            move.w  d2,BLTAMOD(a0)
            move.w  d2,BLTDMOD(a0)
            move.l  a1,BLTAPTH(a0)
            move.l  a1,BLTDPTH(a0)
            move.w  d1,BLTSIZE(a0)
.none:      movem.l (sp)+,d0-d2/a0-a1
            rts

; clears a box (a0 -> first word, last word, first row, last row) of the slot at a3.
; Z set: the box is empty, nothing started. Uses d0-d2, a1.
clearbox:   moveq   #0,d0
            moveq   #0,d1
            move.b  2(a0),d0                ; first row
            move.b  3(a0),d1                ; last row
            sub.w   d0,d1                   ; rows - 1
            bmi.s   .none
            mulu    #40,d0
            moveq   #0,d2
            move.b  (a0),d2                 ; first word
            add.w   d2,d0
            add.w   d2,d0
            lea     (a3,d0.w),a1            ; the box's first word
            moveq   #0,d0
            move.b  1(a0),d0
            sub.w   d2,d0
            addq.w  #1,d0                   ; words per row
            addq.w  #1,d1                   ; rows
            lsl.w   #6,d1
            or.w    d0,d1                   ; BLTSIZE
            add.w   d0,d0
            neg.w   d0
            add.w   #40,d0                  ; modulo: 40 - 2 x words
            move.l  #$01000000,BLTCON0(a6)  ; D only, minterm 0
            move.w  d0,BLTDMOD(a6)
            move.l  a1,BLTDPTH(a6)
            move.w  d1,BLTSIZE(a6)
            moveq   #1,d0                   ; Z clear: started
            rts
.none:      moveq   #0,d0                   ; Z set
            rts

; ---------------------------------------------------------------------------
; render_core: the serial order, for single frames. a4 = frame data (advanced
; to the next frame), a3 = slot. Clock: VC_T+0 start, VC_T+20 end.
; ---------------------------------------------------------------------------
render_core:
            bsr     now
            move.l  d0,VC_T(a5)
            bsr     waitblit
            move.l  #$01000000,BLTCON0(a6)  ; clear: D only, minterm 0
            move.w  #0,BLTDMOD(a6)
            move.l  a3,BLTDPTH(a6)
            move.w  #BLTFULL,BLTSIZE(a6)
            bsr     prepass                 ; while the blitter clears
            bsr     waitblit
            bsr     dots
            bsr     cpuedges
            move.w  #40,BLTCMOD(a6)         ; line constants
            move.w  #40,BLTDMOD(a6)
            move.l  #$ffff8000,BLTBDAT(a6)  ; BLTBDAT = $ffff, BLTADAT = $8000
            move.w  #0,BLTAPTH(a6)
            bsr     feed
            bsr     waitblit
            move.l  a3,VC_PSLOT(a5)
            move.l  VC_FBOX(a5),VC_PBOX(a5) ; fill the frame's box only
            bsr     startfill
            bsr     waitblit
            bsr     now
            move.l  d0,VC_T+20(a5)
            rts

; ---------------------------------------------------------------------------
; prepass: classifies every edge of the frame at a4 and writes the lists.
;   blitter line (14 bytes): BLTCON0:BLTCON1, BLTBMOD:BLTAMOD, pointer low word, BLTSIZE, BLTAPTL
;   CPU edge (14 bytes):     byte offset, mask, rows - 1, 2|dx|, 2dy, dx
;   dot (4 bytes):           byte offset, mask
; Vertices are read as longs (x:y). An edge covers its rows y1 .. y2 - 1 (top
; to bottom; a shared vertex row is drawn once, a peak twice, which cancels).
; The code is laid out so the common paths fall through or branch short.
; In: a3 = slot. Uses all registers; a5/a6 are restored.
; ---------------------------------------------------------------------------
prepass:    move.l  (a4)+,VC_FBOX(a5)       ; the frame's box (first word, last word, first row, last row)
            movem.l a5-a6,-(sp)
            lea     RTAB,a2
            lea     XTAB,a5
            lea     BLITLIST,a0
            lea     CPULIST,a1
            lea     DOTLIST,a6
            move.w  (a4)+,d7                ; rings
            bra     .rnext
.ring:      move.w  d7,-(sp)
            moveq   #0,d6
            move.w  (a4)+,d6                ; vertices (2 or more)
            move.l  (a4)+,d0                ; previous vertex = the first
            move.l  d0,-(sp)                ; kept for the closing edge
            subq.w  #2,d6                   ; dbf count of the edges between listed vertices
            bra.s   .edge

.cpu:       cmp.w   #1,d5                   ; short edge: one row = a dot
            bne     .cedge
            move.l  4(a5,d1.w),d1           ; mask : byte offset of x
            add.w   d1,d3
            swap    d1
            move.w  d3,(a6)+
            move.w  d1,(a6)+
.skip:      move.l  d2,d0                   ; this vertex is the next edge's start
            dbf     d6,.edge
            tst.l   d6
            bmi     .rdone                  ; the closing edge is done too
            move.l  (sp)+,d2                ; closing edge, back to the first vertex
            move.l  #$80000000,d6           ; one more body, then out (dbf leaves the high word)
            bra.s   .body
.up:        neg.w   d5                      ; going up: top = this vertex
            move.l  d0,d4
            sub.l   d2,d4
            swap    d4                      ; dx (to the bottom end)
            move.w  d2,d3
            add.w   d3,d3
            add.w   d3,d3
            move.w  (a2,d3.w),d3            ; top y * 40
            move.l  d2,d1
            swap    d1
            lsl.w   #3,d1                   ; top x * 8: XTAB index
            bra.s   .cls
.edge:      move.l  (a4)+,d2                ; this vertex
.body:      move.w  d2,d5
            sub.w   d0,d5                   ; dy
            beq.s   .skip                   ; horizontal: adds nothing to a fill
            bmi.s   .up
            move.l  d2,d4                   ; going down: top = previous vertex
            sub.l   d0,d4
            swap    d4
            move.w  d0,d3
            add.w   d3,d3
            add.w   d3,d3
            move.w  (a2,d3.w),d3
            move.l  d0,d1
            swap    d1
            lsl.w   #3,d1
cpumaxp     equ     *                       ; (an equ keeps the local label scope)
.cls:       cmp.w   #$7fff,d5               ; patched: dy <= CPUMAX goes to the CPU
            bls.s   .cpu

.blit:      move.l  (a5,d1.w),d7            ; BLTCON0 : word offset of x
            add.w   d7,d3                   ; word offset of the top pixel
            add.w   a3,d3                   ; + the slot: the pointer's low word
            tst.w   d4
            bmi.s   .bl
            cmp.w   d5,d4
            bhs.s   .bxr
            move.w  #$0003,d7               ; y-major, right (BLTCON1: SING, LINE)
            move.w  d5,d1                   ; steps = dy; major = dy (d5), minor = |dx| (d4)
            bra.s   .bset
.bxr:       move.w  #$0013,d7               ; x-major, right
            bra.s   .bxm
.bl:        neg.w   d4
            cmp.w   d5,d4
            bhs.s   .bxl
            move.w  #$000b,d7               ; y-major, left
            move.w  d5,d1
            bra.s   .bset
.bxl:       move.w  #$0017,d7               ; x-major, left
.bxm:       exg     d4,d5                   ; minor = dy (d4), major = |dx| (d5)
            move.w  d4,d1
            add.w   d1,d1                   ; 2 minor
            cmp.w   d1,d5
            blo.s   .bnd
            add.w   d1,d1                   ; minor * 4: RTAB index
            move.w  2(a2,d1.w),d1           ; 65536 / (2 minor) + 1 (exact for major < 320)
            mulu    d5,d1
            swap    d1                      ; major / (2 minor)
            neg.w   d1
            add.w   d5,d1                   ; steps = major - major / (2 minor): stop before row y2
            bra.s   .bset
.bnd:       move.w  d5,d1                   ; major < 2 minor: steps = major
.bset:      add.w   d4,d4
            add.w   d4,d4                   ; 4 minor = BLTBMOD
            add.w   d5,d5                   ; 2 major
            move.w  d4,d0
            sub.w   d5,d0                   ; err0 = 4 minor - 2 major
            bpl.s   .bns
            or.w    #$0040,d7               ; SIGN
.bns:       move.l  d7,(a0)+                ; BLTCON0:BLTCON1
            move.w  d0,d7
            sub.w   d5,d7                   ; 4 minor - 4 major = BLTAMOD
            swap    d4
            move.w  d7,d4
            move.l  d4,(a0)+                ; BLTBMOD:BLTAMOD
            move.w  d3,(a0)+                ; BLTCPTL = BLTDPTL
            lsl.w   #6,d1
            addq.w  #2,d1
            move.w  d1,(a0)+                ; BLTSIZE: steps x 2 words
            move.w  d0,(a0)+                ; BLTAPTL: err0
            bra     .skip

.cedge:     move.w  d4,d7                   ; more than one row
            bpl.s   .cpos
            neg.w   d7
.cpos:      cmp.w   d5,d7
            bhs     .blit                   ; x-major: the blitter
            move.l  4(a5,d1.w),d1           ; y-major CPU edge: mask : byte offset of x
            add.w   d1,d3
            swap    d1
            move.w  d3,(a1)+                ; byte offset of the top pixel
            move.w  d1,(a1)+                ; its mask
            move.w  d5,d0
            subq.w  #1,d0
            move.w  d0,(a1)+                ; rows - 1
            add.w   d7,d7
            move.w  d7,(a1)+                ; 2 |dx|
            add.w   d5,d5
            move.w  d5,(a1)+                ; 2 dy
            move.w  d4,(a1)+                ; dx: its sign is the direction
            bra     .skip

.rdone:     move.w  (sp)+,d7
.rnext:     dbf     d7,.ring
            move.l  a6,d0
            movem.l (sp)+,a5-a6
            move.l  a0,VC_BEND(a5)
            move.l  a1,VC_CEND(a5)
            move.l  d0,VC_DEND(a5)
            rts

; ---------------------------------------------------------------------------
; dots and CPU edges: eor into the slot (a3). The blitter is idle here, so
; nothing races the read-modify-writes.
; ---------------------------------------------------------------------------
dots:       lea     DOTLIST,a1
            move.l  VC_DEND(a5),a2
            bra.s   .test
.d:         move.w  (a1)+,d0
            move.w  (a1)+,d1
            eor.b   d1,(a3,d0.w)
.test:      cmp.l   a2,a1
            blo.s   .d
            rts

cpuedges:   lea     CPULIST,a1
            move.l  VC_CEND(a5),a2
.ce:        cmp.l   a2,a1
            bhs.s   .done
            move.w  (a1)+,d0
            lea     (a3,d0.w),a0            ; byte of the top pixel
            move.w  (a1)+,d7                ; mask
            move.w  (a1)+,d6                ; rows - 1
            move.w  (a1)+,d3                ; 2 |dx|
            move.w  (a1)+,d4                ; 2 dy
            move.w  d4,d2
            asr.w   #1,d2
            neg.w   d2                      ; e = -dy: step when e + 2|dx| >= 0
            tst.w   (a1)+
            bmi.s   .l
.r:         eor.b   d7,(a0)                 ; going right
            lea     40(a0),a0
            add.w   d3,d2
            bmi.s   .rn
            sub.w   d4,d2
            ror.b   #1,d7                   ; next pixel; carry: into the next byte
            bcc.s   .rn
            addq.w  #1,a0
.rn:        dbf     d6,.r
            bra.s   .ce
.l:         eor.b   d7,(a0)                 ; going left
            lea     40(a0),a0
            add.w   d3,d2
            bmi.s   .ln
            sub.w   d4,d2
            rol.b   #1,d7
            bcc.s   .ln
            subq.w  #1,a0
.ln:        dbf     d6,.l
            bra.s   .ce
.done:      rts

; ---------------------------------------------------------------------------
; feed: the blitter lines. The next line's registers are loaded while the
; blitter draws the current one.
; ---------------------------------------------------------------------------
feed:       lea     BLITLIST,a1
            move.l  VC_BEND(a5),a2
            cmp.l   a2,a1
            bhs.s   .done
            move.l  a3,d0
            swap    d0
            move.w  d0,BLTCPTH(a6)          ; the slot's 64 KB page, for every line
            move.w  d0,BLTDPTH(a6)
.f:         movem.l (a1)+,d0-d1             ; BLTCON0:BLTCON1, BLTBMOD:BLTAMOD
            move.w  (a1)+,d2                ; pointer low word
            move.l  (a1)+,d3                ; BLTSIZE:BLTAPTL
.w:         btst    #6,DMACONR(a6)          ; the previous line
            bne.s   .w
            move.l  d0,BLTCON0(a6)
            move.l  d1,BLTBMOD(a6)
            move.w  d2,BLTCPTL(a6)
            move.w  d2,BLTDPTL(a6)
            move.w  d3,BLTAPTL(a6)
            swap    d3
            move.w  d3,BLTSIZE(a6)          ; go
            cmp.l   a2,a1
            blo.s   .f
.done:      rts

waitblit:   btst    #6,DMACONR(a6)          ; first read: Agnus quirk
.w:         btst    #6,DMACONR(a6)
            bne.s   .w
            rts

; ---------------------------------------------------------------------------
; now: d0.l = the clock in beam lines (313 per vertical blank + beam line).
; Uses d1. Counts a vertical blank that is pending but not yet taken.
; ---------------------------------------------------------------------------
now:        move.w  sr,-(sp)
            or.w    #$0700,sr
.again:     move.w  VPOSR(a6),d1
            moveq   #0,d0
            move.b  VHPOSR(a6),d0           ; beam line bits 7..0
            cmp.w   VPOSR(a6),d1
            bne.s   .again                  ; bit 8 changed between the reads
            and.w   #1,d1
            lsl.w   #8,d1
            or.w    d1,d0                   ; beam line 0..312
            btst    #5,INTREQR+1(a6)        ; vertical blank pending?
            beq.s   .np
            cmp.w   #100,d0
            bhs.s   .np
            add.l   #313,d0                 ; it belongs to the new frame
.np:        add.l   VC_LINEBASE(a5),d0
            move.w  (sp)+,sr
            rts

; ---------------------------------------------------------------------------
; level 3: blitter done (starts a waiting fill) and vertical blank. Every
; HOLD blanks: show the next frame if it is ready (the copper sets the plane
; pointer at line 32), else count a drop.
; ---------------------------------------------------------------------------
level3:     movem.l d0-d2/a0/a5-a6,-(sp)
            lea     CUSTOM,a6
            lea     VCTL,a5
            move.w  INTREQR(a6),d2
            and.w   INTENAR(a6),d2          ; enabled sources only
            btst    #6,d2                   ; blitter done (the clear): start the waiting fill
            beq.s   .nb
            move.w  #$0040,INTENA(a6)
            move.w  #$0040,INTREQ(a6)
            move.w  #$0040,INTREQ(a6)
            tst.w   VC_FWANT(a5)
            beq.s   .nb
            bsr     startfill
.nb:        btst    #5,d2
            beq     .out
            move.w  #$0020,INTREQ(a6)
            move.w  #$0020,INTREQ(a6)
            add.l   #313,VC_LINEBASE(a5)
            addq.l  #1,VC_VB(a5)
            addq.l  #1,STATUS+ST_FRAME
            tst.w   VC_IDLE(a5)             ; main idles with a frame in its fill:
            beq.s   .nm                     ; ready once the blitter is done
            tst.w   VC_PEND(a5)
            beq.s   .nm
            tst.w   VC_FWANT(a5)
            bne.s   .nm
            btst    #6,DMACONR(a6)
            btst    #6,DMACONR(a6)
            bne.s   .nm
            clr.w   VC_PEND(a5)
            addq.l  #1,VC_RENDERED(a5)
.nm:
            tst.w   VC_PLAYING(a5)
            beq.s   .out
            subq.w  #1,VC_TICK(a5)
            bne     .out
            move.w  VC_HOLD(a5),VC_TICK(a5)
            move.l  VC_SHOWN(a5),d0
            addq.l  #1,d0
            cmp.l   VC_RENDERED(a5),d0
            bhs.s   .late
            move.l  d0,VC_SHOWN(a5)
            move.w  VC_SSLOT(a5),d1
            addq.w  #1,d1
            cmp.w   VC_SLOTS(a5),d1
            blo.s   .s1
            moveq   #0,d1
.s1:        move.w  d1,VC_SSLOT(a5)
            lsl.w   #2,d1
            lea     VC_SLOTTAB(a5),a0
            move.l  (a0,d1.w),d1
            move.w  d1,cop_ptl+2
            swap    d1
            move.w  d1,cop_pth+2
            move.w  #$1200,cop_con0+2
            addq.w  #1,VC_SHOWF(a5)
            move.w  VC_SHOWF(a5),d1
            cmp.w   VC_FRAMES(a5),d1
            blo.s   .out
            clr.w   VC_SHOWF(a5)            ; a full pass shown
            move.l  VC_DROPS(a5),d1
            move.l  d1,d0
            sub.l   VC_PSTART(a5),d0
            move.l  d0,VC_PDROPS(a5)
            move.l  d1,VC_PSTART(a5)
            addq.w  #1,VC_PASSES(a5)
            bra.s   .out
.late:      addq.l  #1,VC_DROPS(a5)
.out:       movem.l (sp)+,d0-d2/a0/a5-a6
            rte

; ---------------------------------------------------------------------------
            cnop    0,4
cop:        dc.w    $2001,$fffe             ; wait for line 32: the plane pointer is patched by then
cop_con0:   dc.w    BPLCON0,$0200
cop_pth:    dc.w    BPL1PTH,0
cop_ptl:    dc.w    BPL1PTL,0
            dc.w    $ffff,$fffe
