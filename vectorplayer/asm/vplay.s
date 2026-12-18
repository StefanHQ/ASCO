; ---------------------------------------------------------------------------
; vplay: vector mask player (ASCO vectorplayer, track 1)
;
; Plays a VPL2 line-list stream (vectorplayer/tools, tests/mask-fill/vpl.ts) on
; the real 68000 + OCS: every frame is cleared, its outline edges drawn (one
; pixel per row, XOR) and the shape filled by the blitter. Each frame gets a
; buffer exactly as big as its box (box words wide, box rows high), taken from
; a ring of memory (the arena) as it is rendered; the copper shows it in place
; (DDFSTRT/DDFSTOP per frame, plane DMA on from the box's first row to its last).
; The main loop renders ahead as far as the arena (and 31 frames) allows; the
; vertical blank shows the next finished frame every HOLD frames.
;
; Pipeline (playing): while the blitter fills frame k in its slot, the CPU
; prepares frame k+1 in its own buffer: clear (blitter, first), prepass (lists),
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
SLOTBASE    equ     $030000         ; the arena: VC_SLOTS x 7200 bytes from here
SLOTBYTES   equ     40*180
ROWS        equ     180
NQ          equ     32              ; frame queue entries (31 frames ahead at most)
QBUF        equ     $069000         ; per queue entry: buffer address (l)
QBOX        equ     $069080         ; per queue entry: box (4 b)
VCTL        equ     $064000         ; control block shared with JS
BLITLIST    equ     $06a000         ; per frame: blitter lines, 14 bytes each
CPULIST     equ     $070000         ; per frame: CPU edges, 14 bytes each
DOTLIST     equ     $074000         ; per frame: dots, 4 bytes each
RTAB        equ     $078000         ; 20 tables, one per box width W (720 bytes each): per row y (4 bytes)
                                    ; y * 2W, 65536 / (2 y) + 1 (for the steps of flat lines)
DECBUF      equ     $06e000         ; VPK: the frame being unpacked, as a VPL2 frame (box, rings, vertices; < 8 KB)
GXTAB       equ     $076a00         ; VPK: per grid x: pixel x (w, 320)
GYTAB       equ     $076c80         ; VPK: per grid y: data row (w, 180): y x grid / rows, rounded
NTAB        equ     $076e00         ; VPK: per one-byte step: dx << 16 + dy (l, 256)
XTAB        equ     $076000         ; per x (8 bytes): BLTCON0, word offset, mask, byte offset
STACKTOP    equ     $07e000

; control block (JS writes the J fields, the player the P fields)
VC_MAGIC    equ     0       ; l P  'VPLY' when running
VC_CMD      equ     4       ; w J  1 start, 2 render frame VC_ARG into slot 0 and halt, 3 halt; cleared when taken
VC_STATE    equ     6       ; w P  0 halted, 1 playing, 3 single frame done, $ff bad data
VC_SLOTS    equ     8       ; w J  arena size in full frames (3..16): x 7200 bytes
VC_CPUMAX   equ     10      ; w J  edges of this many rows or fewer go to the CPU (0 = blitter only)
VC_ARG      equ     12      ; w J  frame for command 2
VC_DATA     equ     14      ; l J  address of the VPL1 stream
VC_PLAYING  equ     18      ; w P  the vertical blank shows frames
VC_HOLD     equ     20      ; w P  vertical blanks per frame (from the stream)
VC_FRAMES   equ     22      ; w P  frames in the stream
VC_TICK     equ     24      ; w P  vertical blanks to the next frame
VC_SSLOT    equ     26      ; w P  queue entry on screen
VC_RSLOT    equ     28      ; w P  queue entry being rendered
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
VC_SLOTSL   equ     72      ; l P  frames ahead at most (NQ - 1)
VC_BEND     equ     76      ; l P  end of this frame's lists
VC_CEND     equ     80      ; l P
VC_DEND     equ     84      ; l P
VC_RPASSES  equ     88      ; w P  full passes rendered
VC_T        equ     92      ; 7 l P  clock at the phase borders of the last frame
VC_PH       equ     120     ; 6 l P  phase line sums of the current pass (see step)
VC_LPH      equ     144     ; 6 l P  the same for the last full pass
VC_PEND     equ     232     ; w P  a frame has its lines and waits for its fill
VC_FWANT    equ     234     ; w P  that fill is not started yet (set with VC_PEND, cleared by startfill)
VC_PFILL    equ     236     ; l P  its fill's start address (descending: the buffer's last word)
VC_PIDX     equ     240     ; w P  its stream index x 2
VC_IDLE     equ     242     ; w P  the main loop waits in stop (the vertical blank may finish the pending frame)
VC_FBOX     equ     244     ; 4 b P  box of the frame being prepared: first word, last word, first row, last row
VC_PFSIZE   equ     248     ; w P  its fill's BLTSIZE (0 = empty frame)
VC_W        equ     250     ; w P  the frame being prepared: box words
VC_H        equ     252     ; w P  box rows
VC_S        equ     254     ; w P  bytes per row (2 W)
VC_FSIZE    equ     256     ; l P  buffer bytes (S x H, 0 = empty)
VC_BSIZE    equ     260     ; w P  BLTSIZE of the whole buffer (H << 6 | W)
VC_VOFF     equ     262     ; w P  first row x S + first word x 2: buffer - VOFF = where plane row 0, x 0 would be
VC_RTABP    equ     264     ; l P  its row table
VC_RBUF     equ     268     ; l P  its buffer
VC_HEAD     equ     272     ; l P  arena: next free byte
VC_AEND     equ     276     ; l P  arena end
VC_SBUF     equ     280     ; l P  on screen: buffer
VC_SBOX     equ     284     ; 4 b P  on screen: box
VC_ROWS     equ     288     ; w J  rows shown N lines high (1, 2, 4): the data's rows are N screen lines
VC_RS       equ     290     ; w P  rows mode: the bytes per row patched into the copper list
VC_RON      equ     292     ; l P  rows mode: copper entry that turns the plane on (0: none)
VC_ROFF     equ     296     ; l P  and off
VC_PACKED   equ     300     ; w P  the stream is VPK1 / VPK2: each frame is unpacked into DECBUF before it renders
VC_GRID     equ     302     ; w P  its grid (1 for VPK1)
VC_MID      equ     304     ; w P  its middle steps flag
VC_DECD     equ     306     ; w P  DECBUF holds the next frame (unpacked, not rendered yet)
VC_KPTR     equ     308     ; l P  next packed frame
VC_KBASE    equ     312     ; l P  first packed frame
VC_DECL     equ     316     ; w P  lines the last unpack took
VC_DECS     equ     320     ; l P  unpack lines, sum of the current pass
VC_LDECS    equ     324     ; l P  the same for the last full pass
VC_BOXF     equ     328     ; w P  the packed frames carry their box (VPK2 flags bit 1)
VC_FUSED    equ     330     ; w P  box + grid 1 + rows 1x1: the prepass reads the packed frames itself (prepassk)
VC_KBOX     equ     332     ; l P  the box of the packed frame being prepared (aligned copy for geom)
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

            ; row tables, one per width W = 1..20 words: y * 2W and the reciprocals 65536 / (2 y) + 1
            lea     RTAB,a0
            moveq   #2,d5                   ; bytes per row
.rw:        moveq   #0,d0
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
            add.w   d5,d0
            addq.w  #1,d2
            dbf     d1,.rt
            addq.w  #2,d5
            cmp.w   #40,d5
            bls.s   .rw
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
            move.w  #$0666,COLOR00(a6)       ; background grey
            move.w  #$0000,COLOR01(a6)       ; the mask black
            move.l  #-1,BLTAFWM(a6)         ; first and last word masks
            move.l  #$fffffffe,cop_var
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
            clr.w   VC_PACKED(a5)
            cmp.l   #$56504c32,(a0)         ; 'VPL2'
            beq.s   .v2
            bsr     vpkhead                 ; 'VPK1' / 'VPK2'
            bne.s   .bad
.v2:        move.w  4(a0),VC_FRAMES(a5)
            beq.s   .bad
            move.w  6(a0),VC_HOLD(a5)
            move.w  VC_CPUMAX(a5),cpumaxp+2 ; self-modifying: the classify compare
            move.w  VC_CPUMAX(a5),cpumaxk+2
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
            tst.w   VC_PACKED(a5)
            beq.s   .s0
            lea     DECBUF,a0
            tst.w   VC_FUSED(a5)
            beq.s   .sk
            move.l  VC_KBASE(a5),a0         ; read in place
.sk:        move.l  VC_KBASE(a5),VC_KPTR(a5)
            clr.w   VC_DECD(a5)
            clr.l   VC_DECS(a5)
            clr.l   VC_LDECS(a5)
.s0:        move.l  a0,VC_DPTR(a5)
            clr.w   VC_DFRAME(a5)
            move.w  VC_SLOTS(a5),d0
            cmp.w   #3,d0                   ; at least 3 full frames: with 2, the frame on screen can
            bhs.s   .s1                     ; split the free bytes so no frame fits (and nothing is ahead)
            moveq   #3,d0
.s1:        cmp.w   #16,d0
            bls.s   .s2
            moveq   #16,d0
.s2:        move.w  d0,VC_SLOTS(a5)
            mulu    #SLOTBYTES,d0
            add.l   #SLOTBASE,d0
            move.l  d0,VC_AEND(a5)          ; the arena
            move.l  #SLOTBASE,VC_HEAD(a5)
            move.l  #NQ-1,VC_SLOTSL(a5)
            move.w  #NQ-1,VC_SSLOT(a5)      ; the screen "shows" the last entry before the first frame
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
            move.w  #0,BPL1MOD(a6)
            move.l  #$fffffffe,cop_var      ; blank until the first frame
            move.w  VC_ROWS(a5),d0
            beq.s   .r1
            cmp.w   #4,d0
            bls.s   .r2
.r1:        moveq   #1,d0
.r2:        move.w  d0,VC_ROWS(a5)
            cmp.w   #1,d0
            beq.s   .r3
            bsr     buildrows               ; a copper entry for every screen line of the region
.r3:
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
            tst.w   VC_PACKED(a5)
            beq.s   .sn
            move.l  VC_KBASE(a5),a0         ; packed: skip by the frames' lengths
            bra.s   .kn
.k:         moveq   #0,d0
            move.b  (a0)+,d0
            lsl.w   #8,d0
            move.b  (a0)+,d0
            add.l   d0,a0
.kn:        dbf     d7,.k
            move.l  a0,VC_KPTR(a5)
            tst.w   VC_FUSED(a5)
            beq.s   .su
            move.l  a0,a4                   ; read in place
            bra     .sd
.su:        bsr     waitblit
            bsr     now
            move.w  d0,-(sp)
            bsr     unpack                  ; timed alone: the blitter is idle
            bsr     now
            sub.w   (sp)+,d0
            move.w  d0,VC_DECL(a5)
            lea     DECBUF,a4
            bra     .sd
.skip:      addq.l  #4,a4                   ; box
            move.w  (a4)+,d0                ; rings
            bra.s   .rn
.r:         move.w  (a4)+,d1                ; vertices
            lsl.w   #2,d1
            add.w   d1,a4
.rn:        dbf     d0,.r
.sn:        dbf     d7,.skip
.sd:        bsr     geomd
            move.l  #SLOTBASE,VC_RBUF(a5)
            bsr     render_core
            move.l  VC_T+20(a5),d0
            sub.l   VC_T(a5),d0
            move.w  d0,VC_LAST(a5)
            move.l  VC_RBUF(a5),VC_SBUF(a5)
            move.l  VC_FBOX(a5),VC_SBOX(a5)
            lea     VC_SBUF(a5),a0
            bsr     showcop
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

.go:        tst.w   VC_PACKED(a5)
            beq.s   .gu
            tst.w   VC_FUSED(a5)
            bne.s   .gu                     ; the prepass reads the packed frame itself
            tst.w   VC_DECD(a5)
            bne.s   .gu                     ; unpacked already (the arena was full last time)
            bsr     now
            move.w  d0,-(sp)
            bsr     unpack
            bsr     now
            sub.w   (sp)+,d0
            bpl.s   .gp
            add.w   #313,d0                 ; across a vertical blank
.gp:        move.w  d0,VC_DECL(a5)
            move.w  #1,VC_DECD(a5)
.gu:        move.l  VC_DPTR(a5),a4
            bsr     geomd                   ; the frame's box: its buffer's size
            bsr     alloc
            beq     .full0                  ; the arena is full
            bsr     now
            move.l  d0,VC_T(a5)
            bsr     waitblit                ; the previous frame's lines
            move.l  VC_RBUF(a5),a3
            move.w  VC_BSIZE(a5),d0
            beq.s   .noclr                  ; empty frame: nothing to clear
            move.l  #$01000000,BLTCON0(a6)  ; clear the whole buffer: D only, minterm 0
            move.w  #0,BLTDMOD(a6)
            move.l  a3,BLTDPTH(a6)
            move.w  #$0040,INTREQ(a6)       ; old blitter-done flag off before the clear starts:
            move.w  d0,BLTSIZE(a6)          ; a tiny clear may be done before the next line
            tst.w   VC_FWANT(a5)
            beq.s   .nf
            move.w  #$8040,INTENA(a6)       ; a fill waits: the blitter interrupt starts it when
            bra.s   .nf                     ; the clear is done (at once if it already is)
.noclr:     tst.w   VC_FWANT(a5)            ; nothing to clear: the blitter is free now
            beq.s   .nf
            bsr     startfill
.nf:        bsr     now
            move.l  d0,VC_T+4(a5)
            sub.w   VC_VOFF(a5),a3          ; where plane row 0, x 0 would be (low word arithmetic)
            move.l  VC_DPTR(a5),a4
            bsr     prep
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
            move.w  VC_S(a5),BLTCMOD(a6)    ; line constants
            move.w  VC_S(a5),BLTDMOD(a6)
            move.l  #$ffff8000,BLTBDAT(a6)  ; BLTBDAT = $ffff, BLTADAT = $8000
            move.w  #0,BLTAPTH(a6)
            bsr     feed                    ; the last lines run on into the next step
            bsr     now
            move.l  d0,VC_T+24(a5)
            bsr     fillset                 ; its fill: the whole buffer
            move.w  #1,VC_PEND(a5)          ; this frame waits for its fill
            move.w  #1,VC_FWANT(a5)         ; not started yet
            move.w  VC_DFRAME(a5),d7
            add.w   d7,d7
            move.w  d7,VC_PIDX(a5)
            move.l  VC_T+24(a5),d0          ; this frame's time
            sub.l   VC_T(a5),d0
            tst.w   VC_PACKED(a5)
            beq.s   .tu
            add.w   VC_DECL(a5),d0          ; its unpack counts too
            moveq   #0,d1
            move.w  VC_DECL(a5),d1
            add.l   d1,VC_DECS(a5)
.tu:        lea     VC_TIMES(a5),a0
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
            move.l  VC_DECS(a5),VC_LDECS(a5)
            clr.l   VC_DECS(a5)
            move.l  VC_KBASE(a5),VC_KPTR(a5)
            move.l  VC_DATA(a5),a4
            addq.l  #8,a4
            tst.w   VC_FUSED(a5)
            beq.s   .same
            move.l  VC_KBASE(a5),a4         ; packed, read in place: back to the first frame
.same:      tst.w   VC_PACKED(a5)
            beq.s   .sm
            tst.w   VC_FUSED(a5)
            bne.s   .sm                     ; read in place: a4 is the next frame
            lea     DECBUF,a4               ; packed: the next frame is unpacked there
            clr.w   VC_DECD(a5)
.sm:        move.l  a4,VC_DPTR(a5)
            move.w  VC_RSLOT(a5),d0
            addq.w  #1,d0
            and.w   #NQ-1,d0
            move.w  d0,VC_RSLOT(a5)
            moveq   #1,d0
            rts
.full0:     tst.w   VC_PEND(a5)             ; no room in the arena: as a full ring
            beq.s   .f0
            tst.w   VC_FWANT(a5)
            beq.s   .f0
            bsr     waitblit
            bsr     startfill
.f0:        move.w  #1,VC_PLAYING(a5)
            moveq   #0,d0
            rts

; geom: the box of the frame at a4 (not advanced) -> VC_FBOX, W, H, S, FSIZE, BSIZE, VOFF, RTABP.
; Uses d0-d2.
geom:       move.l  (a4),VC_FBOX(a5)
            moveq   #0,d0
            moveq   #0,d1
            move.b  2(a4),d0                ; first row
            move.b  3(a4),d1                ; last row
            sub.w   d0,d1                   ; rows - 1
            bmi.s   .empty
            addq.w  #1,d1
            move.w  d1,VC_H(a5)
            moveq   #0,d2
            move.b  1(a4),d2
            moveq   #0,d0
            move.b  (a4),d0
            sub.w   d0,d2
            addq.w  #1,d2                   ; words
            move.w  d2,VC_W(a5)
            lsl.w   #6,d1
            or.w    d2,d1
            move.w  d1,VC_BSIZE(a5)         ; H << 6 | W
            move.w  d2,d1
            subq.w  #1,d1
            mulu    #ROWS*4,d1
            add.l   #RTAB,d1
            move.l  d1,VC_RTABP(a5)         ; the row table for this width
            add.w   d2,d2
            move.w  d2,VC_S(a5)             ; bytes per row
            moveq   #0,d1
            move.b  2(a4),d1
            mulu    d2,d1                   ; first row x S
            add.w   d0,d1
            add.w   d0,d1                   ; + first word x 2
            move.w  d1,VC_VOFF(a5)
            move.w  VC_H(a5),d1
            mulu    d2,d1
            move.l  d1,VC_FSIZE(a5)         ; bytes
            rts
.empty:     clr.l   VC_FSIZE(a5)
            clr.w   VC_BSIZE(a5)
            clr.w   VC_VOFF(a5)
            move.w  #2,VC_S(a5)
            move.l  #RTAB,VC_RTABP(a5)
            rts

; alloc: a buffer of VC_FSIZE bytes in the arena, after the frames still needed (the one on
; screen and the ones rendered ahead). Never crosses a 64 KB page (the line pointers' high
; words stay put for a frame). Z set: no room. Else VC_RBUF and the queue entry are set.
; Uses d0-d5, a0.
alloc:      move.l  VC_HEAD(a5),d1          ; candidate
            move.l  VC_FSIZE(a5),d0
            beq     .ok                     ; empty frame: no bytes
            move.l  d1,d2
            add.l   d0,d2
            subq.l  #1,d2                   ; its last byte
            move.l  d1,d3
            eor.l   d2,d3
            and.l   #$ffff0000,d3           ; first and last byte in the same 64 KB page?
            beq.s   .pg
            move.l  d2,d1
            clr.w   d1                      ; crosses a page: start on the next one
.pg:        moveq   #0,d4                   ; wrapped
            move.l  d1,d2
            add.l   d0,d2                   ; end
            cmp.l   VC_AEND(a5),d2
            bls.s   .in
            move.l  #SLOTBASE,d1            ; past the end: from the start again
            move.l  d1,d2
            add.l   d0,d2
            cmp.l   VC_AEND(a5),d2
            bhi     .no                     ; bigger than the arena
            moveq   #1,d4
.in:        move.l  VC_SHOWN(a5),d0         ; the oldest frame still needed
            bpl.s   .o1
            moveq   #0,d0
.o1:        move.l  VC_RENDERED(a5),d3
            moveq   #0,d5
            move.w  VC_PEND(a5),d5
            add.l   d5,d3                   ; frames with a buffer
            cmp.l   d3,d0
            bhs     .ok                     ; none
            and.w   #NQ-1,d0
            lsl.w   #2,d0
            lea     QBUF,a0
            move.l  (a0,d0.w),d3            ; tail: its buffer
            cmp.l   VC_HEAD(a5),d3
            bhi.s   .wr
            bne.s   .lo
            lea     QBOX,a0                 ; tail = head: full circle if that frame has bytes
            add.w   d0,a0
            move.b  3(a0),d0
            cmp.b   2(a0),d0
            bhs     .no
.lo:        tst.w   d4                      ; live = [tail, head): fine unless wrapped onto it
            beq     .ok
            cmp.l   d3,d2
            bhi     .no
            bra     .ok
.wr:        tst.w   d4                      ; live = [tail, end) + [start, head): only up to tail
            bne     .no
            cmp.l   d3,d2
            bhi     .no
.ok:        move.l  d1,VC_RBUF(a5)
            add.l   VC_FSIZE(a5),d1
            move.l  d1,VC_HEAD(a5)
            move.w  VC_RSLOT(a5),d0
            lsl.w   #2,d0
            lea     QBUF,a0
            move.l  VC_RBUF(a5),(a0,d0.w)
            lea     QBOX,a0
            move.l  VC_FBOX(a5),(a0,d0.w)
            moveq   #1,d0                   ; Z clear
            rts
.no:        moveq   #0,d0                   ; Z set
            rts

; fillset: the pending fill = the whole buffer of the frame just prepared (VC_RBUF, BSIZE, FSIZE)
fillset:    move.w  VC_BSIZE(a5),VC_PFSIZE(a5)
            move.l  VC_RBUF(a5),d0
            add.l   VC_FSIZE(a5),d0
            subq.l  #2,d0                   ; descending: its last word
            move.l  d0,VC_PFILL(a5)
            rts

; starts the fill of the pending frame (VC_PFILL, VC_PFSIZE). An empty frame starts nothing.
; Keeps all registers (called from level 3 too).
startfill:  movem.l d0/a0,-(sp)
            clr.w   VCTL+VC_FWANT
            move.w  VCTL+VC_PFSIZE,d0
            beq.s   .none
            lea     CUSTOM,a0
            move.l  #$09f00012,BLTCON0(a0)  ; fill: A to D, descending, exclusive fill
            move.l  #0,BLTAMOD(a0)          ; modulos A and D: 0
            move.l  VCTL+VC_PFILL,BLTAPTH(a0)
            move.l  VCTL+VC_PFILL,BLTDPTH(a0)
            move.w  d0,BLTSIZE(a0)
.none:      movem.l (sp)+,d0/a0
            rts

; showcop: the copper shows a frame. a0 -> buffer (l), box (4 b). Fetch = the box's words
; (DDFSTRT/DDFSTOP), plane DMA on from its first row to after its last (waits past line 255
; go through the $ffdf wrap). Uses d0-d2, a1.
showcop:    cmp.w   #1,VC_ROWS(a5)
            bne     showrows
            move.l  (a0),d0
            move.w  d0,cop_ptl+2
            swap    d0
            move.w  d0,cop_pth+2
            lea     cop_var,a1
            moveq   #0,d0
            moveq   #0,d1
            move.b  6(a0),d0                ; first row
            move.b  7(a0),d1                ; last row
            cmp.w   d0,d1
            blo.s   .end                    ; empty frame: planes stay off
            moveq   #0,d2
            move.b  4(a0),d2                ; first word
            lsl.w   #3,d2
            add.w   #$38,d2
            move.w  d2,cop_ddf+2            ; DDFSTRT
            moveq   #0,d2
            move.b  5(a0),d2                ; last word
            lsl.w   #3,d2
            add.w   #$38,d2
            move.w  d2,cop_ddf+6            ; DDFSTOP
            add.w   #$52,d0                 ; screen lines
            add.w   #$53,d1
            moveq   #0,d2                   ; 1: past the wrap
            cmp.w   #$ff,d0
            bls.s   .s
            move.l  #$ffdffffe,(a1)+
            moveq   #1,d2
.s:         move.b  d0,(a1)+
            move.b  #$01,(a1)+
            move.w  #$fffe,(a1)+
            move.l  #(BPLCON0<<16)!$1200,(a1)+
            tst.w   d2
            bne.s   .e
            cmp.w   #$ff,d1
            bls.s   .e
            move.l  #$ffdffffe,(a1)+
.e:         move.b  d1,(a1)+
            move.b  #$01,(a1)+
            move.w  #$fffe,(a1)+
            move.l  #(BPLCON0<<16)!$0200,(a1)+
.end:       move.l  #$fffffffe,(a1)
            rts

; --- rows mode: the data's rows are N screen lines high -------------------------------------------
; The copper has an entry for each screen line of the region ($52..$106): wait for the line, BPL1MOD
; (-S: show the same row again, 0: go on to the next), and a slot that is a no-op or turns the plane
; on / off. Per frame: the pointer, the fetch (DDF), the on and off slots, and the -S values when S
; changes. The buffer is rendered N times lower than shown.
ROWENT      equ     12
ROWLINES    equ     181
buildrows:  lea     cop_var,a1
            moveq   #0,d1                   ; line offset from $52
.b:         move.w  d1,d0
            add.w   #$52,d0
            cmp.w   #$100,d0
            bne.s   .b1
            move.l  #$ffdffffe,(a1)+        ; past line 255
.b1:        move.b  d0,(a1)+
            move.b  #$01,(a1)+
            move.w  #$fffe,(a1)+
            move.l  #(BPL1MOD<<16)!0,(a1)+
            move.l  #$01fe0000,(a1)+        ; no-op slot
            addq.w  #1,d1
            cmp.w   #ROWLINES,d1
            blo.s   .b
            move.l  #$fffffffe,(a1)
            clr.w   VC_RS(a5)
            clr.l   VC_RON(a5)
            rts

; d0 = line offset (0..180) -> a1 = its copper entry
rowent:     move.w  d0,-(sp)
            mulu    #ROWENT,d0
            lea     cop_var,a1
            add.w   d0,a1
            move.w  (sp)+,d0
            cmp.w   #$100-$52,d0
            blo.s   .r
            addq.w  #4,a1                   ; after the wrap entry
.r:         rts

; showrows: as showcop, rows mode. a0 -> buffer (l), box (4 b). Uses d0-d2, a1.
showrows:   move.l  (a0),d0
            move.w  d0,cop_ptl+2
            swap    d0
            move.w  d0,cop_pth+2
            move.l  VC_RON(a5),d0           ; last frame's on / off slots back to no-ops
            beq.s   .n
            move.l  d0,a1
            move.l  #$01fe0000,8(a1)
            move.l  VC_ROFF(a5),a1
            move.l  #$01fe0000,8(a1)
            clr.l   VC_RON(a5)
.n:         moveq   #0,d0
            moveq   #0,d1
            move.b  6(a0),d0                ; first row
            move.b  7(a0),d1                ; last row
            cmp.w   d0,d1
            blo     .end                    ; empty frame: the plane stays off
            moveq   #0,d2
            move.b  4(a0),d2                ; first word
            lsl.w   #3,d2
            add.w   #$38,d2
            move.w  d2,cop_ddf+2            ; DDFSTRT
            moveq   #0,d2
            move.b  5(a0),d2                ; last word
            lsl.w   #3,d2
            add.w   #$38,d2
            move.w  d2,cop_ddf+6            ; DDFSTOP
            moveq   #0,d2
            move.b  5(a0),d2
            sub.b   4(a0),d2
            addq.w  #1,d2
            add.w   d2,d2                   ; bytes per row
            cmp.w   VC_RS(a5),d2
            beq.s   .same
            move.w  d2,VC_RS(a5)
            movem.l d0-d1,-(sp)             ; -S into every line that shows its row again
            neg.w   d2
            moveq   #0,d0
            moveq   #0,d1                   ; phase in the row
.p:         addq.w  #1,d1
            cmp.w   VC_ROWS(a5),d1
            bne.s   .p1
            moveq   #0,d1
            bra.s   .p2                     ; the row's last line: the modulo stays 0
.p1:        move.w  d0,-(sp)
            bsr     rowent
            move.w  (sp)+,d0
            move.w  d2,6(a1)
.p2:        addq.w  #1,d0
            cmp.w   #ROWLINES,d0
            blo.s   .p
            movem.l (sp)+,d0-d1
.same:      move.w  VC_ROWS(a5),d2
            mulu    d2,d0                   ; first screen line (offset)
            addq.w  #1,d1
            mulu    d2,d1                   ; first line after the last row
            cmp.w   #ROWLINES-1,d1
            bls.s   .c
            move.w  #ROWLINES-1,d1
.c:         bsr     rowent
            move.l  #(BPLCON0<<16)!$1200,8(a1)
            move.l  a1,VC_RON(a5)
            move.w  d1,d0
            bsr     rowent
            move.l  #(BPLCON0<<16)!$0200,8(a1)
            move.l  a1,VC_ROFF(a5)
.end:       rts

; ---------------------------------------------------------------------------
; render_core: the serial order, for single frames. a4 = frame data (advanced
; to the next frame), geom done, VC_RBUF = buffer. Clock: VC_T+0 start, VC_T+20 end.
; ---------------------------------------------------------------------------
render_core:
            bsr     now
            move.l  d0,VC_T(a5)
            bsr     waitblit
            move.l  VC_RBUF(a5),a3
            move.w  VC_BSIZE(a5),d0
            beq.s   .nc
            move.l  #$01000000,BLTCON0(a6)  ; clear the buffer: D only, minterm 0
            move.w  #0,BLTDMOD(a6)
            move.l  a3,BLTDPTH(a6)
            move.w  d0,BLTSIZE(a6)
.nc:        sub.w   VC_VOFF(a5),a3
            bsr     prep                    ; while the blitter clears
            bsr     waitblit
            bsr     dots
            bsr     cpuedges
            move.w  VC_S(a5),BLTCMOD(a6)    ; line constants
            move.w  VC_S(a5),BLTDMOD(a6)
            move.l  #$ffff8000,BLTBDAT(a6)  ; BLTBDAT = $ffff, BLTADAT = $8000
            move.w  #0,BLTAPTH(a6)
            bsr     feed
            bsr     waitblit
            bsr     fillset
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
; In: a3 = buffer - VOFF (plane row 0, x 0). Uses all registers; a5/a6 are restored.
; ---------------------------------------------------------------------------
PREPASS     macro                           ; \1: 0 = VPL2 frames (longs), 1 = packed frames (VPK2 with boxes, grid 1)
        ifeq    \1
            move.l  (a4)+,VC_FBOX(a5)       ; the frame's box (first word, last word, first row, last row)
        endc
            movem.l a5-a6,-(sp)
            move.l  VC_RTABP(a5),a2         ; row table for this frame's width
            lea     XTAB,a5
            lea     BLITLIST,a0
            lea     CPULIST,a1
        ifeq    \1
            lea     DOTLIST,a6
            move.w  (a4)+,d7                ; rings
        else
            move.l  #DOTLIST,kdotp          ; packed: a6 = the step table, the dot list pointer in memory
            lea     NTAB,a6
            moveq   #0,d7
            move.b  (a4)+,d7                ; rings
        endc
            bra     .rnext
.ring:      move.w  d7,-(sp)
            moveq   #0,d6
        ifeq    \1
            move.w  (a4)+,d6                ; vertices (2 or more)
            move.l  (a4)+,d0                ; previous vertex = the first
        else
            move.b  (a4)+,d6                ; vertices: byte, or word | $8000
            bpl.s   .kn
            and.w   #$7f,d6
            lsl.w   #8,d6
            move.b  (a4)+,d6
.kn:        move.b  (a4)+,d0                ; the first: x.w, y.b (any byte address)
            lsl.w   #8,d0
            move.b  (a4)+,d0
            swap    d0
            clr.w   d0
            move.b  (a4)+,d0
        endc
            move.l  d0,-(sp)                ; kept for the closing edge
            subq.w  #2,d6                   ; dbf count of the edges between listed vertices
            bra.s   .edge

.cpu:       cmp.w   #1,d5                   ; short edge: one row = a dot
            bne     .cedge
            move.l  4(a5,d1.w),d1           ; mask : byte offset of x
            add.w   d1,d3
            swap    d1
        ifeq    \1
            move.w  d3,(a6)+
            move.w  d1,(a6)+
        else
            move.l  a6,d4
            move.l  kdotp,a6
            move.w  d3,(a6)+
            move.w  d1,(a6)+
            move.l  a6,kdotp
            move.l  d4,a6
        endc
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
.edge:
        ifeq    \1
            move.l  (a4)+,d2                ; this vertex
        else
            moveq   #0,d2                   ; this vertex: the previous + a step
            move.b  (a4)+,d2
            cmp.b   #16,d2
            bcs     .klo
            cmp.b   #$88,d2
            beq     .kesc
.knib:      lsl.w   #2,d2                   ; one byte: dx << 16 + dy from the table
            move.l  (a6,d2.w),d2
            add.l   d0,d2
        endc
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
\2          equ     *                       ; (an equ keeps the local label scope)
.cls:       cmp.w   #$7fff,d5               ; patched: dy <= CPUMAX goes to the CPU
            bls     .cpu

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
        ifeq    \1
            move.l  a6,d0
        else
            move.l  kdotp,d0
        endc
            movem.l (sp)+,a5-a6
            move.l  a0,VC_BEND(a5)
            move.l  a1,VC_CEND(a5)
            move.l  d0,VC_DEND(a5)
            rts
        ifne    \1
.klo:       tst.w   kmid                    ; middle step: v = c << 8 | b
            beq     .knib
            lsl.w   #8,d2
            move.b  (a4)+,d2
            moveq   #63,d4
            and.w   d2,d4
            sub.w   #32,d4
            ext.l   d4
            lsr.w   #6,d2
            sub.w   #32,d2
            swap    d2
            clr.w   d2
            add.l   d4,d2
            add.l   d0,d2
            bra     .body
.kesc:      move.b  (a4)+,d2                ; escape: dx.b, dy.b, or $80 then dx.w, dy.w
            cmp.b   #$80,d2
            beq.s   .kw
            ext.w   d2
            swap    d2
            clr.w   d2
            move.b  (a4)+,d4
            ext.w   d4
            ext.l   d4
            add.l   d4,d2
            add.l   d0,d2
            bra     .body
.kw:        move.b  (a4)+,d2
            lsl.w   #8,d2
            move.b  (a4)+,d2
            swap    d2
            clr.w   d2
            move.b  (a4)+,d4
            lsl.w   #8,d4
            move.b  (a4)+,d4
            ext.l   d4
            add.l   d4,d2
            add.l   d0,d2
            bra     .body
        endc
            endm

; prepass: VPL2 frames (as written by the page, or unpacked into DECBUF)
prepass:    PREPASS 0,cpumaxp
; prepassk: packed frames read in place: the same classify, each vertex decoded from its step
prepassk:   PREPASS 1,cpumaxk
            even
kdotp:      dc.l    DOTLIST                 ; prepassk: the dot list pointer (a6 holds the step table)
kmid:       dc.w    0                       ; prepassk: middle steps

; prep / geomd: the right one for the stream. a4 = the frame (packed: its length word).
prep:       tst.w   VC_FUSED(a5)
            beq     prepass
            addq.l  #6,a4                   ; packed: past the length and the box
            bra     prepassk
geomd:      tst.w   VC_FUSED(a5)
            beq     geom
            move.l  a4,-(sp)                ; packed: the box bytes, copied to an even address
            lea     VC_KBOX(a5),a4
            move.l  (sp),a0
            move.b  2(a0),(a4)
            move.b  3(a0),1(a4)
            move.b  4(a0),2(a4)
            move.b  5(a0),3(a4)
            bsr     geom
            move.l  (sp)+,a4
            rts

; ---------------------------------------------------------------------------
; dots and CPU edges: eor into the buffer (a3 = buffer - VOFF, rows VC_S bytes). The blitter is idle here, so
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
            move.w  VC_S(a5),d5             ; bytes per row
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
            add.w   d5,a0
            add.w   d3,d2
            bmi.s   .rn
            sub.w   d4,d2
            ror.b   #1,d7                   ; next pixel; carry: into the next byte
            bcc.s   .rn
            addq.w  #1,a0
.rn:        dbf     d6,.r
            bra.s   .ce
.l:         eor.b   d7,(a0)                 ; going left
            add.w   d5,a0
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
            move.w  VC_RBUF(a5),d0          ; the buffer's 64 KB page, for every line
            move.w  d0,BLTCPTH(a6)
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
; --- VPK1 / VPK2: the packed stream (vectorplayer/tools/pack.mjs) ---------------------------------
; vpkhead: a0 -> header. Z set when it is VPK1 / VPK2: sets PACKED, GRID, MID, KBASE and builds the
; tables (grid -> pixels, grid -> data rows for the rows mode, one-byte steps). Keeps a0.
vpkhead:    move.l  (a0),d0
            cmp.l   #$56504b31,d0           ; 'VPK1'
            beq.s   .k1
            cmp.l   #$56504b32,d0           ; 'VPK2'
            bne     .no
            moveq   #0,d0
            move.b  8(a0),d0                ; grid
            beq     .no
            move.w  d0,VC_GRID(a5)
            moveq   #1,d0
            and.b   9(a0),d0                ; middle steps
            move.w  d0,VC_MID(a5)
            move.w  d0,kmid
            moveq   #2,d0
            and.b   9(a0),d0                ; boxes
            lsr.w   #1,d0
            move.w  d0,VC_BOXF(a5)
            lea     10(a0),a1
            bra.s   .k
.k1:        move.w  #1,VC_GRID(a5)
            clr.w   VC_MID(a5)
            clr.w   VC_BOXF(a5)
            lea     8(a0),a1
.k:         move.l  a1,VC_KBASE(a5)
            move.w  #1,VC_PACKED(a5)
            clr.w   VC_FUSED(a5)            ; boxes + grid 1 + rows 1x1: read in place
            tst.w   VC_BOXF(a5)
            beq.s   .k2
            cmp.w   #1,VC_GRID(a5)
            bne.s   .k2
            cmp.w   #1,VC_ROWS(a5)
            bne.s   .k2
            move.w  #1,VC_FUSED(a5)
.k2:
            lea     GXTAB,a1                ; x: v x grid
            moveq   #0,d0
            move.w  #320-1,d1
.gx:        move.w  d0,(a1)+
            add.w   VC_GRID(a5),d0
            dbf     d1,.gx
            moveq   #0,d2                   ; y: (v x grid + rows / 2) >> log2 rows
            move.w  VC_ROWS(a5),d3
            cmp.w   #1,d3
            beq.s   .y0
            moveq   #1,d2
            cmp.w   #2,d3
            beq.s   .y0
            moveq   #2,d2
.y0:        move.w  d3,d0
            lsr.w   #1,d0                   ; start at rows / 2
            lea     GYTAB,a1
            move.w  #180-1,d1
.gy:        move.w  d0,d3
            lsr.w   d2,d3
            move.w  d3,(a1)+
            add.w   VC_GRID(a5),d0
            dbf     d1,.gy
            lea     NTAB,a1                 ; step byte c: dx = (c >> 4) - 8, dy = (c & 15) - 8
            moveq   #0,d0
.nt:        move.w  d0,d1                   ; as one long: dx << 16 + dy (dy signed: borrows from dx)
            lsr.w   #4,d1
            subq.w  #8,d1
            swap    d1
            clr.w   d1
            moveq   #15,d2
            and.w   d0,d2
            subq.w  #8,d2
            ext.l   d2
            add.l   d2,d1
            move.l  d1,(a1)+
            addq.w  #1,d0
            cmp.w   #256,d0
            blo.s   .nt
            moveq   #0,d0                   ; Z set
            rts
.no:        moveq   #1,d0                   ; Z clear
            rts

; unpack: the packed frame at VC_KPTR -> DECBUF as a VPL2 frame (box, rings, per ring vertices + x, y),
; VC_KPTR to the next frame. The stream may sit at any byte: words are read a byte at a time.
; A vertex is one long, x << 16 + y (in grid units): one add steps both. Grid 1 with rows 1x1 writes
; it as it is; otherwise the tables turn it into pixels and data rows.
unpack:     movem.l d0-d7/a0-a4/a6,-(sp)
            move.l  VC_KPTR(a5),a0
            moveq   #0,d0
            move.b  (a0)+,d0
            lsl.w   #8,d0
            move.b  (a0)+,d0
            lea     (a0,d0.l),a1
            move.l  a1,VC_KPTR(a5)          ; the next frame
            lea     DECBUF+6,a1
            lea     GXTAB,a2
            lea     GYTAB,a3
            lea     NTAB,a4
            lea     .pf(pc),a6              ; vertex out: as it is
            cmp.w   #1,VC_GRID(a5)
            bne.s   .tb
            cmp.w   #1,VC_ROWS(a5)
            beq.s   .tf
.tb:        lea     .pt(pc),a6              ; through the tables
.tf:        move.w  #320,d4                 ; min x
            moveq   #-1,d5                  ; max x
            move.w  #180,d6                 ; min row
            moveq   #-1,d7                  ; max row
            tst.w   VC_BOXF(a5)
            beq.s   .nb
            lea     .ptb(pc),a6             ; the frame has its box: tables, no min / max
            moveq   #0,d4
            moveq   #0,d5
            moveq   #0,d6
            moveq   #0,d7
            move.b  (a0)+,d4                ; first word
            move.b  (a0)+,d5                ; last word
            move.b  (a0)+,d6                ; first row (grid)
            move.b  (a0)+,d7                ; last row (grid)
            add.w   d6,d6
            move.w  (a3,d6.w),d6            ; data rows
            add.w   d7,d7
            move.w  (a3,d7.w),d7
.nb:        moveq   #0,d0
            move.b  (a0)+,d0                ; rings
            move.w  d0,DECBUF+4
            bra     .rn
.r:         move.w  d0,-(sp)                ; rings left
            moveq   #0,d3
            move.b  (a0)+,d3                ; vertices
            bpl.s   .r1
            and.w   #$7f,d3
            lsl.w   #8,d3
            move.b  (a0)+,d3
.r1:        move.w  d3,(a1)+
            move.b  (a0)+,d1                ; first vertex: x.w, y.b
            lsl.w   #8,d1
            move.b  (a0)+,d1
            swap    d1
            clr.w   d1
            move.b  (a0)+,d1
            subq.w  #1,d3                   ; the first vertex, then nv - 1 steps
            jmp     (a6)
.v:         moveq   #0,d0
            move.b  (a0)+,d0
            cmp.b   #16,d0
            blo.s   .lo
            cmp.b   #$88,d0
            beq.s   .esc
.nib:       lsl.w   #2,d0                   ; one-byte step: dx << 16 + dy from the table
            add.l   (a4,d0.w),d1
            jmp     (a6)
.lo:        tst.w   VC_MID(a5)
            beq.s   .nib
            lsl.w   #8,d0                   ; middle step: v = c << 8 | b
            move.b  (a0)+,d0
            moveq   #63,d2
            and.w   d0,d2
            sub.w   #32,d2
            ext.l   d2
            add.l   d2,d1                   ; dy
            lsr.w   #6,d0
            sub.w   #32,d0
            swap    d0
            clr.w   d0
            add.l   d0,d1                   ; dx
            jmp     (a6)
.esc:       move.b  (a0)+,d0                ; escape: dx.b, dy.b, or $80 then dx.w, dy.w
            cmp.b   #$80,d0
            beq.s   .wide
            ext.w   d0
            swap    d0
            clr.w   d0
            add.l   d0,d1
            move.b  (a0)+,d0
            ext.w   d0
            ext.l   d0
            add.l   d0,d1
            jmp     (a6)
.wide:      move.b  (a0)+,d0
            lsl.w   #8,d0
            move.b  (a0)+,d0
            swap    d0
            clr.w   d0
            add.l   d0,d1
            move.b  (a0)+,d0
            lsl.w   #8,d0
            move.b  (a0)+,d0
            ext.l   d0
            add.l   d0,d1
            jmp     (a6)

.pf:        move.l  d1,(a1)+                ; grid 1, rows 1x1: x.w, y.w as they are
            cmp.w   d6,d1
            bge.s   .f1
            move.w  d1,d6
.f1:        cmp.w   d7,d1
            ble.s   .f2
            move.w  d1,d7
.f2:        swap    d1
            cmp.w   d4,d1
            bge.s   .f3
            move.w  d1,d4
.f3:        cmp.w   d5,d1
            ble.s   .f4
            move.w  d1,d5
.f4:        swap    d1
            dbf     d3,.v
            bra.s   .re

.pt:        move.l  d1,d2                   ; tables: x
            swap    d2
            add.w   d2,d2
            move.w  (a2,d2.w),d2
            move.w  d2,(a1)+
            cmp.w   d4,d2
            bge.s   .t1
            move.w  d2,d4
.t1:        cmp.w   d5,d2
            ble.s   .t2
            move.w  d2,d5
.t2:        move.w  d1,d2                   ; y
            add.w   d2,d2
            move.w  (a3,d2.w),d2
            move.w  d2,(a1)+
            cmp.w   d6,d2
            bge.s   .t3
            move.w  d2,d6
.t3:        cmp.w   d7,d2
            ble.s   .t4
            move.w  d2,d7
.t4:        dbf     d3,.v
            bra.s   .re

.ptb:       move.l  d1,d2                   ; tables, the box is known
            swap    d2
            add.w   d2,d2
            move.w  (a2,d2.w),(a1)+
            move.w  d1,d2
            add.w   d2,d2
            move.w  (a3,d2.w),(a1)+
            dbf     d3,.v

.re:        move.w  (sp)+,d0
.rn:        dbf     d0,.r
            tst.w   DECBUF+4
            beq.s   .empty                  ; no rings
            tst.w   VC_BOXF(a5)
            bne.s   .bx                     ; words as stored
            lsr.w   #4,d4
            lsr.w   #4,d5
.bx:        move.b  d4,DECBUF
            move.b  d5,DECBUF+1
            move.b  d6,DECBUF+2
            move.b  d7,DECBUF+3
            movem.l (sp)+,d0-d7/a0-a4/a6
            rts
.empty:     move.l  #$00000100,DECBUF       ; first row 1, last row 0
            movem.l (sp)+,d0-d7/a0-a4/a6
            rts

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
level3:     movem.l d0-d2/a0-a1/a5-a6,-(sp)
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
            and.w   #NQ-1,d1
            move.w  d1,VC_SSLOT(a5)
            lsl.w   #2,d1
            lea     QBUF,a0
            move.l  (a0,d1.w),VC_SBUF(a5)
            lea     QBOX,a0
            move.l  (a0,d1.w),VC_SBOX(a5)
            lea     VC_SBUF(a5),a0
            bsr     showcop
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
.out:       movem.l (sp)+,d0-d2/a0-a1/a5-a6
            rte

; ---------------------------------------------------------------------------
            cnop    0,4
cop:        dc.w    $2001,$fffe             ; wait for line 32: the list is patched by then
cop_ddf:    dc.w    DDFSTRT,$38,DDFSTOP,$d0
cop_pth:    dc.w    BPL1PTH,0
cop_ptl:    dc.w    BPL1PTL,0
            dc.w    BPLCON0,$0200
cop_var:    dc.w    $ffff,$fffe             ; showcop: waits + plane DMA on / off, then the end;
            ds.b    ROWENT*(ROWLINES)+8     ; rows mode: one entry a line (buildrows)
