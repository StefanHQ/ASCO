; ---------------------------------------------------------------------------
; mazeray: the maze's whole frame on the 68000 (ASCO fxtests, test 10)
;
; Stage 1: casts sparse grid rays, bisects where neighbours hit different (or
; broken) wall planes, and writes the span list.
; Stage 2: cuts the spans into runs of one shade level (no work per column:
; the level only goes one way along a flat plane, so one divide per level
; boundary), then writes the line planes from the runs' dither patterns.
; Stage 3: the mask's edge lines (closed-form Bresenham clipping) and the
; blit list the host runs right after this hook; and the frame: which buffer
; is shown (copper list) and which one is drawn.
; Bit-exact twin: tests/maze-live/fixed.ts (buildSpansI, shadeRunsI,
; linePlanesI, maskListI). Layout: tests/maze-live/asmmap.ts.
;
; Run as the host's per-frame hook (ST_HOOK): the host calls it inside its
; vertical blank, then runs the blit list this hook points ST_LIST at. JS
; only writes the pose and the settings into the control block (it stands in
; for the joystick and the options). Double buffered: a run shows the buffer
; the last run drew (its blits are done: they ran right after it), then draws
; the other. A run that starts late - the display has begun - is skipped, so
; it never draws into the buffer on show. The run's record (span list, runs,
; work counts, beam stamps) is double buffered too: READY points at the last
; finished one, for JS to check.
;
; The grid walk needs no reciprocal: instead of comparing distX / |dx| with
; distY / |dy| it compares A = distX * |dy| with B = distY * |dx| and adds
; |dy| * 256 or |dx| * 256 per step. Per ray: 2 muls (direction), 2 mulu
; (start), then a compare and an add per grid step. Per span end: 1 muls,
; 1 mulu and a reciprocal-table read for 1/z.
;
; Assembled with vasm 2.0f (Amiga-framework's pinned mirror):
;   vasmm68k_mot -quiet -Fbin -m68000 -o fxtests/prebuilt/mazeray.bin fxtests/asm/mazeray.s
; ---------------------------------------------------------------------------

            org     $060000

CUSTOM      equ     $dff000
VPOSR       equ     $004

CTL         equ     $064000
OUT0        equ     $020000
OUT1        equ     $022000
PROF        equ     $024000
SIN         equ     $025000
UTAB        equ     $025A00
RECIP       equ     $026000
MAP         equ     $028000
KEY         equ     $028400
CELL        equ     $028680
STARTS      equ     $028800
XS          equ     $028B00
PAT         equ     $029000
TH          equ     $02A000
CEIL        equ     $02E200
BL0         equ     $048000
BL1         equ     $050000
STATUS      equ     $07F800
ST_LIST     equ     10
COP1LC      equ     $080
COPJMP1     equ     $088
LATE        equ     40          ; a run starting at this line or later is skipped
HALF        equ     90
KZ          equ     114         ; FOCAL / 2
STRIDE      equ     42          ; mask row: padding word + 20 words

; output buffer (tests/maze-live/asmmap.ts OUT)
O_EPX       equ     0
O_EPY       equ     2
O_EANG      equ     4
O_ESPACING  equ     6
O_RAYS      equ     8
O_STEPS     equ     10
O_CELLS     equ     12
O_EPLANES   equ     14
O_TSTART    equ     16          ; beam position (VPOSR:VHPOSR) at the end of each part
O_TSPANS    equ     20
O_TRUNS     equ     24
O_TPLANES   equ     28
O_EDRAW     equ     32
O_NEDGES    equ     34
O_LO        equ     36
O_HI        equ     38
O_ESCALE    equ     40
O_EBAND     equ     42
O_EPARTS    equ     44
O_TEDGES    equ     48
O_LIST      equ     52
O_COUNT     equ     $40
O_SPANS     equ     $42
O_NRUNS     equ     $1000
O_RUNS      equ     $1002

; control block (public part: tests/maze-live/asmmap.ts RC)
C_MAGIC     equ     0
C_VERSION   equ     4
C_ON        equ     6
C_PX        equ     8
C_PY        equ     10
C_ANG       equ     12
C_SPACING   equ     14
C_PROF      equ     16
C_FRAME     equ     18
C_READY     equ     22
C_SKIPS     equ     24          ; .l late runs skipped
C_PLANES    equ     32
C_SCALE     equ     34          ; mask rows: 1 = 90, 2 = 45 (each shown twice)
C_BAND      equ     36          ; 1 = clear, draw and fill only the band between the ceilings
C_PARTS     equ     38          ; 0 = whole list, 1 = clears only, 2 = clears and lines
C_COP0      equ     40          ; .l copper list of buffer 0, 1
C_LINE0     equ     48          ; .l line planes of buffer 0, 1 (planes 64 bytes apart)
C_MASK0     equ     56          ; .l mask plane of buffer 0, 1
; private (128 up)
C_RAYS      equ     128
C_STEPS     equ     130
C_CELLS     equ     132
V_SPACING   equ     134
V_PX        equ     136         ; latched pose, 8.8
V_PY        equ     138
V_COS       equ     140         ; 2.14
V_SIN       equ     142
V_NSIN      equ     144         ; -sin
V_NSTART    equ     146         ; span starts written
V_NXS       equ     148         ; sparse columns
V_ANG       equ     150
V_PLANES    equ     152         ; playfield-1 planes this run: 2 or 3
V_NRUNS     equ     154         ; runs written
V_PROFP     equ     156         ; .l profile write pointer, 0 = off
V_WBUF      equ     160         ; .l the record this run writes
V_DRAWN     equ     164         ; buffer the last run drew + 1 (0 = none yet)
V_DRAW      equ     166         ; buffer this run draws
V_LINEP     equ     168         ; .l its line planes
V_MASKP     equ     172         ; .l its mask plane
V_LIST      equ     176         ; .l its blit list
V_TSTART    equ     180         ; .l
V_SCALE     equ     184
V_ROWS      equ     186
V_BAND      equ     188
V_PARTS     equ     190
V_LO        equ     192
V_HI        equ     194
V_NEDGES    equ     196
V_PREV      equ     198
V_LX1       equ     200         ; line: top end, rows, walk
V_LY1       equ     202
V_LY2       equ     204
V_LLO       equ     206
V_LHI       equ     208
V_LF        equ     210         ; bit 0 left, bit 1 x major
V_LM        equ     212         ; major
V_Lm        equ     214         ; minor
V_LE0       equ     216         ; 4 minor - 2 major
V_LI0       equ     218         ; first step kept
V_LIL       equ     220         ; last step kept
V_LK0       equ     222         ; minor steps before the first kept

MAGIC       equ     $4D5A5259   ; 'MZRY'
VERSION     equ     4
W           equ     320
RECIP_MIN   equ     64          ; 0.25 cell in 8.8
RECIP_MAX   equ     4095

; ---------------------------------------------------------------------------
; Entry: once a frame, from the host's vertical blank. Saves what it uses.
; ---------------------------------------------------------------------------
rayhook:    movem.l d0-d7/a0-a6,-(sp)
            lea     CTL,a5
            move.l  #MAGIC,C_MAGIC(a5)
            move.w  #VERSION,C_VERSION(a5)
            tst.w   C_ON(a5)
            beq     .out
            move.w  C_SPACING(a5),d1
            beq     .out                ; no spacing: nothing sensible to do

            ; late? The display has begun: the buffer on show is the one this
            ; run would draw. Skip it, and give the host nothing to blit.
            bsr     stamp
            move.l  d0,V_TSTART(a5)
            lsr.l   #8,d0
            and.w   #$1FF,d0
            cmp.w   #LATE,d0
            blo.s   .ontime
            addq.l  #1,C_SKIPS(a5)
            move.l  #emptylist,STATUS+ST_LIST
            bra     .out
.ontime:    ; show what the last run drew (its blits ran right after it)
            move.w  V_DRAWN(a5),d0
            beq.s   .first
            subq.w  #1,d0
            move.w  d0,d2
            lsl.w   #2,d2
            move.l  C_COP0(a5,d2.w),d2
            lea     CUSTOM,a0
            move.l  d2,COP1LC(a0)
            move.w  d2,COPJMP1(a0)      ; now: still in the vertical blank
            eor.w   #1,d0               ; and draw the other one
            bra.s   .dset
.first:     moveq   #0,d0
.dset:      move.w  d0,V_DRAW(a5)
            lea     BL0,a0
            beq.s   .bl
            lea     BL1,a0
.bl:        move.l  a0,V_LIST(a5)
            lsl.w   #2,d0
            move.l  C_LINE0(a5,d0.w),V_LINEP(a5)
            move.l  C_MASK0(a5,d0.w),V_MASKP(a5)
            moveq   #1,d0
            cmp.w   #2,C_SCALE(a5)
            bne.s   .sc
            moveq   #2,d0
.sc:        move.w  d0,V_SCALE(a5)
            move.w  C_BAND(a5),V_BAND(a5)
            move.w  C_PARTS(a5),V_PARTS(a5)
            move.w  C_SPACING(a5),d1

            ; latch the pose and what follows from it
            move.w  C_PX(a5),V_PX(a5)
            move.w  C_PY(a5),V_PY(a5)
            move.w  d1,V_SPACING(a5)
            move.w  C_ANG(a5),d0
            move.w  d0,V_ANG(a5)
            and.w   #1023,d0
            add.w   d0,d0
            lea     SIN,a0
            move.w  0(a0,d0.w),d2       ; sin
            move.w  d2,V_SIN(a5)
            neg.w   d2
            move.w  d2,V_NSIN(a5)
            lea     512(a0),a0          ; cos = SIN[a + 256] (an index displacement only reaches 127)
            move.w  0(a0,d0.w),V_COS(a5)
            moveq   #2,d0
            cmp.w   #3,C_PLANES(a5)
            bne.s   .p2
            moveq   #3,d0
.p2:        move.w  d0,V_PLANES(a5)
            ; write the buffer READY does not point at
            lea     OUT0,a0
            tst.w   C_READY(a5)
            bne.s   .wb
            lea     OUT1,a0
.wb:        move.l  a0,V_WBUF(a5)
            move.l  V_TSTART(a5),O_TSTART(a0)
            move.w  V_SPACING(a5),d1
            clr.w   C_RAYS(a5)
            clr.w   C_STEPS(a5)
            clr.w   C_CELLS(a5)

            ; profile: on when JS asks
            clr.l   V_PROFP(a5)
            lea     PROF,a0
            clr.w   (a0)+
            tst.w   C_PROF(a5)
            beq.s   .noprof
            move.l  a0,V_PROFP(a5)
.noprof:
            ; the sparse columns: 0, s, 2s, ... and always 319
            lea     XS,a0
            moveq   #0,d0
            moveq   #0,d2
.xs:        move.w  d0,(a0)+
            addq.w  #1,d2
            add.w   d1,d0
            cmp.w   #W,d0
            blo.s   .xs
            sub.w   d1,d0
            cmp.w   #W-1,d0
            beq.s   .xsdone
            move.w  #W-1,(a0)+
            addq.w  #1,d2
.xsdone:    move.w  d2,V_NXS(a5)

            ; cast them all
            lea     XS,a4
            move.w  V_NXS(a5),d7
            subq.w  #1,d7
.castall:   move.w  (a4)+,d0
            bsr     castp
            dbf     d7,.castall

            ; bisect between neighbours; column 0 starts the first span
            move.w  #1,V_NSTART(a5)
            clr.w   STARTS
            lea     XS,a4
            move.w  V_NXS(a5),d7
            subq.w  #2,d7
            bmi.s   .nopairs
.pairs:     move.w  (a4),d0
            move.w  2(a4),d1
            addq.l  #2,a4
            bsr     refine
            dbf     d7,.pairs
.nopairs:
            ; the span list
            move.l  V_WBUF(a5),a4
            move.w  V_NSTART(a5),d7
            move.w  d7,O_COUNT(a4)
            lea     O_SPANS(a4),a4
            moveq   #0,d6
.sp:        lea     STARTS,a3
            move.w  d6,d0
            add.w   d0,d0
            move.w  0(a3,d0.w),d5       ; x0
            move.w  d5,(a4)
            move.w  d6,d1
            addq.w  #1,d1
            cmp.w   d7,d1
            bhs.s   .last
            move.w  2(a3,d0.w),d4
            subq.w  #1,d4               ; x1 = next start - 1
            bra.s   .x1
.last:      move.w  #W-1,d4
.x1:        move.w  d4,2(a4)
            lea     KEY,a1
            move.w  d5,d0
            add.w   d0,d0
            move.w  0(a1,d0.w),d3       ; key of the ray at x0
            move.w  d3,d0
            lsr.w   #7,d0               ; side
            move.w  d0,d1
            lsl.w   #8,d1
            move.w  d3,d2
            and.w   #1,d2               ; step bit
            or.w    d2,d1
            move.w  d1,4(a4)            ; side << 8 | step bit
            move.w  d3,d2
            lsr.w   #1,d2
            and.w   #63,d2              ; plane
            move.w  d2,6(a4)
            move.w  d0,d1               ; side
            move.w  d5,d0               ; x0
            bsr     invz
            move.w  d0,8(a4)            ; 1/z at x0
            move.w  4(a4),d1
            lsr.w   #8,d1
            move.w  6(a4),d2
            move.w  2(a4),d0            ; x1
            bsr     invz
            move.w  d0,10(a4)           ; 1/z at x1
            lea     12(a4),a4
            addq.w  #1,d6
            cmp.w   d7,d6
            blo     .sp
            bsr     stamp
            move.l  V_WBUF(a5),a4
            move.l  d0,O_TSPANS(a4)

            ; stage 2: spans -> runs of one shade level
            clr.w   V_NRUNS(a5)
            lea     O_SPANS(a4),a3
            lea     O_RUNS(a4),a2
            move.w  O_COUNT(a4),d7
            subq.w  #1,d7
.shade:     bsr     shadespan
            lea     12(a3),a3
            dbf     d7,.shade
            move.w  V_NRUNS(a5),O_NRUNS(a4)
            bsr     stamp
            move.l  d0,O_TRUNS(a4)
            ; ... and the line planes
            bsr     planes
            bsr     stamp
            move.l  d0,O_TPLANES(a4)
            ; stage 3: the mask's blit list
            bsr     masklist
            bsr     stamp
            move.l  V_WBUF(a5),a0
            move.l  d0,O_TEDGES(a0)

            ; the record, then hand it over; the host blits right after us
            move.w  V_PLANES(a5),O_EPLANES(a0)
            move.w  V_DRAW(a5),O_EDRAW(a0)
            move.w  V_NEDGES(a5),O_NEDGES(a0)
            move.w  V_LO(a5),O_LO(a0)
            move.w  V_HI(a5),O_HI(a0)
            move.w  V_SCALE(a5),O_ESCALE(a0)
            move.w  V_BAND(a5),O_EBAND(a0)
            move.w  V_PARTS(a5),O_EPARTS(a0)
            move.l  V_LIST(a5),d0
            move.l  d0,O_LIST(a0)
            move.l  d0,STATUS+ST_LIST
            move.w  V_DRAW(a5),d0
            addq.w  #1,d0
            move.w  d0,V_DRAWN(a5)
            move.w  V_PX(a5),O_EPX(a0)
            move.w  V_PY(a5),O_EPY(a0)
            move.w  V_ANG(a5),O_EANG(a0)
            move.w  V_SPACING(a5),O_ESPACING(a0)
            move.w  C_RAYS(a5),O_RAYS(a0)
            move.w  C_STEPS(a5),O_STEPS(a0)
            move.w  C_CELLS(a5),O_CELLS(a0)
            moveq   #0,d0
            cmpa.l  #OUT0,a0
            beq.s   .r0
            moveq   #1,d0
.r0:        move.w  d0,C_READY(a5)
            addq.l  #1,C_FRAME(a5)
.out:       movem.l (sp)+,d0-d7/a0-a6
            rts

; ---------------------------------------------------------------------------
; castp: cast, and when profiling, time it into PROF.
;   in d0.w = column. Keeps d7, a4-a6. Clobbers d0-d6, a0-a3.
; ---------------------------------------------------------------------------
castp:      tst.l   V_PROFP(a5)
            beq     cast                ; no profile: cast returns to our caller
            move.l  CUSTOM+VPOSR,-(sp)  ; start, VPOSR:VHPOSR
            move.w  d0,-(sp)
            bsr     cast                ; d2 = grid steps
            move.l  CUSTOM+VPOSR,d3     ; end
            move.l  V_PROFP(a5),a1
            move.w  (sp)+,(a1)+         ; column
            move.w  d2,(a1)+            ; steps
            move.l  (sp)+,(a1)+         ; start
            move.l  d3,(a1)+            ; end
            move.l  a1,V_PROFP(a5)
            addq.w  #1,PROF
            rts

; ---------------------------------------------------------------------------
; cast: one grid ray through column d0.w. Writes KEY[col], CELL[col].
;   Out: d2.w = grid steps. Keeps d7, a4-a6. Clobbers d0-d6, a0-a3.
; ---------------------------------------------------------------------------
cast:       move.w  d0,-(sp)
            add.w   d0,d0
            lea     UTAB,a1
            move.w  0(a1,d0.w),d1       ; u
            move.w  d1,d2
            muls.w  V_NSIN(a5),d1       ; u * -sin
            asl.l   #2,d1               ; (x << 2) >> 16 = x >> 14, rounded down
            swap    d1
            add.w   V_COS(a5),d1        ; dx = cos + u * -sin
            muls.w  V_COS(a5),d2        ; u * cos
            asl.l   #2,d2
            swap    d2
            add.w   V_SIN(a5),d2        ; dy = sin + u * cos

            ; map pointer: MAP + (my + 1) * 32 + mx + 1
            move.w  V_PY(a5),d4
            move.w  d4,d0
            lsr.w   #8,d0
            addq.w  #1,d0
            lsl.w   #5,d0
            move.w  V_PX(a5),d3
            move.w  d3,d5
            lsr.w   #8,d5
            addq.w  #1,d5
            add.w   d5,d0
            lea     MAP,a0
            adda.w  d0,a0
            and.w   #255,d3             ; fx
            and.w   #255,d4             ; fy

            ; x: d5 = |dx|, d3 = distance to the next x line, a2 = map step
            move.w  d1,d5
            bpl.s   .xp
            neg.w   d5
            move.w  #-1,a2
            bra.s   .xd
.xp:        neg.w   d3
            add.w   #256,d3
            move.w  #1,a2
.xd:        ; y: d6 = |dy|, d4 = distance to the next y line, a3 = map step
            move.w  d2,d6
            bpl.s   .yp
            neg.w   d6
            move.w  #-32,a3
            bra.s   .yd
.yp:        neg.w   d4
            add.w   #256,d4
            move.w  #32,a3
.yd:        mulu.w  d6,d3               ; A = distX * |dy|
            mulu.w  d5,d4               ; B = distY * |dx|
            ext.l   d5
            lsl.l   #8,d5               ; B step = |dx| * 256
            ext.l   d6
            lsl.l   #8,d6               ; A step = |dy| * 256
            moveq   #0,d2
.loop:      addq.w  #1,d2
            cmp.l   d4,d3
            bhs.s   .sy                 ; A >= B: cross the y line first
            add.l   d6,d3
            adda.l  a2,a0
            tst.b   (a0)
            beq.s   .loop
            moveq   #0,d1               ; side 0: an x = const plane
            bra.s   .hit
.sy:        add.l   d5,d4
            adda.l  a3,a0
            tst.b   (a0)
            beq.s   .loop
            moveq   #1,d1               ; side 1: a y = const plane

.hit:       add.w   d2,C_STEPS(a5)
            addq.w  #1,C_RAYS(a5)
            move.l  a0,d0
            sub.l   #MAP,d0
            move.w  d0,d3
            and.w   #31,d3
            subq.w  #1,d3               ; mx
            lsr.w   #5,d0
            subq.w  #1,d0               ; my
            tst.w   d1
            bne.s   .h1
            move.w  d0,d4               ; cell = my
            move.w  d3,d0               ; plane = mx ...
            move.w  a2,d6
            bra.s   .pl
.h1:        move.w  d3,d4               ; cell = mx, plane = my ...
            move.w  a3,d6
.pl:        moveq   #1,d5               ; step bit
            tst.w   d6
            bpl.s   .key
            addq.w  #1,d0               ; ... + 1 when stepping backwards
            moveq   #0,d5
.key:       lsl.w   #6,d1               ; key = ((side * 64 + plane) * 2) + step bit
            add.w   d0,d1
            add.w   d1,d1
            add.w   d5,d1
            move.w  (sp)+,d0            ; column
            move.w  d0,d3
            add.w   d3,d3
            lea     KEY,a1
            move.w  d1,0(a1,d3.w)
            lea     CELL,a1
            move.b  d4,0(a1,d0.w)
            rts

; ---------------------------------------------------------------------------
; refine: d0.w = xa, d1.w = xb, both cast. Splits between them until every
; span is one unbroken plane. Recursive. Keeps d7, a4-a6.
; ---------------------------------------------------------------------------
refine:     lea     KEY,a1
            move.w  d0,d2
            add.w   d2,d2
            move.w  d1,d3
            add.w   d3,d3
            move.w  0(a1,d2.w),d4       ; key at xa
            cmp.w   0(a1,d3.w),d4
            bne.s   .split
            lea     CELL,a1
            moveq   #0,d5
            move.b  0(a1,d0.w),d5
            moveq   #0,d6
            move.b  0(a1,d1.w),d6
            movem.w d0-d1,-(sp)
            bsr     unbroken
            movem.w (sp)+,d0-d1
            tst.w   d4
            bne.s   .ret                ; one unbroken plane between them
.split:     move.w  d1,d2
            sub.w   d0,d2
            cmp.w   #1,d2
            bne.s   .mid
            lea     STARTS,a1           ; neighbours: a span starts at xb
            move.w  V_NSTART(a5),d2
            add.w   d2,d2
            move.w  d1,0(a1,d2.w)
            addq.w  #1,V_NSTART(a5)
.ret:       rts
.mid:       move.w  d0,d2
            add.w   d1,d2
            lsr.w   #1,d2               ; xm
            movem.w d0-d2,-(sp)
            move.w  d2,d0
            bsr     castp
            movem.w (sp),d0-d2
            move.w  d2,d1
            bsr     refine              ; xa .. xm
            movem.w (sp)+,d0-d2
            move.w  d2,d0
            bra     refine              ; xm .. xb

; ---------------------------------------------------------------------------
; unbroken: d4.w = key, d5.w, d6.w = the two cells. Is the face whole between
; them? Every cell in between must be wall, with open space on the viewer's
; side. Out: d4.w = 1 yes, 0 no. Clobbers d0-d2, d5, d6, a0, a2.
; ---------------------------------------------------------------------------
unbroken:   cmp.w   d6,d5
            bls.s   .o
            exg     d5,d6
.o:         addq.w  #1,d5               ; lo = min + 1
            sub.w   d5,d6               ; count = max - lo
            ble.s   .yes
            move.w  d4,d0
            lsr.w   #1,d0
            and.w   #63,d0              ; plane
            moveq   #-1,d1              ; step +1: w = plane, v = w - 1
            btst    #0,d4
            bne.s   .s1
            subq.w  #1,d0               ; step -1: w = plane - 1, v = w + 1
            moveq   #1,d1
.s1:        lea     MAP,a0
            btst    #7,d4
            bne.s   .side1
            move.w  d5,d2               ; side 0: cells (w, c), c = lo ..
            addq.w  #1,d2
            lsl.w   #5,d2
            add.w   d0,d2
            addq.w  #1,d2
            adda.w  d2,a0
            move.w  #32,a2
            bra.s   .walk
.side1:     move.w  d0,d2               ; side 1: cells (c, w), c = lo ..
            addq.w  #1,d2
            lsl.w   #5,d2
            add.w   d5,d2
            addq.w  #1,d2
            adda.w  d2,a0
            move.w  #1,a2
            lsl.w   #5,d1               ; front cell is a row away
.walk:      subq.w  #1,d6
.c:         addq.w  #1,C_CELLS(a5)
            tst.b   (a0)
            beq.s   .no                 ; a gap in the wall
            tst.b   0(a0,d1.w)
            bne.s   .no                 ; hidden behind a nearer wall
            adda.l  a2,a0
            dbf     d6,.c
.yes:       moveq   #1,d4
            rts
.no:        moveq   #0,d4
            rts

; ---------------------------------------------------------------------------
; invz: 1/z (4.12) of a plane at a column.
;   in d0.w = column, d1.w = side, d2.w = plane. Out d0.w. Clobbers d0-d4, a1.
; ---------------------------------------------------------------------------
invz:       add.w   d0,d0
            lea     UTAB,a1
            move.w  0(a1,d0.w),d3       ; u
            tst.w   d1
            bne.s   .y
            muls.w  V_NSIN(a5),d3
            asl.l   #2,d3
            swap    d3
            add.w   V_COS(a5),d3        ; dx
            move.w  V_PX(a5),d4
            bra.s   .d
.y:         muls.w  V_COS(a5),d3
            asl.l   #2,d3
            swap    d3
            add.w   V_SIN(a5),d3        ; dy
            move.w  V_PY(a5),d4
.d:         tst.w   d3
            bpl.s   .dp
            neg.w   d3
.dp:        lsl.w   #8,d2
            sub.w   d4,d2               ; plane * 256 - pos
            bpl.s   .np
            neg.w   d2
.np:        cmp.w   #RECIP_MIN,d2
            bhs.s   .n1
            move.w  #RECIP_MIN,d2
.n1:        cmp.w   #RECIP_MAX,d2
            bls.s   .n2
            move.w  #RECIP_MAX,d2
.n2:        add.w   d2,d2
            lea     RECIP,a1
            mulu.w  0(a1,d2.w),d3       ; |d| * 1/distance
            lsl.l   #2,d3
            swap    d3                  ; >> 14
            move.w  d3,d0
            rts

; ---------------------------------------------------------------------------
; stamp: the beam position, VPOSR:VHPOSR. A long read is two reads: when the
; beam goes from line 255 to 256 between them it reads line 0, so read VPOSR
; again and retry if it moved. Out d0.l. Clobbers d1.
; ---------------------------------------------------------------------------
stamp:      move.l  CUSTOM+VPOSR,d0
            move.w  CUSTOM+VPOSR,d1
            swap    d0
            cmp.w   d0,d1
            bne.s   stamp
            swap    d0
            rts

; ---------------------------------------------------------------------------
; shadespan: one span (a3) into runs of one level, written at a2 (advanced).
; The thresholds of the wall's angle are a row of TH: level >= L exactly when
; 1/z >= TH[L]. 1/z is linear in x along the span and the level goes one way,
; so only the ends and the crossings are computed:
;   rising:  first column with level >= L = x0 + ceil((TH - iz0) n / d)
;   falling: last column with level >= L  = x0 + floor((iz0 - TH) n / d)
; n = x1 - x0, d = |iz1 - iz0|. Keeps d7, a2 (advanced), a3-a5.
; Clobbers d0-d6, a0, a1, a6.
; ---------------------------------------------------------------------------
shadespan:  move.w  V_COS(a5),d1        ; x plane: |cos|
            btst    #0,4(a3)            ; side is bit 8 of the word: bit 0 of its high byte
            beq.s   .c
            move.w  V_SIN(a5),d1        ; y plane: |sin|
.c:         tst.w   d1
            bpl.s   .cp
            neg.w   d1
.cp:        add.w   #128,d1
            and.w   #$FF00,d1           ; row (|v| in 64ths, rounded) * 256 bytes
            lea     TH+128,a6           ; +128: every threshold read is in reach of a d8
            adda.w  d1,a6
            move.w  (a3),d6             ; x0
            move.w  2(a3),d5
            sub.w   d6,d5               ; n
            move.w  8(a3),d4            ; iz0
            move.w  d4,d0
            bsr     level
            move.w  d0,d2               ; cur = L0
            tst.w   d5
            beq     .one
            move.w  10(a3),d0
            bsr     level               ; L1
            cmp.w   d2,d0
            beq     .one
            move.w  d0,a1               ; L1 (movea keeps the flags)
            move.w  d6,a0               ; start = x0
            bcs     .fall               ; L1 < L0: falling to the right

            moveq   #0,d3               ; rising: d = iz1 - iz0
            move.w  10(a3),d3
            sub.w   d4,d3
            move.w  d2,d1               ; L = L0
.rl:        addq.w  #1,d1
            move.w  d1,d0
            add.w   d0,d0
            move.w  -128(a6,d0.w),d0    ; TH[L]
            sub.w   d4,d0               ; TH - iz0 > 0
            mulu.w  d5,d0
            add.l   d3,d0
            subq.l  #1,d0
            divu.w  d3,d0               ; ceil(... / d) <= n
            add.w   d6,d0               ; b
            cmp.w   a0,d0
            bls.s   .rn                 ; nothing of level cur before b
            move.w  a0,(a2)+
            move.w  d0,a0               ; start = b
            subq.w  #1,d0
            move.w  d0,(a2)+
            move.w  d2,(a2)+
            addq.w  #1,V_NRUNS(a5)
.rn:        move.w  d1,d2               ; cur = L
            cmp.w   a1,d1
            blo.s   .rl
            bra.s   .end

.fall:      moveq   #0,d3               ; falling: d = iz0 - iz1
            move.w  d4,d3
            sub.w   10(a3),d3
            move.w  d2,d1               ; L = L0
.fl:        move.w  d1,d0
            add.w   d0,d0
            move.w  -128(a6,d0.w),d0    ; TH[L] <= iz0
            neg.w   d0
            add.w   d4,d0               ; iz0 - TH
            mulu.w  d5,d0
            divu.w  d3,d0               ; floor(... / d) < n
            add.w   d6,d0               ; e
            cmp.w   a0,d0
            blo.s   .fn                 ; e < start: no column of level cur left
            move.w  a0,(a2)+
            move.w  d0,(a2)+
            move.w  d2,(a2)+
            addq.w  #1,V_NRUNS(a5)
            addq.w  #1,d0
            move.w  d0,a0               ; start = e + 1
.fn:        subq.w  #1,d1
            move.w  d1,d2               ; cur = L - 1
            cmp.w   a1,d1
            bhi.s   .fl
            bra.s   .end

.one:       move.w  d6,a0
.end:       move.w  a0,(a2)+            ; the last run: start .. x1
            move.w  2(a3),(a2)+
            move.w  d2,(a2)+
            addq.w  #1,V_NRUNS(a5)
            rts

; ---------------------------------------------------------------------------
; level: the largest L with TH[L] <= d0.w, a 7-step binary search.
;   in d0.w = 1/z, a6 = the row + 128. Out d0.w = level. Clobbers d1.
; ---------------------------------------------------------------------------
level:      moveq   #0,d1               ; 2L
            cmp.w   (a6),d0             ; TH[L + 64]
            blo.s   .1
            move.w  #128,d1
.1:         cmp.w   -64(a6,d1.w),d0     ; TH[L + 32]
            blo.s   .2
            add.w   #64,d1
.2:         cmp.w   -96(a6,d1.w),d0     ; + 16
            blo.s   .3
            add.w   #32,d1
.3:         cmp.w   -112(a6,d1.w),d0    ; + 8
            blo.s   .4
            add.w   #16,d1
.4:         cmp.w   -120(a6,d1.w),d0    ; + 4
            blo.s   .5
            addq.w  #8,d1
.5:         cmp.w   -124(a6,d1.w),d0    ; + 2
            blo.s   .6
            addq.w  #4,d1
.6:         cmp.w   -126(a6,d1.w),d0    ; + 1
            blo.s   .7
            addq.w  #2,d1
.7:         move.w  d1,d0
            lsr.w   #1,d0
            rts

; ---------------------------------------------------------------------------
; planes: the line planes from the runs (a4 = this run's buffer). Each level
; is one word per plane, locked to column 0, so a run is its pattern word
; masked into its first and last words and moved into the ones between.
; Clobbers d0-d7, a0-a3, a6.
; ---------------------------------------------------------------------------
planes:     move.l  V_LINEP(a5),a0      ; planes 64 bytes apart
            move.w  V_PLANES(a5),d0
            subq.w  #1,d0
            moveq   #0,d1
.clr:       moveq   #9,d2               ; 40 bytes = 10 longs
.cl:        move.l  d1,(a0)+
            dbf     d2,.cl
            lea     24(a0),a0
            dbf     d0,.clr
            lea     O_RUNS(a4),a3
            move.w  O_NRUNS(a4),d7
            subq.w  #1,d7
            bmi.s   .done
.run:       movem.w (a3)+,d0-d2         ; x0, x1, level
            move.w  d0,d3
            and.w   #15,d3
            moveq   #-1,d4
            lsr.w   d3,d4               ; first word: $FFFF >> (x0 & 15)
            move.w  d1,d3
            and.w   #15,d3
            moveq   #15,d5
            sub.w   d3,d5
            moveq   #-1,d3
            lsl.w   d5,d3               ; last word: $FFFF << (15 - (x1 & 15))
            lsr.w   #4,d0               ; w0
            lsr.w   #4,d1
            sub.w   d0,d1               ; w1 - w0
            bne.s   .wide1
            and.w   d3,d4               ; one word: both masks
.wide1:     add.w   d0,d0
            lsl.w   #3,d2               ; level * 8 bytes
            lea     PAT,a1
            adda.w  d2,a1
            move.l  V_LINEP(a5),a0
            adda.w  d0,a0
            move.w  V_PLANES(a5),d6
            subq.w  #1,d6
.pl:        move.w  (a1)+,d2            ; this plane's pattern
            move.l  a0,a6
            move.w  d2,d5
            and.w   d4,d5
            or.w    d5,(a6)+            ; first (or only) word
            tst.w   d1
            beq.s   .np
            move.w  d1,d0
            subq.w  #2,d0               ; words between - 1
            bmi.s   .last
.mid:       move.w  d2,(a6)+
            dbf     d0,.mid
.last:      and.w   d3,d2
            or.w    d2,(a6)
.np:        lea     64(a0),a0
            dbf     d6,.pl
            dbf     d7,.run
.done:      rts

; ---------------------------------------------------------------------------
; masklist: the mask's blit list for this run's buffer (twin: maskListI).
; Ceiling rows of the span ends, the band, area blits, the line setup, one
; line blit per edge, the fill; a 0 ends the list.
; ---------------------------------------------------------------------------
masklist:   move.l  V_WBUF(a5),a4
            clr.w   V_NEDGES(a5)
            moveq   #HALF,d0
            move.l  #HALF*4096+2048,d6  ; round((HALF - K iz / 4096) / scale), scale 1:
            moveq   #12,d5              ; (HALF 4096 + 2048 - K iz) >> 12
            cmp.w   #2,V_SCALE(a5)
            bne.s   .s1
            moveq   #HALF/2,d0
            move.l  #HALF*4096+4096,d6  ; scale 2: (... + 4096 - K iz) >> 13
            moveq   #13,d5
.s1:        move.w  d0,V_ROWS(a5)
            move.w  d0,d4               ; band: lo = rows, hi = 0
            moveq   #0,d3
            lea     CEIL,a0
            lea     O_SPANS(a4),a3
            move.w  O_COUNT(a4),d7
            subq.w  #1,d7
.cl:        move.w  8(a3),d0
            mulu.w  #KZ,d0
            move.l  d6,d1
            sub.l   d0,d1
            asr.l   d5,d1               ; c0
            move.w  d1,(a0)+
            bsr     band
            move.w  10(a3),d0
            mulu.w  #KZ,d0
            move.l  d6,d1
            sub.l   d0,d1
            asr.l   d5,d1               ; c1
            move.w  d1,(a0)+
            bsr     band
            lea     12(a3),a3
            dbf     d7,.cl
            tst.w   V_BAND(a5)
            bne.s   .bd
            moveq   #0,d4               ; no band: every row
            move.w  V_ROWS(a5),d3
            bra.s   .bs
.bd:        cmp.w   d4,d3
            bgt.s   .bs
            move.w  d4,d3               ; every column the same: no edges
.bs:        move.w  d4,V_LO(a5)
            move.w  d3,V_HI(a5)

            move.l  V_LIST(a5),a2
            move.l  V_MASKP(a5),a1
            tst.w   d4                  ; all open above the highest ceiling
            beq.s   .a1
            moveq   #0,d0
            move.w  d4,d1
            move.w  #$FF,d2
            bsr     area
.a1:        move.w  V_HI(a5),d0         ; all wall below the lowest
            move.w  V_ROWS(a5),d1
            sub.w   d0,d1
            ble.s   .a2
            moveq   #0,d2
            bsr     area
.a2:        move.w  V_LO(a5),d0         ; the band itself, cleared
            move.w  V_HI(a5),d1
            sub.w   d0,d1
            ble     .end                ; no band: no edges, no fill
            moveq   #0,d2
            bsr     area
            cmp.w   #1,V_PARTS(a5)
            beq     .end
            move.w  #6,(a2)+            ; line setup
            move.l  #$0044FFFF,(a2)+
            move.l  #$0046FFFF,(a2)+
            move.l  #$00748000,(a2)+
            move.l  #$0072FFFF,(a2)+
            move.l  #$00600000+STRIDE,(a2)+
            move.l  #$00660000+STRIDE,(a2)+

            lea     O_SPANS(a4),a3      ; the edges
            lea     CEIL,a6
            move.w  O_COUNT(a4),d7
            subq.w  #1,d7
            clr.w   V_PREV(a5)
.e:         move.w  (a6),d1
            bsr     clamp               ; a = clamp(c0)
            cmp.w   V_PREV(a5),d1
            beq.s   .nv
            move.w  d1,d3               ; a step between columns: x0 - 1, prev .. a
            move.w  V_PREV(a5),d1
            move.w  (a3),d0
            subq.w  #1,d0
            move.w  d0,d2
            bsr     rowsof
            bsr     line
.nv:        move.w  (a6),d1             ; the sloped top edge: c0 .. c1
            move.w  2(a6),d3
            cmp.w   d1,d3
            beq.s   .ns
            bsr     rowsof
            move.w  (a3),d0
            move.w  2(a3),d2
            cmp.w   d1,d3
            blt.s   .fa
            subq.w  #1,d0               ; rising: one column left
            subq.w  #1,d2
.fa:        subq.w  #1,d1               ; both: one row up
            subq.w  #1,d3
            bsr     line
.ns:        move.w  2(a6),d1
            bsr     clamp
            move.w  d1,V_PREV(a5)
            addq.l  #4,a6
            lea     12(a3),a3
            dbf     d7,.e
            move.w  V_PREV(a5),d1       ; the right screen edge: prev .. 0
            beq.s   .nr
            moveq   #0,d3
            move.w  #W-1,d0
            move.w  d0,d2
            move.w  V_LO(a5),d4
            move.w  V_HI(a5),d5
            cmp.w   d1,d5
            ble.s   .r1
            move.w  d1,d5
.r1:        bsr     line
.nr:        cmp.w   #2,V_PARTS(a5)
            beq.s   .end
            move.w  #11,(a2)+           ; the fill: descending, exclusive
            move.l  #$004009F0,(a2)+
            move.l  #$00420012,(a2)+
            move.l  #$0044FFFF,(a2)+
            move.l  #$0046FFFF,(a2)+
            move.w  V_HI(a5),d0
            subq.w  #1,d0
            mulu.w  #STRIDE,d0
            add.l   a1,d0
            add.l   #STRIDE-2,d0        ; the band's last word
            move.w  #$050,(a2)+
            swap    d0
            move.w  d0,(a2)+
            move.w  #$052,(a2)+
            swap    d0
            move.w  d0,(a2)+
            move.w  #$054,(a2)+
            swap    d0
            move.w  d0,(a2)+
            move.w  #$056,(a2)+
            swap    d0
            move.w  d0,(a2)+
            move.l  #$00640000,(a2)+
            move.l  #$00660000,(a2)+
            move.w  #$058,(a2)+
            move.w  V_HI(a5),d0
            sub.w   V_LO(a5),d0
            lsl.w   #6,d0
            or.w    #STRIDE/2,d0
            move.w  d0,(a2)+
.end:       clr.w   (a2)+
            rts

; band: d1.w = a ceiling row; clamps it to 0..rows into d0 and widens the
; band (d4 = lo, d3 = hi). Keeps d1.
band:       move.w  d1,d0
            bpl.s   .p
            moveq   #0,d0
.p:         cmp.w   V_ROWS(a5),d0
            ble.s   .q
            move.w  V_ROWS(a5),d0
.q:         cmp.w   d4,d0
            bge.s   .r
            move.w  d0,d4
.r:         cmp.w   d3,d0
            ble.s   .s
            move.w  d0,d3
.s:         rts

; clamp: d1.w into 0..rows.
clamp:      tst.w   d1
            bpl.s   .p
            moveq   #0,d1
            rts
.p:         cmp.w   V_ROWS(a5),d1
            ble.s   .q
            move.w  V_ROWS(a5),d1
.q:         rts

; rowsof: the rows a line between rows d1 and d3 may draw, inside the band:
; d4 = max(lo, min), d5 = min(hi, max). Keeps d1, d3.
rowsof:     move.w  d1,d4
            cmp.w   d3,d4
            ble.s   .a
            move.w  d3,d4
.a:         move.w  d1,d5
            cmp.w   d3,d5
            bge.s   .b
            move.w  d3,d5
.b:         cmp.w   V_LO(a5),d4
            bge.s   .c
            move.w  V_LO(a5),d4
.c:         cmp.w   V_HI(a5),d5
            ble.s   .d
            move.w  V_HI(a5),d5
.d:         rts

; area: one-channel blit of d1.w rows from row d0.w, minterm d2.w (a1 = plane).
area:       move.w  #6,(a2)+
            move.w  #$040,(a2)+
            or.w    #$0100,d2
            move.w  d2,(a2)+
            move.l  #$00420000,(a2)+
            mulu.w  #STRIDE,d0
            add.l   a1,d0
            move.w  #$054,(a2)+
            swap    d0
            move.w  d0,(a2)+
            move.w  #$056,(a2)+
            swap    d0
            move.w  d0,(a2)+
            move.l  #$00660000,(a2)+
            move.w  #$058,(a2)+
            lsl.w   #6,d1
            or.w    #STRIDE/2,d1
            move.w  d1,(a2)+
            rts

; ---------------------------------------------------------------------------
; line: one edge line, (d0, d1) - (d2, d3), keeping only rows d4 <= y < d5,
; as a blit (11 writes) at a2 (advanced; nothing if no pixel is left).
; The blitter walks top to bottom, one pixel per row. Before step i it has
; taken k(i) = floor((e0 + 4m (i - 1)) / 4M) + 1 minor steps (M = major,
; m = minor, e0 = 4m - 2M), so a clipped line starts in closed form.
; Twin: planRowsI + lineBlit. Keeps d7, a1, a3-a6. Clobbers d0-d6.
; ---------------------------------------------------------------------------
line:       cmp.w   d1,d3
            beq     .none               ; horizontal: no pixel
            cmp.w   d5,d4
            bge     .none               ; no rows
            cmp.w   d1,d3
            bgt.s   .ord
            exg     d0,d2
            exg     d1,d3
.ord:       move.w  d0,V_LX1(a5)
            move.w  d1,V_LY1(a5)
            move.w  d3,V_LY2(a5)
            move.w  d4,V_LLO(a5)
            move.w  d5,V_LHI(a5)
            sub.w   d0,d2               ; dx
            sub.w   d1,d3               ; dy > 0
            moveq   #0,d6
            tst.w   d2
            bpl.s   .r
            neg.w   d2
            moveq   #1,d6               ; left
.r:         cmp.w   d3,d2
            blo.s   .ym
            bset    #1,d6               ; x major: M = |dx|, m = dy
            exg     d2,d3
.ym:        move.w  d6,V_LF(a5)
            move.w  d3,V_LM(a5)
            move.w  d2,V_Lm(a5)
            add.w   d2,d2
            add.w   d2,d2
            add.w   d3,d3
            sub.w   d3,d2
            move.w  d2,V_LE0(a5)        ; e0 = 4m - 2M
            clr.w   V_LI0(a5)
            move.w  V_LM(a5),V_LIL(a5)
            clr.w   V_LK0(a5)
            move.w  V_LY1(a5),d0
            cmp.w   V_LLO(a5),d0
            blt.s   .clip
            move.w  V_LY2(a5),d0
            cmp.w   V_LHI(a5),d0
            blt     .plan               ; all its rows are in: no clipping
.clip:      btst    #1,d6
            bne.s   .cx
            move.w  V_LLO(a5),d0        ; y major: row = y1 + i
            sub.w   V_LY1(a5),d0
            bpl.s   .y1
            moveq   #0,d0
.y1:        cmp.w   V_LM(a5),d0
            bgt     .none
            move.w  d0,V_LI0(a5)
            add.w   V_LY1(a5),d0
            cmp.w   V_LHI(a5),d0
            bge     .none
            move.w  V_LHI(a5),d0
            subq.w  #1,d0
            sub.w   V_LY1(a5),d0
            cmp.w   V_LM(a5),d0
            ble.s   .y2
            move.w  V_LM(a5),d0
.y2:        move.w  d0,V_LIL(a5)
            move.w  V_LI0(a5),d0
            bsr     kof
            move.w  d0,V_LK0(a5)
            bra     .plan
.cx:        move.w  V_LLO(a5),d0        ; x major: row = y1 + k(i)
            sub.w   V_LY1(a5),d0        ; D: rows to skip
            ble.s   .x1
            subq.w  #1,d0
            move.w  V_LM(a5),d1
            add.w   d1,d1
            add.w   d1,d1
            muls.w  d1,d0
            move.w  V_LE0(a5),d1
            ext.l   d1
            sub.l   d1,d0
            move.w  V_Lm(a5),d1
            add.w   d1,d1
            add.w   d1,d1
            bsr     cdivs               ; i0 = 1 + ceil((4M (D - 1) - e0) / 4m)
            addq.w  #1,d0
            bpl.s   .x2
.x1:        moveq   #0,d0
.x2:        cmp.w   V_LM(a5),d0
            bgt     .none
            move.w  d0,V_LI0(a5)
            bsr     kof
            move.w  d0,V_LK0(a5)
            add.w   V_LY1(a5),d0
            cmp.w   V_LHI(a5),d0
            bge     .none
            move.w  V_LHI(a5),d0
            subq.w  #1,d0
            sub.w   V_LY1(a5),d0        ; h1: k may go up to it
            cmp.w   V_Lm(a5),d0
            bge.s   .plan               ; every row left is in
            move.w  V_LM(a5),d1
            add.w   d1,d1
            add.w   d1,d1
            muls.w  d1,d0
            move.w  V_LE0(a5),d1
            ext.l   d1
            sub.l   d1,d0
            move.w  V_Lm(a5),d1
            add.w   d1,d1
            add.w   d1,d1
            bsr     cdivs               ; last step = ceil((4M h1 - e0) / 4m)
            cmp.w   V_LM(a5),d0
            bgt.s   .plan
            move.w  d0,V_LIL(a5)

.plan:      move.w  V_LF(a5),d6
            move.w  V_LI0(a5),d4
            move.w  V_LK0(a5),d5
            move.w  V_LX1(a5),d0
            move.w  V_LY1(a5),d1
            btst    #1,d6
            bne.s   .px
            add.w   d4,d1               ; y major: y = y1 + i0, x = x1 +- k0
            move.w  d5,d2
            bra.s   .pp
.px:        add.w   d5,d1               ; x major: y = y1 + k0, x = x1 +- i0
            move.w  d4,d2
.pp:        btst    #0,d6
            beq.s   .pr
            neg.w   d2
.pr:        add.w   d2,d0               ; first pixel: (d0, d1)
            move.w  V_Lm(a5),d2
            add.w   d2,d2
            add.w   d2,d2
            mulu.w  d4,d2
            move.w  V_LM(a5),d3
            add.w   d3,d3
            add.w   d3,d3
            mulu.w  d5,d3
            sub.l   d3,d2
            move.w  V_LE0(a5),d3
            ext.l   d3
            add.l   d3,d2               ; error there: e0 + 4m i0 - 4M k0
            move.w  V_LIL(a5),d3
            sub.w   d4,d3
            addq.w  #1,d3               ; steps
            add.w   #16,d0              ; + the padding word
            move.w  d0,d4
            and.w   #15,d4
            ror.w   #4,d4
            or.w    #$0B4A,d4           ; BLTCON0: A, C, D; D = A xor C
            moveq   #3,d5               ; BLTCON1: LINE + SING
            btst    #1,d6
            beq.s   .c1y
            or.w    #$10,d5             ; x major: SUD
            btst    #0,d6
            beq.s   .c1s
            or.w    #$04,d5             ; ... left: AUL
            bra.s   .c1s
.c1y:       btst    #0,d6
            beq.s   .c1s
            or.w    #$08,d5             ; y major, left: SUL
.c1s:       tst.w   d2
            bpl.s   .c1p
            or.w    #$40,d5             ; error < 0: SIGN
.c1p:       lsr.w   #4,d0
            add.w   d0,d0
            mulu.w  #STRIDE,d1
            add.w   d0,d1
            add.l   a1,d1               ; address of the first pixel's word
            move.w  #11,(a2)+
            move.w  #$040,(a2)+
            move.w  d4,(a2)+
            move.w  #$042,(a2)+
            move.w  d5,(a2)+
            move.l  #$00500000,(a2)+
            move.w  #$052,(a2)+
            move.w  d2,(a2)+
            move.w  V_Lm(a5),d0
            add.w   d0,d0
            add.w   d0,d0
            move.w  #$062,(a2)+
            move.w  d0,(a2)+            ; BMOD = 4m
            move.w  V_LM(a5),d4
            add.w   d4,d4
            add.w   d4,d4
            sub.w   d4,d0
            move.w  #$064,(a2)+
            move.w  d0,(a2)+            ; AMOD = 4m - 4M
            swap    d1
            move.w  #$048,(a2)+
            move.w  d1,(a2)+
            move.w  #$054,d4
            swap    d1
            move.w  #$04A,(a2)+
            move.w  d1,(a2)+
            swap    d1
            move.w  d4,(a2)+
            move.w  d1,(a2)+
            swap    d1
            move.w  #$056,(a2)+
            move.w  d1,(a2)+
            move.w  #$058,(a2)+
            lsl.w   #6,d3
            addq.w  #2,d3
            move.w  d3,(a2)+            ; BLTSIZE: steps x 2 words
            addq.w  #1,V_NEDGES(a5)
.none:      rts

; kof: k(i), in d0.w = i. Out d0.w. Clobbers d1.
kof:        subq.w  #1,d0
            move.w  V_Lm(a5),d1
            add.w   d1,d1
            add.w   d1,d1
            muls.w  d1,d0
            move.w  V_LE0(a5),d1
            ext.l   d1
            add.l   d1,d0
            move.w  V_LM(a5),d1
            add.w   d1,d1
            add.w   d1,d1
            bsr.s   fdivs
            addq.w  #1,d0
            rts

; fdivs: d0.w = floor(d0.l / d1.w), d1 > 0. divs rounds towards zero.
fdivs:      divs.w  d1,d0
            btst    #31,d0              ; remainder < 0: rounded up, take one off
            beq.s   .ok
            subq.w  #1,d0
.ok:        rts

; cdivs: d0.w = ceil(d0.l / d1.w), d1 > 0.
cdivs:      divs.w  d1,d0
            swap    d0
            tst.w   d0                  ; remainder > 0: rounded down, add one
            ble.s   .le
            swap    d0
            addq.w  #1,d0
            rts
.le:        swap    d0
            rts

emptylist:  dc.w    0

            cnop    0,2
rayend:
