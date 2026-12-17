; ---------------------------------------------------------------------------
; vplay: vector mask player (ASCO vectorplayer, track 1)
;
; Plays a VPL1 line-list stream (vectorplayer/tools, tests/mask-fill/vpl.ts) on
; the real 68000 + OCS: every frame is cleared, its outline edges drawn (one
; pixel per row, XOR) and the shape filled by the blitter, into a ring of
; 320x180 one-plane slots. The main loop renders ahead as far as the ring
; allows; the vertical blank shows the next finished slot every HOLD frames.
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
INTREQR     equ     $01e
BLTCON0     equ     $040
BLTAFWM     equ     $044
BLTCPTH     equ     $048
BLTAPTH     equ     $050
BLTAPTL     equ     $052
BLTDPTH     equ     $054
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
BLITLIST    equ     $06a000         ; per frame: blitter lines, 16 bytes each
CPULIST     equ     $070000         ; per frame: CPU edges, 14 bytes each
DOTLIST     equ     $074000         ; per frame: dots, 4 bytes each
ROWTAB      equ     $075800         ; 180 words: y * 40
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
VC_T        equ     92      ; 6 l P  clock at the phase borders of the last frame
VC_PH       equ     116     ; 5 l P  phase line sums of the current pass:
                            ;          prepass, clear wait, CPU dots + edges, lines, fill
VC_LPH      equ     136     ; 5 l P  the same for the last full pass
VC_SLOTTAB  equ     160     ; 16 l P slot addresses
VC_TIMES    equ     256     ; w P  per stream frame: busy lines of its last render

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

            ; row table: y * 40
            lea     ROWTAB,a0
            moveq   #0,d0
            move.w  #ROWS-1,d1
.rt:        move.w  d0,(a0)+
            add.w   #40,d0
            dbf     d1,.rt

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
; Main loop: commands, then render ahead while a slot is free
; ---------------------------------------------------------------------------
main:       move.w  VC_CMD(a5),d0
            bne.s   .cmd
            cmp.w   #1,VC_STATE(a5)
            bne.s   .idle
            move.l  VC_RENDERED(a5),d0
            sub.l   VC_SHOWN(a5),d0         ; frames ahead of the screen + 1
            cmp.l   VC_SLOTSL(a5),d0
            bge.s   .full
            bsr     render
            bra.s   main
.full:      move.w  #1,VC_PLAYING(a5)       ; the ring is full: (keep) playing
.idle:      stop    #$2000                  ; until the next vertical blank
            bra.s   main
.cmd:       clr.w   VC_CMD(a5)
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
            clr.w   VC_STATE(a5)
            bra.s   main

; checks the stream header and patches CPUMAX; Z clear = bad data
header:     move.l  VC_DATA(a5),a0
            cmp.l   #$56504c31,(a0)         ; 'VPL1'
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
.s3:        move.l  d1,(a0)+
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
            moveq   #9,d0
.s4:        clr.l   (a0)+                   ; VC_PH and VC_LPH
            dbf     d0,.s4
            move.w  #$0200,cop_con0+2       ; blank until the first frame
            move.w  #1,VC_STATE(a5)
.out:       rts

; command 2: render one frame (VC_ARG) into slot 0, show it, halt
single:     clr.w   VC_PLAYING(a5)
            bsr     waitblit
            bsr     header
            bne     .out
            move.l  VC_DATA(a5),a4
            addq.l  #8,a4
            move.w  VC_ARG(a5),d7
            bra.s   .sn
.skip:      move.w  (a4)+,d0                ; rings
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
; render: the next stream frame into the next ring slot, with bookkeeping
; ---------------------------------------------------------------------------
render:     move.w  VC_RSLOT(a5),d0
            lsl.w   #2,d0
            lea     VC_SLOTTAB(a5),a0
            move.l  (a0,d0.w),a3
            move.l  VC_DPTR(a5),a4
            move.w  VC_DFRAME(a5),-(sp)
            bsr     render_core
            move.w  (sp)+,d7
            move.l  VC_T+20(a5),d0          ; busy lines of this frame
            sub.l   VC_T(a5),d0
            add.w   d7,d7
            lea     VC_TIMES(a5),a0
            move.w  d0,(a0,d7.w)
            lea     VC_T(a5),a0             ; phase sums
            lea     VC_PH(a5),a1
            moveq   #4,d1
.ph:        move.l  4(a0),d0
            sub.l   (a0)+,d0
            add.l   d0,(a1)+
            dbf     d1,.ph
            addq.w  #1,VC_DFRAME(a5)
            move.w  VC_DFRAME(a5),d0
            cmp.w   VC_FRAMES(a5),d0
            blo.s   .same
            lea     VC_PH(a5),a0            ; a full pass rendered
            lea     VC_LPH(a5),a1
            moveq   #4,d1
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
            addq.l  #1,VC_RENDERED(a5)      ; ready to be shown
            rts

; ---------------------------------------------------------------------------
; render_core: a4 = frame data (advanced to the next frame), a3 = slot.
; Phases (clock in VC_T): clear + prepass, clear wait, CPU dots and edges,
; blitter lines, fill.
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
            bsr     now
            move.l  d0,VC_T+4(a5)
            bsr     waitblit
            bsr     now
            move.l  d0,VC_T+8(a5)
            bsr     dots
            bsr     cpuedges
            bsr     now
            move.l  d0,VC_T+12(a5)
            move.w  #40,BLTCMOD(a6)         ; line constants
            move.w  #40,BLTDMOD(a6)
            move.l  #$ffff8000,BLTBDAT(a6)  ; BLTBDAT = $ffff, BLTADAT = $8000
            move.w  #0,BLTAPTH(a6)
            bsr     feed
            bsr     waitblit
            bsr     now
            move.l  d0,VC_T+16(a5)
            move.l  #$09f00012,BLTCON0(a6)  ; fill: A to D, descending, exclusive fill
            moveq   #0,d0
            move.l  d0,BLTAMOD(a6)          ; BLTAMOD = BLTDMOD = 0
            lea     SLOTBYTES-2(a3),a0
            move.l  a0,BLTAPTH(a6)
            move.l  a0,BLTDPTH(a6)
            move.w  #BLTFULL,BLTSIZE(a6)
            bsr     waitblit
            bsr     now
            move.l  d0,VC_T+20(a5)
            rts

; ---------------------------------------------------------------------------
; prepass: classifies every edge of the frame at a4 and writes the lists.
;   blitter line (16 bytes): BLTCON0:BLTCON1, BLTBMOD:BLTAMOD, BLTCPT/DPT, BLTSIZE, BLTAPTL
;   CPU edge (14 bytes):     byte offset, mask, rows - 1, 2|dx|, 2dy, dx
;   dot (4 bytes):           byte offset, mask
; Vertices are read as longs (x:y). An edge covers its rows y1 .. y2 - 1 (top
; to bottom; a shared vertex row is drawn once, a peak twice, which cancels).
; In: a3 = slot. Uses all registers; a5/a6 are restored.
; ---------------------------------------------------------------------------
prepass:    movem.l a5-a6,-(sp)
            lea     ROWTAB,a2
            lea     BLITLIST,a0
            lea     CPULIST,a1
            lea     DOTLIST,a6
            move.w  (a4)+,d7                ; rings
            bra     .rnext
.ring:      move.w  d7,-(sp)
            move.w  (a4)+,d6                ; vertices (2 or more)
            move.l  a4,a5                   ; the first vertex, for the closing edge
            move.l  (a4)+,d0                ; previous vertex
            subq.w  #2,d6                   ; dbf count of the edges between listed vertices
.edge:      move.l  (a4)+,d2                ; this vertex
.body:      move.w  d2,d5
            sub.w   d0,d5                   ; dy
            beq     .skip                   ; horizontal: adds nothing to a fill
            bmi.s   .up
            move.l  d0,d1                   ; top = previous vertex
            move.l  d2,d4
            sub.l   d0,d4                   ; high word: dx
            bra.s   .have
.up:        neg.w   d5
            move.l  d2,d1                   ; top = this vertex
            move.l  d0,d4
            sub.l   d2,d4
.have:      swap    d4                      ; dx (to the bottom end)
            move.w  d1,d3
            add.w   d3,d3
            move.w  (a2,d3.w),d3            ; top y * 40
            swap    d1                      ; top x
cpumaxp     equ     *                       ; (an equ keeps the local label scope)
            cmp.w   #$7fff,d5               ; patched: dy <= CPUMAX goes to the CPU
            bls     .cpu

.blit:      move.w  d1,d7
            lsr.w   #4,d1
            add.w   d1,d1
            add.w   d1,d3                   ; word offset of the top pixel
            and.w   #15,d7
            ror.w   #4,d7
            or.w    #$0b4a,d7               ; BLTCON0: A, C, D; D = A xor C
            swap    d7
            tst.w   d4
            bmi.s   .bl
            cmp.w   d5,d4
            bhs.s   .bxr
            move.w  #$0003,d7               ; y-major, right (BLTCON1: SING, LINE)
            bra.s   .bym
.bxr:       move.w  #$0013,d7               ; x-major, right
            bra.s   .bxm
.bl:        neg.w   d4
            cmp.w   d5,d4
            bhs.s   .bxl
            move.w  #$000b,d7               ; y-major, left
.bym:       move.w  d5,d1                   ; steps = dy; major = dy (d5), minor = |dx| (d4)
            bra.s   .bset
.bxl:       move.w  #$0017,d7               ; x-major, left
.bxm:       exg     d4,d5                   ; minor = dy (d4), major = |dx| (d5)
            move.w  d4,d1
            add.w   d1,d1                   ; 2 minor
            cmp.w   d1,d5
            blo.s   .bnd
            move.w  d1,-(sp)                ; steps = major - major / (2 minor): stop before row y2
            moveq   #0,d1
            move.w  d5,d1
            divu    (sp)+,d1
            neg.w   d1
            add.w   d5,d1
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
            moveq   #0,d7
            move.w  d3,d7
            add.l   a3,d7
            move.l  d7,(a0)+                ; BLTCPT = BLTDPT
            lsl.w   #6,d1
            addq.w  #2,d1
            move.w  d1,(a0)+                ; BLTSIZE: steps x 2 words
            move.w  d0,(a0)+                ; BLTAPTL: err0
            bra.s   .skip

.cpu:       cmp.w   #1,d5
            bne.s   .cedge
            move.w  d1,d0                   ; dot: one row, the top pixel
            and.w   #7,d0
            lsr.w   #3,d1
            add.w   d1,d3
            move.w  #$80,d1
            lsr.b   d0,d1
            move.w  d3,(a6)+
            move.w  d1,(a6)+
            bra.s   .skip
.cedge:     move.w  d4,d7
            bpl.s   .cpos
            neg.w   d7
.cpos:      cmp.w   d5,d7
            bhs     .blit                   ; x-major: the blitter
            move.w  d1,d0                   ; y-major CPU edge
            and.w   #7,d0
            lsr.w   #3,d1
            add.w   d1,d3
            move.w  #$80,d1
            lsr.b   d0,d1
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

.skip:      move.l  d2,d0                   ; this vertex is the next edge's start
            dbf     d6,.edge
            move.l  a5,d1                   ; closing edge back to the first vertex
            beq.s   .rdone
            move.l  (a5),d2
            sub.l   a5,a5
            moveq   #0,d6
            bra     .body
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
.f:         movem.l (a1)+,d0-d3
.w:         btst    #6,DMACONR(a6)
            bne.s   .w
            move.l  d0,BLTCON0(a6)          ; BLTCON0, BLTCON1
            move.l  d1,BLTBMOD(a6)          ; BLTBMOD, BLTAMOD
            move.l  d2,BLTCPTH(a6)
            move.l  d2,BLTDPTH(a6)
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
; level 3: vertical blank. Every HOLD blanks: show the next frame if it is
; ready (the copper sets the plane pointer at line 32), else count a drop.
; ---------------------------------------------------------------------------
level3:     movem.l d0-d1/a0/a5-a6,-(sp)
            lea     CUSTOM,a6
            lea     VCTL,a5
            move.w  #$0020,INTREQ(a6)
            move.w  #$0020,INTREQ(a6)
            add.l   #313,VC_LINEBASE(a5)
            addq.l  #1,VC_VB(a5)
            addq.l  #1,STATUS+ST_FRAME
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
.out:       movem.l (sp)+,d0-d1/a0/a5-a6
            rte

; ---------------------------------------------------------------------------
            cnop    0,4
cop:        dc.w    $2001,$fffe             ; wait for line 32: the plane pointer is patched by then
cop_con0:   dc.w    BPLCON0,$0200
cop_pth:    dc.w    BPL1PTH,0
cop_ptl:    dc.w    BPL1PTL,0
            dc.w    $ffff,$fffe
