; ---------------------------------------------------------------------------
; mazeray: the maze's frame on the 68000 (ASCO fxtests, test 10, stages 1-2)
;
; Stage 1: casts sparse grid rays, bisects where neighbours hit different (or
; broken) wall planes, and writes the span list.
; Stage 2: cuts the spans into runs of one shade level (no work per column:
; the level only goes one way along a flat plane, so one divide per level
; boundary), then writes the line planes from the runs' dither patterns.
; Bit-exact twin: tests/maze-live/fixed.ts (buildSpansI, shadeRunsI,
; linePlanesI). Layout: tests/maze-live/asmmap.ts (same numbers as below).
;
; Run as the host's per-frame hook (ST_HOOK): the host calls it inside its
; vertical blank and times it (ST_HSTART / ST_HEND). JS writes the pose into
; the control block each frame (it stands in for the joystick) and reads the
; span list back. The output is double buffered: a run writes one buffer and
; only then points READY at it, so a reader always gets a whole list - also
; when a run is longer than the time to the next frame.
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
O_COUNT     equ     $40
O_SPANS     equ     $42
O_NRUNS     equ     $1000
O_RUNS      equ     $1002
O_PLANES    equ     $1800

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
C_PLANES    equ     32
; private (64 up): counters while a run is going, copied into its buffer at the end
C_RAYS      equ     64
C_STEPS     equ     66
C_CELLS     equ     68
V_SPACING   equ     70
V_PX        equ     72          ; latched pose, 8.8
V_PY        equ     74
V_COS       equ     76          ; 2.14
V_SIN       equ     78
V_NSIN      equ     80          ; -sin
V_NSTART    equ     82          ; span starts written
V_NXS       equ     84          ; sparse columns
V_ANG       equ     86
V_PLANES    equ     88          ; playfield-1 planes this run: 2 or 3
V_NRUNS     equ     90          ; runs written
V_PROFP     equ     92          ; .l profile write pointer, 0 = off
V_WBUF      equ     96          ; .l the buffer this run writes

MAGIC       equ     $4D5A5259   ; 'MZRY'
VERSION     equ     3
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
            bsr     stamp
            move.l  V_WBUF(a5),a0
            move.l  d0,O_TSTART(a0)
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

            ; the header, then hand the buffer over
            move.l  V_WBUF(a5),a0
            move.w  V_PLANES(a5),O_EPLANES(a0)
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
planes:     lea     O_PLANES(a4),a0
            move.w  V_PLANES(a5),d0
            mulu.w  #10,d0              ; 40 bytes a plane = 10 longs
            subq.w  #1,d0
            moveq   #0,d1
.clr:       move.l  d1,(a0)+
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
            lea     O_PLANES(a4),a0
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
.np:        lea     40(a0),a0
            dbf     d6,.pl
            dbf     d7,.run
.done:      rts

            cnop    0,2
rayend:
