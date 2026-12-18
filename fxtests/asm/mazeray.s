; ---------------------------------------------------------------------------
; mazeray: the maze's whole frame on the 68000 (ASCO fxtests, test 10)
;
; Stage 1: casts sparse grid rays, bisects where neighbours hit different (or
; broken) wall planes, and writes the span list.
; Stage 2: cuts the spans into runs of one shade level (no work per column:
; the level only goes one way along a flat plane, so one divide per level
; boundary), then writes the line planes from the runs' dither patterns.
; Stage 3: the mask's edge lines (closed-form Bresenham clipping) and the
; blit list; and the frame: which buffer is shown (copper list) and which one
; is drawn.
; Stage 5: CPU and blitter in parallel. Three buffers: one shown, one whose
; blit list the blitter works through, one the CPU draws. The CPU feeds the
; blitter itself, a blit at a time, whenever it finds it idle between rays
; (FEED), so last frame's blits run while this frame is cast. A list that is
; not done when the CPU is waits for it then (drain); a frame with time left
; at the end starts on the new list right away.
; Path mode (CTL MODE = 1): the pose and the span list come from a path baked
; by the page (tests/maze-live/path.ts), unpacked once at load (none, LZ4 or
; LZG); per frame the spans are only expanded and their 1/z recomputed. The
; rays are not cast. Everything after the span list is the same as live.
; Roll mode (CTL RMODE = 1, test 12): the view rolled around its axis by
; CTL ROLL (-68..68 of 1024). The drawing does part of it: 400 buffer columns,
; the rays' x zoom (the camera's right vector scaled by cos roll once a frame),
; the roof and floor edges moved (2 multiplies per span end), both outlines in
; one full-height mask (180 rows of 52 bytes), line planes of 52 bytes. The
; copper does the rest: a per-line horizontal shear, in the copper list this
; code writes for each buffer when the roll changes (rollcop).
; Bit-exact twin: tests/maze-live/fixed.ts (buildSpansI, shadeRunsI,
; linePlanesI, maskListI), roll mode tests/maze-roll/fixed-roll.ts.
; Layout: tests/maze-live/asmmap.ts.
;
; Run as the host's per-frame hook (ST_HOOK): the host calls it inside its
; vertical blank; the host's own blit list is left empty. JS only writes the
; pose and the settings into the control block (it stands in for the joystick
; and the options). A run shows the newest finished buffer (copper list +
; COPJMP1, only while still in the vertical blank), then draws one that is
; neither shown nor waiting for blits. The run's record (span list, runs, work
; counts, beam stamps) is double buffered: READY points at the last finished
; one, for JS to check.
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
U4          equ     $028400         ; roll mode: u of the 400 buffer columns (JS writes it)
PAT         equ     $029000
STARTS      equ     $029400         ; per-column scratch, sized for 400 columns
KEY         equ     $029800
CELL        equ     $029C00
XS          equ     $029E00
TH          equ     $02A000
CEIL        equ     $02E200         ; roof rows of the span ends (2 words a span)
FLR         equ     $02E900         ; roll mode: floor rows of the span ends
BL0         equ     $048000
BL1         equ     $050000
BL2         equ     $058000
DMACONR     equ     $002
FEEDEND     equ     300         ; feed the new list in the frame's spare time up to this line
STATUS      equ     $07F800
ST_LIST     equ     10
COP1LC      equ     $080
COPJMP1     equ     $088
LATE        equ     40          ; a run starting at this line or later is skipped
HALF        equ     90
KZ          equ     114         ; FOCAL / 2
STRIDE      equ     42          ; mask row: padding word + 20 words
RSTRIDE     equ     52          ; roll mode: padding word + 25 words
RW          equ     400         ; roll mode: buffer columns
RROWS       equ     180         ; roll mode: mask rows (full height)
RFETCH      equ     42          ; roll mode: bytes a line fetches (21 words, one more than shown)
ROLLMAX     equ     68
FIRSTLINE   equ     $2C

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
O_TDRAIN    equ     56          ; .l stamp after waiting for last frame's blits
O_EMODE     equ     60          ; 0 = live, 1 = path
O_PFRAME    equ     62          ; path mode: the path frame this run played
O_TCOP      equ     64          ; .l stamp after the copper list (roll mode; else right after O_TEDGES)
O_EROLL     equ     68          ; the roll this run drew
O_ERMODE    equ     70          ; 0 = test 10's layout, 1 = roll
O_COUNT     equ     $48
O_SPANS     equ     $4A
O_NRUNS     equ     $1400
O_RUNS      equ     $1402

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
C_SKIPS     equ     24          ; .l runs that found no buffer free to draw
C_SHOWS     equ     28          ; .l buffers shown
C_PLANES    equ     32
C_SCALE     equ     34          ; mask rows: 1 = 90, 2 = 45 (each shown twice)
C_BAND      equ     36          ; 1 = clear, draw and fill only the band between the ceilings
C_PARTS     equ     38          ; 0 = whole list, 1 = clears only, 2 = clears and lines
C_COP0      equ     40          ; .l copper list of buffer 0, 1, 2
C_LINE0     equ     52          ; .l line planes of buffer 0, 1, 2 (planes 64 bytes apart)
C_MASK0     equ     64          ; .l mask plane of buffer 0, 1, 2
C_HOOKS     equ     76          ; .l times the hook ran
C_MODE      equ     80          ; 0 = live (rays), 1 = path
C_PATHGEN   equ     82          ; bumped by JS: (re)load the path
C_PACKER    equ     84          ; 0 = none, 1 = LZ4, 2 = LZG
C_PLOADED   equ     86          ; out: PATHGEN of the path loaded
C_PDATA     equ     88          ; .l the packed path
C_PLEN      equ     92          ; .l its length in bytes
C_PBUF      equ     96          ; .l where it is unpacked
C_UNPCC     equ     100         ; .l out: colour clocks the last load took
C_PFRAMES   equ     104         ; out: frames in the path
C_RMODE     equ     106         ; 0 = test 10's layout, 1 = roll (test 12)
C_ROLL      equ     108         ; roll mode: the roll, -68..68 (1024 a turn)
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
V_SHOWN     equ     164         ; buffer on show + 1 (0 = none yet)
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
V_CELLP     equ     224         ; .l the camera's cell in MAP (per frame, for every ray)
V_MX0       equ     228         ; the camera's cell
V_MY0       equ     230
V_FXN       equ     232         ; distance to the next x line going left: fx (8.8 fraction)
V_FXP       equ     234         ; ... going right: 256 - fx
V_FYN       equ     236
V_FYP       equ     238
V_READYB    equ     240         ; finished buffer waiting to be shown + 1
V_PEND      equ     242         ; buffer whose blit list is being fed + 1
V_FEEDP     equ     244         ; .l next group of that list, 0 = all fed
V_LATE      equ     248         ; this run started after the display began
V_DEFER     equ     250         ; READYB goes on show at the next vertical blank (set late)
V_PPTR      equ     252         ; .l path: this frame's record
V_PFRAME    equ     256         ; path: frame index
V_PNF       equ     258         ; path: frames
V_PSX       equ     260         ; path: start pose
V_PSY       equ     262
V_PSA       equ     264
V_PSPC      equ     266         ; path: ray spacing it was baked at
V_PSTART    equ     268         ; .l path: first frame record
V_TLAST     equ     272         ; .l load timing: last beam position (colour clocks)
V_TCNT      equ     276         ; load timing: ticks to the next stamp
V_MODE      equ     278         ; this run's mode
V_STRIDE    equ     280         ; mask row bytes: 42 or 52
V_W         equ     282         ; columns: 320 or 400
V_RXN       equ     284         ; the camera's right vector, 2.14: (-sin, cos), scaled by cos roll in roll mode
V_RY        equ     286
V_UTAB      equ     288         ; .l u per column: UTAB or U4
V_PLOFF     equ     292         ; line planes: bytes before column 0 (0, or 2 for the padding word)
V_PLCLR     equ     294         ; line planes: longs to clear a plane - 1
V_KC8       equ     296         ; roll: K cos roll, 8.8
V_CS        equ     298         ; roll: cos sin roll, 2.14
V_TQ        equ     300         ; roll: tan roll, 2.14
V_RMODE     equ     302         ; this run's layout
V_ROLL      equ     304         ; this run's roll
V_CR0       equ     306         ; roll + 256 each buffer's copper list was built for (0 = none)
V_NONE      equ     312         ; outline: the row of a column with nothing open (0 roof, rows floor)
V_ERND      equ     314         ; .l roll: 90 << 20 plus the rounding for the rows (half height: a row is 2 lines)
V_ESH       equ     318         ; roll: the rows' shift after the swap: 4 (full height) or 5 (half)

MAGIC       equ     $4D5A5259   ; 'MZRY'
VERSION     equ     7

; between work units: give the blitter its next blit if it is idle
FEED        macro
            tst.l   V_FEEDP(a5)
            beq.s   .nf\@
            bsr     feed
.nf\@:
            endm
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

            move.l  #emptylist,STATUS+ST_LIST   ; the host blits nothing: we feed the blitter
            addq.l  #1,C_HOOKS(a5)
            bsr     stamp
            move.l  d0,V_TSTART(a5)
            lsr.l   #8,d0
            and.w   #$1FF,d0
            clr.w   V_LATE(a5)
            cmp.w   #LATE,d0
            blo.s   .ontime
            move.w  #1,V_LATE(a5)       ; the display has begun: no swapping now
.ontime:    tst.w   V_DEFER(a5)         ; a swap set late last run is on show now
            beq.s   .nd
            move.w  V_READYB(a5),V_SHOWN(a5)
            clr.w   V_READYB(a5)
            clr.w   V_DEFER(a5)
            addq.l  #1,C_SHOWS(a5)
.nd:        ; last frame's list all fed and the blitter idle: its buffer is done
            tst.w   V_PEND(a5)
            beq.s   .np
            tst.l   V_FEEDP(a5)
            bne.s   .np
            bsr     blitbusy
            bne.s   .np
            move.w  V_PEND(a5),V_READYB(a5)
            clr.w   V_PEND(a5)
.np:        move.w  V_READYB(a5),d0     ; show the newest finished buffer
            beq.s   .ns
            subq.w  #1,d0
            lsl.w   #2,d0
            move.l  C_COP0(a5,d0.w),d2
            lea     CUSTOM,a0
            move.l  d2,COP1LC(a0)
            tst.w   V_LATE(a5)
            beq.s   .now
            move.w  #1,V_DEFER(a5)      ; late: the copper takes it at the next vertical
            bra.s   .ns                 ; blank; until then both buffers are off limits
.now:       move.w  d2,COPJMP1(a0)      ; still in the vertical blank: now
            move.w  V_READYB(a5),V_SHOWN(a5)
            clr.w   V_READYB(a5)
            addq.l  #1,C_SHOWS(a5)
.ns:        moveq   #1,d0               ; draw a buffer that is not shown, fed or waiting
.pick:      cmp.w   V_SHOWN(a5),d0
            beq.s   .pn
            cmp.w   V_PEND(a5),d0
            beq.s   .pn
            cmp.w   V_READYB(a5),d0
            bne.s   .dset
.pn:        addq.w  #1,d0
            cmp.w   #3,d0
            bls.s   .pick
            addq.l  #1,C_SKIPS(a5)      ; none free (a swap is pending): see last frame's
            bsr     finish              ; blits through; next run shows them
            bra     .out
.dset:      subq.w  #1,d0
            move.w  d0,V_DRAW(a5)
            lea     BL0,a0
            beq.s   .bl
            lea     BL1,a0
            cmp.w   #1,d0
            beq.s   .bl
            lea     BL2,a0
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
            move.w  C_RMODE(a5),V_RMODE(a5)
            beq.s   .lay10
            clr.w   V_BAND(a5)          ; roll: every row, the whole list (SCALE 2: half height)
            clr.w   V_PARTS(a5)
            move.w  #RSTRIDE,V_STRIDE(a5)
            move.w  #RW,V_W(a5)
            move.l  #U4,V_UTAB(a5)
            move.w  #2,V_PLOFF(a5)
            move.w  #RSTRIDE/4-1,V_PLCLR(a5)
            bra.s   .lay
.lay10:     move.w  #STRIDE,V_STRIDE(a5)
            move.w  #W,V_W(a5)
            move.l  #UTAB,V_UTAB(a5)
            clr.w   V_PLOFF(a5)
            move.w  #W/32-1,V_PLCLR(a5)
.lay:       move.w  C_SPACING(a5),d1

            ; latch the pose and what follows from it
            move.w  C_MODE(a5),V_MODE(a5)
            beq.s   .live
            bsr     pathpose            ; path: the pose (and spacing) of its next frame
            move.w  V_ANG(a5),d0
            bra.s   .ang
.live:      move.w  C_PX(a5),V_PX(a5)
            move.w  C_PY(a5),V_PY(a5)
            move.w  d1,V_SPACING(a5)
            move.w  C_ANG(a5),d0
            move.w  d0,V_ANG(a5)
.ang:       and.w   #1023,d0
            add.w   d0,d0
            lea     SIN,a0
            move.w  0(a0,d0.w),d2       ; sin
            move.w  d2,V_SIN(a5)
            neg.w   d2
            move.w  d2,V_NSIN(a5)
            lea     512(a0),a0          ; cos = SIN[a + 256] (an index displacement only reaches 127)
            move.w  0(a0,d0.w),V_COS(a5)
            move.w  V_NSIN(a5),V_RXN(a5)
            move.w  V_COS(a5),V_RY(a5)
            clr.w   V_ROLL(a5)
            tst.w   V_RMODE(a5)
            beq.s   .noroll
            bsr     rollset
.noroll:
            ; what every ray starts from: the camera's cell and where in it
            move.w  V_PY(a5),d0
            moveq   #0,d2
            move.b  d0,d2               ; fy
            move.w  d2,V_FYN(a5)
            neg.w   d2
            add.w   #256,d2
            move.w  d2,V_FYP(a5)
            lsr.w   #8,d0               ; my
            move.w  d0,V_MY0(a5)
            move.w  V_PX(a5),d3
            moveq   #0,d2
            move.b  d3,d2               ; fx
            move.w  d2,V_FXN(a5)
            neg.w   d2
            add.w   #256,d2
            move.w  d2,V_FXP(a5)
            lsr.w   #8,d3               ; mx
            move.w  d3,V_MX0(a5)
            addq.w  #1,d0
            lsl.w   #5,d0
            add.w   d3,d0
            addq.w  #1,d0               ; (my + 1) * 32 + mx + 1
            lea     MAP,a0
            adda.w  d0,a0
            move.l  a0,V_CELLP(a5)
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
            tst.w   V_MODE(a5)
            bne     .path               ; path mode: no rays

            ; profile: on when JS asks
            clr.l   V_PROFP(a5)
            lea     PROF,a0
            clr.w   (a0)+
            tst.w   C_PROF(a5)
            beq.s   .noprof
            move.l  a0,V_PROFP(a5)
.noprof:
            ; the sparse columns: 0, s, 2s, ... and always the last (319, or 399)
            lea     XS,a0
            moveq   #0,d0
            moveq   #0,d2
            move.w  V_W(a5),d3
.xs:        move.w  d0,(a0)+
            addq.w  #1,d2
            add.w   d1,d0
            cmp.w   d3,d0
            blo.s   .xs
            sub.w   d1,d0
            subq.w  #1,d3
            cmp.w   d3,d0
            beq.s   .xsdone
            move.w  d3,(a0)+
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
.sp:        FEED
            lea     STARTS,a3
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
.last:      move.w  V_W(a5),d4
            subq.w  #1,d4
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
            bra     .spdone

            ; path mode: this frame's spans from the path; only 1/z is worked out
.path:      move.l  V_WBUF(a5),a4
            move.w  V_PFRAME(a5),O_PFRAME(a4)
            move.l  V_PPTR(a5),a0
            addq.l  #3,a0               ; (the pose steps: taken at the latch)
            moveq   #0,d7
            move.b  (a0)+,d7            ; spans
            move.w  d7,O_COUNT(a4)
            lea     O_SPANS(a4),a4
            subq.w  #1,d7
.pe:        FEED
            move.w  (a0)+,d3            ; x0 << 7 | side << 6 | step << 5 | plane
            move.w  d3,d5
            lsr.w   #7,d5
            move.w  d5,(a4)             ; x0
            tst.w   d7
            beq.s   .plast
            move.w  (a0),d4
            lsr.w   #7,d4
            subq.w  #1,d4               ; x1 = next x0 - 1
            bra.s   .px1
.plast:     move.w  V_W(a5),d4
            subq.w  #1,d4
.px1:       move.w  d4,2(a4)
            move.w  d3,d1
            lsr.w   #6,d1
            and.w   #1,d1               ; side
            move.w  d1,d0
            lsl.w   #8,d0
            move.w  d3,d2
            lsr.w   #5,d2
            and.w   #1,d2
            or.w    d2,d0
            move.w  d0,4(a4)            ; side << 8 | step bit
            move.w  d3,d2
            and.w   #31,d2
            move.w  d2,6(a4)            ; plane
            move.w  d5,d0
            bsr     invz
            move.w  d0,8(a4)            ; 1/z at x0
            move.w  4(a4),d1
            lsr.w   #8,d1
            move.w  6(a4),d2
            move.w  2(a4),d0
            bsr     invz
            move.w  d0,10(a4)           ; 1/z at x1
            lea     12(a4),a4
            dbf     d7,.pe
            move.l  a0,V_PPTR(a5)       ; the next frame; at the end, the first again
            addq.w  #1,V_PFRAME(a5)
            move.w  V_PFRAME(a5),d0
            cmp.w   V_PNF(a5),d0
            blo.s   .spdone
            clr.w   V_PFRAME(a5)
            move.l  V_PSTART(a5),V_PPTR(a5)

.spdone:    bsr     stamp
            move.l  V_WBUF(a5),a4
            move.l  d0,O_TSPANS(a4)

            ; stage 2: spans -> runs of one shade level
            clr.w   V_NRUNS(a5)
            lea     O_SPANS(a4),a3
            lea     O_RUNS(a4),a2
            move.w  O_COUNT(a4),d7
            subq.w  #1,d7
.shade:     FEED
            bsr     shadespan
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
            tst.w   V_RMODE(a5)
            beq.s   .nocop
            bsr     rollcop             ; roll: this buffer's copper list, if its roll changed
.nocop:     bsr     stamp
            move.l  V_WBUF(a5),a0
            move.l  d0,O_TCOP(a0)

            ; the record, then hand it over; the host blits right after us
            move.w  V_PLANES(a5),O_EPLANES(a0)
            move.w  V_MODE(a5),O_EMODE(a0)
            move.w  V_ROLL(a5),O_EROLL(a0)
            move.w  V_RMODE(a5),O_ERMODE(a0)
            move.w  V_DRAW(a5),O_EDRAW(a0)
            move.w  V_NEDGES(a5),O_NEDGES(a0)
            move.w  V_LO(a5),O_LO(a0)
            move.w  V_HI(a5),O_HI(a0)
            move.w  V_SCALE(a5),O_ESCALE(a0)
            move.w  V_BAND(a5),O_EBAND(a0)
            move.w  V_PARTS(a5),O_EPARTS(a0)
            move.l  V_LIST(a5),d0
            move.l  d0,O_LIST(a0)
            ; last frame's blits: what is left of them now; then this frame's
            ; list is the one to feed, starting in whatever time the frame has
            bsr     finish
            tst.w   V_PEND(a5)
            beq.s   .nopend             ; (a late swap may hold READYB: leave it)
            move.w  V_PEND(a5),V_READYB(a5)   ; done: shown next run
            clr.w   V_PEND(a5)
.nopend:    bsr     stamp
            move.l  V_WBUF(a5),a0
            move.l  d0,O_TDRAIN(a0)
            move.w  V_DRAW(a5),d0
            addq.w  #1,d0
            move.w  d0,V_PEND(a5)
            move.l  V_LIST(a5),V_FEEDP(a5)
            bsr     spare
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
cast:       FEED
            move.w  d0,-(sp)
            add.w   d0,d0
            move.l  V_UTAB(a5),a1
            move.w  0(a1,d0.w),d1       ; u
            move.w  d1,d2
            muls.w  V_RXN(a5),d1        ; u * -sin (x cos roll)
            asl.l   #2,d1               ; (x << 2) >> 16 = x >> 14, rounded down
            swap    d1
            add.w   V_COS(a5),d1        ; dx = cos + u * -sin
            muls.w  V_RY(a5),d2         ; u * cos (x cos roll)
            asl.l   #2,d2
            swap    d2
            add.w   V_SIN(a5),d2        ; dy = sin + u * cos
            move.l  V_CELLP(a5),a0      ; the camera's cell (per frame)

            ; x: d5 = |dx|, d3 = distance to the next x line, a2 = map step
            move.w  d1,d5
            bpl.s   .xp
            neg.w   d5
            move.w  V_FXN(a5),d3
            move.w  #-1,a2
            bra.s   .xd
.xp:        move.w  V_FXP(a5),d3
            move.w  #1,a2
.xd:        ; y: d6 = |dy|, d4 = distance to the next y line, a3 = map step
            move.w  d2,d6
            bpl.s   .yp
            neg.w   d6
            move.w  V_FYN(a5),d4
            move.w  #-32,a3
            bra.s   .yd
.yp:        move.w  V_FYP(a5),d4
            move.w  #32,a3
.yd:        mulu.w  d6,d3               ; A = distX * |dy|
            mulu.w  d5,d4               ; B = distY * |dx|
            ext.l   d5
            lsl.l   #8,d5               ; B step = |dx| * 256
            ext.l   d6
            lsl.l   #8,d6               ; A step = |dy| * 256
.loop:      cmp.l   d4,d3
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

.hit:       move.l  a0,d0
            sub.l   #MAP,d0
            move.w  d0,d3
            and.w   #31,d3
            subq.w  #1,d3               ; mx
            lsr.w   #5,d0
            subq.w  #1,d0               ; my
            move.w  d3,d2               ; grid steps: every step moves one cell,
            sub.w   V_MX0(a5),d2        ; so they are the cell distance |dx| + |dy|
            bpl.s   .s1
            neg.w   d2
.s1:        move.w  d0,d5
            sub.w   V_MY0(a5),d5
            bpl.s   .s2
            neg.w   d5
.s2:        add.w   d5,d2
            add.w   d2,C_STEPS(a5)
            addq.w  #1,C_RAYS(a5)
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
            move.l  V_UTAB(a5),a1
            move.w  0(a1,d0.w),d3       ; u
            tst.w   d1
            bne.s   .y
            muls.w  V_RXN(a5),d3
            asl.l   #2,d3
            swap    d3
            add.w   V_COS(a5),d3        ; dx
            move.w  V_PX(a5),d4
            bra.s   .d
.y:         muls.w  V_RY(a5),d3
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
.clr:       move.l  a0,a1
            move.w  V_PLCLR(a5),d2      ; 40 bytes = 10 longs (roll: 52 = 13)
.cl:        move.l  d1,(a1)+
            dbf     d2,.cl
            lea     64(a0),a0
            dbf     d0,.clr
            lea     O_RUNS(a4),a3
            move.w  O_NRUNS(a4),d7
            subq.w  #1,d7
            bmi.s   .done
.run:       FEED
            movem.w (a3)+,d0-d2         ; x0, x1, level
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
            adda.w  V_PLOFF(a5),a0      ; roll: after the padding word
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
            tst.w   V_RMODE(a5)
            beq.s   .m10
            bsr     rollrows            ; roll: roof and floor rows, 180 rows, no band
            bra.s   .bandq
.m10:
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
.cl:        FEED
            move.w  8(a3),d0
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
.bandq:     tst.w   V_BAND(a5)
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
            move.w  #$060,(a2)+
            move.w  V_STRIDE(a5),(a2)+
            move.w  #$066,(a2)+
            move.w  V_STRIDE(a5),(a2)+

            lea     CEIL,a6             ; the edges: the roof's outline
            clr.w   V_NONE(a5)
            bsr     outline
            tst.w   V_RMODE(a5)
            beq.s   .nr
            lea     FLR,a6              ; roll: the floor's outline, in the same plane
            move.w  V_ROWS(a5),V_NONE(a5)
            bsr     outline
.nr:        cmp.w   #2,V_PARTS(a5)
            beq.s   .end
            move.w  #11,(a2)+           ; the fill: descending, exclusive
            move.l  #$004009F0,(a2)+
            move.l  #$00420012,(a2)+
            move.l  #$0044FFFF,(a2)+
            move.l  #$0046FFFF,(a2)+
            move.w  V_HI(a5),d0
            subq.w  #1,d0
            mulu.w  V_STRIDE(a5),d0
            add.l   a1,d0
            moveq   #0,d1
            move.w  V_STRIDE(a5),d1
            subq.l  #2,d1
            add.l   d1,d0               ; the band's last word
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
            move.w  V_STRIDE(a5),d1
            lsr.w   #1,d1
            or.w    d1,d0
            move.w  d0,(a2)+
.end:       clr.w   (a2)+
            rts

; outline: the edge lines of one open region (a6 = its rows, 2 words a span:
; the roof, rows above; or the floor, rows from there down). V_NONE is the
; row of a column with nothing open (0 or rows). A vertical line at each step
; between spans and at the right edge (the left one is the step from column
; -1), a sloped line per span. Twin: edgePlansI / outlineI.
outline:    move.l  V_WBUF(a5),a4
            lea     O_SPANS(a4),a3
            move.w  O_COUNT(a4),d7
            subq.w  #1,d7
            move.w  V_NONE(a5),V_PREV(a5)
.e:         FEED
            move.w  (a6),d1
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
            move.w  V_PREV(a5),d1       ; the right edge: prev .. none
            move.w  V_NONE(a5),d3
            cmp.w   d1,d3
            beq.s   .nr
            bsr     rowsof
            move.w  V_W(a5),d0
            subq.w  #1,d0
            move.w  d0,d2
            bsr     line
.nr:        rts

; rollrows: roll mode: the roof and floor rows of every span end into CEIL
; and FLR; rows = 180. Twin: edgeRowsI.
rollrows:   move.w  #RROWS,V_ROWS(a5)
            move.l  #RROWS/2*1048576+524288,V_ERND(a5)
            move.w  #4,V_ESH(a5)
            cmp.w   #2,V_SCALE(a5)
            bne.s   .f
            move.w  #RROWS/2,V_ROWS(a5) ; half height: 90 rows, each shown on two lines
            move.l  #RROWS/2*1048576+1048576,V_ERND(a5)
            move.w  #5,V_ESH(a5)
.f:         lea     CEIL,a0
            lea     FLR,a6
            lea     O_SPANS(a4),a3
            move.w  O_COUNT(a4),d7
            subq.w  #1,d7
            bmi.s   .out
.s:         FEED
            move.w  (a3),d0             ; x0, 1/z there
            move.w  8(a3),d1
            bsr     edgerows
            move.w  2(a3),d0            ; x1
            move.w  10(a3),d1
            bsr     edgerows
            lea     12(a3),a3
            dbf     d7,.s
.out:       rts

; edgerows: d0.w = column, d1.w = 1/z (4.12): the roof row to (a0)+, the
; floor row to (a6)+: (90 << 20 + 2^19 + hs -+ hz) >> 20, hs = cs X2 << 5
; (X2 = 2x + 1 - 400), hz = KC8 1/z; half height (... + 2^20 ...) >> 21.
; Clobbers d0-d3.
edgerows:   add.w   d0,d0
            sub.w   #RW-1,d0
            muls.w  V_CS(a5),d0
            asl.l   #5,d0
            add.l   V_ERND(a5),d0
            mulu.w  V_KC8(a5),d1
            move.w  V_ESH(a5),d3
            move.l  d0,d2
            sub.l   d1,d2
            swap    d2                  ; >> 16 (floor), then >> 4 (or 5)
            asr.w   d3,d2
            move.w  d2,(a0)+
            add.l   d1,d0
            swap    d0
            asr.w   d3,d0
            move.w  d0,(a6)+
            rts

; rollset: roll mode: this frame's roll (clamped) and what follows from it:
; the right vector times cos roll (the rays' x zoom), K cos, cos sin, tan.
; Twin: rollK. Clobbers d0-d3, a0.
rollset:    move.w  C_ROLL(a5),d0
            cmp.w   #ROLLMAX,d0
            ble.s   .a
            move.w  #ROLLMAX,d0
.a:         cmp.w   #-ROLLMAX,d0
            bge.s   .b
            move.w  #-ROLLMAX,d0
.b:         move.w  d0,V_ROLL(a5)
            and.w   #1023,d0
            add.w   d0,d0
            lea     SIN,a0
            move.w  0(a0,d0.w),d2       ; sin roll
            lea     512(a0),a0
            move.w  0(a0,d0.w),d3       ; cos roll
            move.w  V_NSIN(a5),d1
            muls.w  d3,d1
            asl.l   #2,d1
            swap    d1
            move.w  d1,V_RXN(a5)        ; (-sin cr) >> 14
            move.w  V_COS(a5),d1
            muls.w  d3,d1
            asl.l   #2,d1
            swap    d1
            move.w  d1,V_RY(a5)         ; (cos cr) >> 14
            move.w  #KZ,d1
            mulu.w  d3,d1
            lsr.l   #6,d1
            move.w  d1,V_KC8(a5)        ; K cr >> 6
            move.w  d2,d1
            muls.w  d3,d1
            asl.l   #2,d1
            swap    d1
            move.w  d1,V_CS(a5)         ; cr sr >> 14
            move.w  d2,d1
            ext.l   d1
            moveq   #14,d0
            asl.l   d0,d1
            divs.w  d3,d1
            move.w  d1,V_TQ(a5)         ; (sr << 14) / cr, towards zero
            rts

; rollcop: roll mode: the copper list of the buffer drawn, only when its roll
; (or the mask height) changed. Plane pointers for line 0, then per line only
; what changes: the delay (BPLCON1, both playfields), the line planes' modulo
; on the lines where the next line starts a word earlier or later, and the
; mask's modulo (half height: it alternates, repeating each row once).
; The shear: off(y) = 40 + floor(acc / 32768), acc = tq (2y - 179) + 2^14.
; It is stepped, not worked out: acc = q 32768 + rem, a line adds 2 tq to rem
; and, when that crosses 32768 (or 0), steps off by one: the delay by one,
; and the fetch word when the delay wraps. Twin: copperRollI.
STEP        macro                       ; d5 rem, d6 2 tq: d2 wp, d3 delay of the next line
            add.l   d6,d5
            btst    #15,d5              ; >= 32768, or < 0: off moves
            beq.s   .s\@
            tst.l   d6
            bmi.s   .n\@
            sub.l   #32768,d5           ; off + 1: one pixel less delay
            subq.w  #1,d3
            bpl.s   .s\@
            moveq   #15,d3              ; ... from the next word
            addq.w  #1,d2
            bra.s   .s\@
.n\@:       add.l   #32768,d5           ; off - 1
            addq.w  #1,d3
            cmp.w   #16,d3
            blo.s   .s\@
            moveq   #0,d3
            subq.w  #1,d2
.s\@:
            endm

; the next shift change: Q or Q + 1 lines on (Bresenham on the gaps: r counts
; up by s a line, 32768 = Q s + R). \1 = the register holding its line.
NEXTEV      macro
            move.w  d1,d0
            cmp.w   a3,d5
            bhs.s   .q\@
            addq.w  #1,d0
            add.w   d6,d5
.q\@:       sub.w   a3,d5
            add.w   d0,\1
            endm

rollcop:    move.w  V_DRAW(a5),d0
            add.w   d0,d0
            move.w  V_ROLL(a5),d1
            add.w   #256,d1
            cmp.w   #2,V_SCALE(a5)
            bne.s   .k
            add.w   #1024,d1            ; half height: another list
.k:         lea     V_CR0(a5),a0        ; (an index displacement only reaches 127)
            cmp.w   0(a0,d0.w),d1
            beq     .out
            move.w  d1,0(a0,d0.w)
            add.w   d0,d0
            move.l  C_COP0(a5,d0.w),a0
            move.l  a6,-(sp)
            move.w  V_TQ(a5),d5         ; line 0: acc = tq (1 - 180) + 2^14
            muls.w  #1-RROWS,d5
            add.l   #16384,d5
            move.l  d5,d3
            add.l   d3,d3
            swap    d3                  ; q = floor(acc / 32768)
            add.w   #40,d3              ; off(0)
            and.l   #$7FFF,d5           ; rem
            move.w  d5,a6               ; (kept: the full-height pass starts from line 0)
            moveq   #15,d2
            add.w   d3,d2
            lsr.w   #4,d2               ; wp = ceil(off / 16)
            move.w  d2,d0
            lsl.w   #4,d0
            sub.w   d3,d0
            move.w  d0,d3               ; delay = 16 wp - off
            move.w  V_TQ(a5),d6
            ext.l   d6
            add.l   d6,d6               ; a line: 2 tq
            move.w  d2,a1               ; line 0
            move.w  d3,a4
            STEP                        ; d2, d3: line 1
            moveq   #0,d0               ; the plane pointers for line 0
            move.w  a1,d0
            add.l   d0,d0
            move.w  #$0E0,d7
            move.l  V_LINEP(a5),d1
            add.l   d0,d1
            bsr     .ptr                ; plane 1: a line plane
            move.l  V_MASKP(a5),d1
            add.l   d0,d1
            bsr     .ptr                ; plane 2: the mask
            moveq   #64,d1
            add.l   V_LINEP(a5),d1
            add.l   d0,d1
            bsr     .ptr                ; plane 3: the other line plane
            move.w  d2,d1
            sub.w   a1,d1               ; delta of line 0
            move.w  d1,a3
            add.w   d1,d1
            sub.w   #RFETCH,d1
            move.w  #$108,(a0)+
            move.w  d1,(a0)+            ; 2 delta - 42
            cmp.w   #2,V_SCALE(a5)
            beq.s   .h0
            add.w   #RSTRIDE,d1         ; the mask: on to row 1 (half height: row 0 again)
.h0:        move.w  #$10A,(a0)+
            move.w  d1,(a0)+
            move.w  d1,a2
            move.w  #$102,(a0)+
            move.w  a4,d0
            move.w  d0,(a0)
            lsl.w   #4,d0
            or.w    d0,(a0)+
            move.w  a4,d4
            moveq   #1,d7               ; lines 1 .. 179
            cmp.w   #2,V_SCALE(a5)
            beq     .half
            ; full height: only the lines where the shift moves. They come every Q or
            ; Q + 1 lines (32768 = Q s + R, s = |2 tq|), so they are stepped from one to
            ; the next (Bresenham on the gaps), with one divide for the first.
            move.w  a4,d3               ; the delay of line 0
            bsr     .evinit
            move.w  d0,d7               ; the first shift change
.ev:        cmp.w   #RROWS-1,d7
            bhi     .end
            moveq   #0,d2               ; the shift moves at line y: the delay by one,
            tst.w   d4                  ; and the fetch word when it wraps
            bmi.s   .dn
            subq.w  #1,d3
            bpl.s   .dd
            moveq   #15,d3
            moveq   #1,d2
            bra.s   .dd
.dn:        addq.w  #1,d3
            cmp.w   #16,d3
            blo.s   .dd
            moveq   #0,d3
            moveq   #-1,d2
.dd:        tst.w   d2
            beq.s   .nw
            cmp.w   #1,d7
            beq.s   .nw                 ; (line 0's modulos are in the head)
            move.w  d7,d0               ; the line before: its next line starts a word on
            subq.w  #1,d0
            bsr     .wait
            move.w  #$108,(a0)+
            move.w  d2,d0
            add.w   d0,d0
            sub.w   #RFETCH,d0
            move.w  d0,(a0)+
            move.w  #$10A,(a0)+
            add.w   #RSTRIDE,d0
            move.w  d0,(a0)+
.nw:        move.w  d7,d0               ; the line itself: the delay
            bsr     .wait
            move.w  #$102,(a0)+
            move.w  d3,d0
            move.w  d0,(a0)
            lsl.w   #4,d0
            or.w    d0,(a0)+
            tst.w   d2
            beq.s   .ng
            move.l  #$0108FFD6,(a0)+    ; and the modulos back: -42, 10
            move.l  #$010A000A,(a0)+
.ng:        NEXTEV  d7
            bra     .ev
            ; half height: every line has its WAIT and the mask's modulo (each row
            ; shown twice); the delay and the line planes' modulo at the shift changes
.half:      move.w  a3,d2               ; the head's delta and delay (line 0)
            move.w  a4,d3
            bsr     .evinit
            move.w  d0,a4               ; the next shift change
.hl:        move.w  d7,d0
            bsr     .wait
            cmp.w   a4,d7
            bne.s   .hn
            tst.w   d4                  ; the shift moves: the delay
            bmi.s   .hd
            subq.w  #1,d3
            bpl.s   .hc
            moveq   #15,d3
            bra.s   .hc
.hd:        addq.w  #1,d3
            cmp.w   #16,d3
            blo.s   .hc
            moveq   #0,d3
.hc:        move.w  #$102,(a0)+
            move.w  d3,d0
            move.w  d0,(a0)
            lsl.w   #4,d0
            or.w    d0,(a0)+
            NEXTEV  a4
.hn:        moveq   #0,d0               ; delta: does the next line start a word on?
            cmp.w   #RROWS-1,d7
            beq.s   .hz                 ; (not after the last line)
            move.w  d7,a1
            addq.w  #1,a1
            cmpa.w  a4,a1
            bne.s   .hz                 ; only if the shift moves there ...
            tst.w   d4
            bmi.s   .hm
            tst.w   d3
            bne.s   .hz
            moveq   #1,d0               ; ... and wraps its delay
            bra.s   .hz
.hm:        cmp.w   #15,d3
            bne.s   .hz
            moveq   #-1,d0
.hz:        cmp.w   d2,d0
            beq.s   .hs
            move.w  d0,d2
            move.w  #$108,(a0)+
            add.w   d0,d0
            sub.w   #RFETCH,d0
            move.w  d0,(a0)+
.hs:        move.w  #$10A,(a0)+
            move.w  d2,d0
            add.w   d0,d0
            sub.w   #RFETCH,d0          ; even lines: the same row again
            btst    #0,d7
            beq.s   .he
            add.w   #RSTRIDE,d0         ; odd lines: on to the next row
.he:        move.w  d0,(a0)+
            addq.w  #1,d7
            cmp.w   #RROWS,d7
            blo     .hl
.end:       move.l  #$FFFFFFFE,(a0)+
            move.l  (sp)+,a6
.out:       rts
.evinit:    moveq   #0,d5               ; the shift changes: d4 +1 / -1, s, Q, R and r for
            move.w  a6,d5               ; NEXTEV, and d0 = the first one's line ($7FFF: none)
            moveq   #0,d6
            move.w  V_TQ(a5),d6
            bne.s   .ei
            move.w  #$7FFF,d0           ; no roll: no change
            rts
.ei:        moveq   #1,d4               ; off moves by +1
            tst.w   d6
            bpl.s   .ep
            neg.w   d6
            moveq   #-1,d4              ; ... or by -1: count r = 32767 - rem up instead
            neg.w   d5
            add.w   #32767,d5
.ep:        add.w   d6,d6               ; s = |2 tq|
            move.l  #32768,d0
            divu.w  d6,d0
            move.w  d0,d1               ; Q
            swap    d0
            move.w  d0,a3               ; R
            move.l  #32767,d0
            sub.l   d5,d0
            add.l   d6,d0
            divu.w  d6,d0               ; the first: ceil((32768 - r) / s)
            move.w  d0,a2
            swap    d0
            neg.w   d0
            add.w   d6,d0
            subq.w  #1,d0
            move.w  d0,d5               ; r = s - 1 - remainder
            move.w  a2,d0
            rts
.wait:      add.w   #FIRSTLINE,d0       ; d0 = line: its WAIT
            lsl.w   #8,d0
            or.w    #$07,d0
            move.w  d0,(a0)+
            move.w  #$FFFE,(a0)+
            rts
.ptr:       move.w  d7,(a0)+            ; d1 -> BPLxPTH/L at register d7; d7 += 4
            swap    d1
            move.w  d1,(a0)+
            addq.w  #2,d7
            move.w  d7,(a0)+
            swap    d1
            move.w  d1,(a0)+
            addq.w  #2,d7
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
            mulu.w  V_STRIDE(a5),d0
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
            move.w  V_STRIDE(a5),d2
            lsr.w   #1,d2
            or.w    d2,d1
            move.w  d1,(a2)+
            rts

; ---------------------------------------------------------------------------
; line: one edge line, (d0, d1) - (d2, d3), keeping only rows d4 <= y < d5,
; as a blit (11 writes) at a2 (advanced; nothing if no pixel is left).
; The blitter walks top to bottom, one pixel per row. Before step i it has
; taken k(i) = floor((e0 + 4m (i - 1)) / 4M) + 1 minor steps (M = major,
; m = minor, e0 = 4m - 2M), so a clipped line starts in closed form - and in
; the cases the mask makes, with one divide at most:
;   top cut, y major: the first step is i0 = lo - y1, k0 = k(i0) (a divide;
;     none for a vertical line, which never steps sideways)
;   top cut, x major: the first step is the first with k(i) = lo - y1, a
;     divide; k0 is that row count, no divide
;   bottom cut: y major hi - 1 - y1; x major a divide (the mask never makes it)
; Everything lives in registers. Twin: planRowsI + lineBlit.
; Keeps d7, a1, a3, a5, a6. Clobbers d0-d6, a0, a4.
; ---------------------------------------------------------------------------
line:       cmp.w   d1,d3
            beq     .out0               ; horizontal: no pixel
            cmp.w   d5,d4
            bge     .out0               ; no rows
            move.l  d7,-(sp)
            cmp.w   d1,d3
            bgt.s   .ord
            exg     d0,d2
            exg     d1,d3
.ord:       move.w  d0,a0               ; x1
            move.w  d3,a4               ; y2
            sub.w   d0,d2               ; dx
            moveq   #0,d6
            tst.w   d2
            bpl.s   .r
            neg.w   d2
            moveq   #1,d6               ; flags bit 0: left
.r:         sub.w   d1,d3               ; dy > 0
            cmp.w   d3,d2
            blo.s   .ym
            bset    #1,d6               ; bit 1: x major, M = |dx|, m = dy
            exg     d2,d3
.ym:        moveq   #0,d7               ; d1 y1, d2 m, d3 M; i0
            cmp.w   d4,d1
            blt.s   .top
            moveq   #0,d4               ; k0
            cmp.w   a4,d5
            bgt.s   .whole              ; y2 < hi: nothing cut
            cmp.w   d5,d1
            bge     .none               ; the whole line is below hi
            subq.w  #1,d5               ; only the bottom is cut
            sub.w   d1,d5               ; hi - 1 - y1
            btst    #1,d6
            beq     .emit               ; y major: that is the last step
            bsr     lastx
            bra     .emit
.whole:     move.w  d3,d5               ; last step: M
            bra     .emit

.top:       btst    #1,d6
            bne.s   .tx
            move.w  d4,d7               ; y major: row = y1 + i
            sub.w   d1,d7               ; i0 = lo - y1
            cmp.w   d3,d7
            bgt     .none
            moveq   #0,d4               ; k0
            tst.w   d2
            beq.s   .yk                 ; vertical: no sideways steps
            move.w  d7,d0
            subq.w  #1,d0
            move.w  d2,d4
            add.w   d4,d4
            add.w   d4,d4               ; 4m
            muls.w  d4,d0               ; 4m (i0 - 1)
            ext.l   d4
            add.l   d4,d0
            move.w  d3,d4
            add.w   d4,d4               ; 2M
            ext.l   d4
            sub.l   d4,d0               ; + e0
            add.w   d4,d4               ; 4M
            divs.w  d4,d0
            btst    #31,d0              ; remainder < 0: floor is one less
            beq.s   .yf
            subq.w  #1,d0
.yf:        addq.w  #1,d0
            move.w  d0,d4               ; k0 = k(i0)
.yk:        cmp.w   a4,d5
            bgt.s   .ym2
            subq.w  #1,d5               ; bottom cut too
            sub.w   d1,d5
            bra.s   .emit
.ym2:       move.w  d3,d5
            bra.s   .emit

.tx:        move.w  d4,d0               ; x major: row = y1 + k(i)
            sub.w   d1,d0               ; D = lo - y1: the first kept step has k = D
            move.w  d0,d4               ; k0 = D
            subq.w  #1,d0
            move.w  d3,d7
            add.w   d7,d7
            add.w   d7,d7               ; 4M
            muls.w  d7,d0               ; 4M (D - 1)
            move.w  d3,d7
            add.w   d7,d7               ; 2M
            ext.l   d7
            add.l   d7,d0
            move.w  d2,d7
            add.w   d7,d7
            add.w   d7,d7               ; 4m
            ext.l   d7
            sub.l   d7,d0               ; - e0
            divs.w  d7,d0               ; ceil, + 1
            swap    d0
            tst.w   d0
            ble.s   .c0
            swap    d0
            addq.w  #2,d0
            bra.s   .c1
.c0:        swap    d0
            addq.w  #1,d0
.c1:        bpl.s   .c2
            moveq   #0,d0
.c2:        cmp.w   d3,d0
            bgt     .none               ; the line ends above lo
            move.w  d0,d7               ; i0
            cmp.w   a4,d5
            bgt.s   .xm2
            subq.w  #1,d5               ; bottom cut too
            sub.w   d1,d5
            bsr     lastx
            bra.s   .emit
.xm2:       move.w  d3,d5

.emit:      move.w  a0,d0               ; d7 i0, d4 k0, d5 last step
            btst    #1,d6
            bne.s   .ex
            add.w   d7,d1               ; y major: y = y1 + i0, x = x1 +- k0
            btst    #0,d6
            beq.s   .e1
            sub.w   d4,d0
            bra.s   .ee
.e1:        add.w   d4,d0
            bra.s   .ee
.ex:        add.w   d4,d1               ; x major: y = y1 + k0, x = x1 +- i0
            btst    #0,d6
            beq.s   .e2
            sub.w   d7,d0
            bra.s   .ee
.e2:        add.w   d7,d0
.ee:        sub.w   d7,d5
            addq.w  #1,d5               ; steps
            addq.w  #1,d7
            mulu.w  d2,d7               ; m (i0 + 1)
            mulu.w  d3,d4               ; M k0
            sub.l   d4,d7
            add.l   d7,d7
            add.l   d7,d7
            move.w  d3,d4
            add.w   d4,d4
            ext.l   d4
            sub.l   d4,d7               ; error there: 4m (i0 + 1) - 4M k0 - 2M
            add.w   #16,d0              ; + the padding word
            move.w  d0,d4
            and.w   #15,d4
            ror.w   #4,d4
            or.w    #$0B4A,d4           ; BLTCON0: A, C, D; D = A xor C
            lea     con1tab(pc),a4
            move.b  0(a4,d6.w),d6       ; BLTCON1: LINE, SING, octant
            tst.w   d7
            bpl.s   .s
            or.w    #$40,d6             ; error < 0: SIGN
.s:         lsr.w   #4,d0
            add.w   d0,d0
            mulu.w  V_STRIDE(a5),d1
            add.w   d0,d1
            add.l   a1,d1               ; the first pixel's word
            move.w  #11,(a2)+
            move.w  #$040,(a2)+
            move.w  d4,(a2)+
            move.w  #$042,(a2)+
            move.w  d6,(a2)+
            move.l  #$00500000,(a2)+
            move.w  #$052,(a2)+
            move.w  d7,(a2)+
            add.w   d2,d2
            add.w   d2,d2               ; 4m
            move.w  #$062,(a2)+
            move.w  d2,(a2)+
            add.w   d3,d3
            add.w   d3,d3
            sub.w   d3,d2               ; 4m - 4M
            move.w  #$064,(a2)+
            move.w  d2,(a2)+
            move.l  d1,d0
            swap    d0
            move.w  #$048,(a2)+
            move.w  d0,(a2)+
            move.w  #$04A,(a2)+
            move.w  d1,(a2)+
            move.w  #$054,(a2)+
            move.w  d0,(a2)+
            move.w  #$056,(a2)+
            move.w  d1,(a2)+
            move.w  #$058,(a2)+
            lsl.w   #6,d5
            addq.w  #2,d5
            move.w  d5,(a2)+            ; BLTSIZE: steps x 2 words
            addq.w  #1,V_NEDGES(a5)
.none:      move.l  (sp)+,d7
.out0:      rts

; BLTCON1 per octant (flags: bit 0 left, bit 1 x major): LINE + SING, then
; y major right / left (SUL), x major right (SUD) / left (SUD + AUL)
con1tab:    dc.b    $03,$0B,$13,$17

; lastx: the last step of an x-major line cut at the bottom.
;   in d5 = h1 = hi - 1 - y1 (< m), d2 m, d3 M. Out d5. Clobbers d0.
;   last = min(M, ceil((4M h1 - e0) / 4m))
lastx:      move.w  d3,d0
            add.w   d0,d0
            add.w   d0,d0
            muls.w  d5,d0               ; 4M h1
            move.w  d3,d5
            add.w   d5,d5
            ext.l   d5
            add.l   d5,d0               ; + 2M
            move.w  d2,d5
            add.w   d5,d5
            add.w   d5,d5
            ext.l   d5
            sub.l   d5,d0               ; - 4m
            divs.w  d5,d0
            swap    d0
            tst.w   d0
            ble.s   .c
            swap    d0
            addq.w  #1,d0
            bra.s   .d
.c:         swap    d0
.d:         cmp.w   d3,d0
            ble.s   .e
            move.w  d3,d0
.e:         move.w  d0,d5
            rts

            cnop    0,2
; ---------------------------------------------------------------------------
; feed: if the blitter is idle, write the next group of the pending list (a
; group's last write starts its blit). Keeps every register.
; ---------------------------------------------------------------------------
feed:       tst.l   V_FEEDP(a5)
            beq.s   .out
            btst    #6,CUSTOM+DMACONR   ; first read: Agnus quirk
            btst    #6,CUSTOM+DMACONR   ; BBUSY
            bne.s   .out
            movem.l d0-d1/a0-a1,-(sp)
            move.l  V_FEEDP(a5),a0
            move.w  (a0)+,d0
            beq.s   .done
            lea     CUSTOM,a1
            subq.w  #1,d0
.w:         move.w  (a0)+,d1
            move.w  (a0)+,0(a1,d1.w)
            dbf     d0,.w
            move.l  a0,V_FEEDP(a5)
            bra.s   .r
.done:      clr.l   V_FEEDP(a5)         ; all fed (the last blit may still run)
.r:         movem.l (sp)+,d0-d1/a0-a1
.out:       rts

; blitbusy: Z clear while the blitter works. Keeps every register.
blitbusy:   btst    #6,CUSTOM+DMACONR
            btst    #6,CUSTOM+DMACONR
            rts

; finish: feed the pending list to its end and wait for its last blit.
; Keeps every register but the flags.
finish:     tst.w   V_PEND(a5)
            beq.s   .out
.l:         tst.l   V_FEEDP(a5)
            beq.s   .w
            bsr     feed
            bra.s   .l
.w:         bsr     blitbusy
            bne.s   .w
.out:       rts

; spare: feed the pending list while the frame has time left (up to line
; FEEDEND), so the blitter works while the CPU would wait for the next frame.
spare:      tst.l   V_FEEDP(a5)
            beq.s   .out
            bsr     stamp
            lsr.l   #8,d0
            and.w   #$1FF,d0
            cmp.w   #FEEDEND,d0
            bhs.s   .out
            bsr     feed
            bra.s   spare
.out:       rts

; ---------------------------------------------------------------------------
; pathpose: the pose of the path's next frame into V_PX, V_PY, V_ANG (and its
; spacing), loading the path first if JS gave a new one. Frame 0 starts from
; the path's start pose; every frame adds its three signed steps.
; ---------------------------------------------------------------------------
pathpose:   move.w  C_PATHGEN(a5),d0
            cmp.w   C_PLOADED(a5),d0
            beq.s   .ok
            bsr     pathload
.ok:        move.l  V_PPTR(a5),a0
            tst.w   V_PFRAME(a5)
            bne.s   .step
            move.w  V_PSX(a5),V_PX(a5)
            move.w  V_PSY(a5),V_PY(a5)
            move.w  V_PSA(a5),V_ANG(a5)
.step:      move.b  (a0)+,d0
            ext.w   d0
            add.w   d0,V_PX(a5)
            move.b  (a0)+,d0
            ext.w   d0
            add.w   d0,V_PY(a5)
            move.b  (a0)+,d0
            ext.w   d0
            add.w   V_ANG(a5),d0
            and.w   #1023,d0
            move.w  d0,V_ANG(a5)
            move.w  V_PSPC(a5),V_SPACING(a5)
            rts

; ---------------------------------------------------------------------------
; pathload: unpack the path (C_PDATA, C_PLEN bytes) into C_PBUF and read its
; header. The time it takes (it can span frames) is added up in short steps
; into C_UNPCC, colour clocks.
; ---------------------------------------------------------------------------
pathload:   movem.l d0-d7/a0-a4,-(sp)
            clr.l   C_UNPCC(a5)
            bsr     stamppos
            move.l  d0,V_TLAST(a5)
            move.w  #64,V_TCNT(a5)
            move.l  C_PDATA(a5),a0
            move.l  C_PBUF(a5),a1
            move.l  C_PLEN(a5),d0
            move.w  C_PACKER(a5),d1
            beq.s   .none
            cmp.w   #1,d1
            beq.s   .lz4
            bsr     unlzg
            bra.s   .hdr
.lz4:       bsr     unlz4
            bra.s   .hdr
.none:      subq.l  #1,d0               ; no packer: a copy
            bmi.s   .hdr
.cp:        move.b  (a0)+,(a1)+
            subq.w  #1,V_TCNT(a5)
            bne.s   .cn
            bsr     tick
.cn:        subq.l  #1,d0
            bpl.s   .cp
.hdr:       bsr     tick
            move.l  C_PBUF(a5),a0
            move.w  (a0)+,V_PNF(a5)
            move.w  (a0)+,V_PSPC(a5)
            move.w  (a0)+,V_PSX(a5)
            move.w  (a0)+,V_PSY(a5)
            move.w  (a0)+,V_PSA(a5)
            move.l  a0,V_PSTART(a5)
            move.l  a0,V_PPTR(a5)
            clr.w   V_PFRAME(a5)
            move.w  V_PNF(a5),C_PFRAMES(a5)
            move.w  C_PATHGEN(a5),C_PLOADED(a5)
            movem.l (sp)+,d0-d7/a0-a4
            rts

; tick: every 64 calls, add the colour clocks since the last stamp to C_UNPCC.
; Steps are far shorter than a frame, so a wrap is one frame. Keeps all.
tick:       move.w  #64,V_TCNT(a5)
            movem.l d0-d1,-(sp)
            bsr     stamppos
            move.l  d0,d1
            sub.l   V_TLAST(a5),d0
            bpl.s   .p
            add.l   #313*227,d0
.p:         add.l   d0,C_UNPCC(a5)
            move.l  d1,V_TLAST(a5)
            movem.l (sp)+,d0-d1
            rts

; stamppos: the beam position in colour clocks from the frame's start. Out d0.l. Clobbers d1.
stamppos:   bsr     stamp
            moveq   #0,d1
            move.b  d0,d1               ; h
            lsr.l   #8,d0
            and.w   #$1FF,d0            ; line
            mulu.w  #227,d0
            add.l   d1,d0
            rts

; ---------------------------------------------------------------------------
; unlz4: the standard LZ4 block format. a0 = packed, d0.l = its length,
; a1 = out. A token: literal count (high nibble) and match length - 4 (low),
; 15 = more in following bytes (255 = more still); literals; then, unless the
; input ends, a 16-bit little-endian offset back into the output.
; ---------------------------------------------------------------------------
unlz4:      move.l  a0,a2
            adda.l  d0,a2               ; the end of the input
.tok:       subq.w  #1,V_TCNT(a5)
            bne.s   .nt
            bsr     tick
.nt:        moveq   #0,d1
            move.b  (a0)+,d1
            move.w  d1,d2
            lsr.w   #4,d1               ; literals
            and.w   #15,d2              ; match length - 4
            cmp.w   #15,d1
            bne.s   .lit
.lx:        moveq   #0,d3
            move.b  (a0)+,d3
            add.w   d3,d1
            cmp.b   #255,d3
            beq.s   .lx
.lit:       subq.w  #1,d1
            bmi.s   .nolit
.lc:        move.b  (a0)+,(a1)+
            dbf     d1,.lc
.nolit:     cmpa.l  a2,a0
            bhs.s   .done
            moveq   #0,d3
            move.b  (a0)+,d3
            moveq   #0,d4
            move.b  (a0)+,d4
            lsl.w   #8,d4
            or.w    d4,d3               ; offset
            cmp.w   #15,d2
            bne.s   .m
.mx:        moveq   #0,d4
            move.b  (a0)+,d4
            add.w   d4,d2
            cmp.b   #255,d4
            beq.s   .mx
.m:         addq.w  #3,d2               ; length - 1
            move.l  a1,a3
            suba.l  d3,a3
.mc:        move.b  (a3)+,(a1)+
            dbf     d2,.mc
            bra.s   .tok
.done:      rts

; ---------------------------------------------------------------------------
; unlzg: our bit-packed LZ (tests/maze-live/path.ts lzgPack). a0 = packed,
; a1 = out. Bits come most significant first from bit bytes in the stream
; (d6: the bit buffer with a marker bit, the classic add/addx refill).
;   first block a literal: Elias(n), n bytes; after a literal: flag 0 = match
;   from the last offset, Elias(n); flag 1 = new offset: Elias(hi + 1) (256 =
;   the end), lo byte, Elias(n - 1); after a match: flag 0 = literal, 1 = new
;   offset. Elias(v): pairs of (0, bit) after the leading 1, ended by a 1.
; ---------------------------------------------------------------------------
GETBIT      macro
            add.b   d6,d6
            bne.s   .g\@
            move.b  (a0)+,d6
            addx.b  d6,d6
.g\@:
            endm

unlzg:      moveq   #-128,d6            ; empty: only the marker bit
            moveq   #0,d5               ; last offset
.lit:       subq.w  #1,V_TCNT(a5)
            bne.s   .nt
            bsr     tick
.nt:        bsr.s   .elias
            subq.w  #1,d0
.lc:        move.b  (a0)+,(a1)+
            dbf     d0,.lc
            GETBIT                      ; after a literal
            bcs.s   .new
            bsr.s   .elias              ; 0: the last offset
            bsr.s   .copy
.amatch:    GETBIT                      ; after a match
            bcc.s   .lit
.new:       bsr.s   .elias              ; 1: a new offset
            cmp.w   #256,d0
            beq.s   .end
            subq.w  #1,d0
            lsl.w   #8,d0
            move.b  (a0)+,d0
            moveq   #0,d5
            move.w  d0,d5
            addq.l  #1,d5               ; offset
            bsr.s   .elias
            addq.w  #1,d0               ; length
            bsr.s   .copy
            bra.s   .amatch
.end:       rts
.copy:      move.l  a1,a3               ; d0 bytes from d5 back
            suba.l  d5,a3
            subq.w  #1,d0
.cc:        move.b  (a3)+,(a1)+
            dbf     d0,.cc
            rts
.elias:     moveq   #1,d0
.el:        GETBIT
            bcs.s   .ed
            GETBIT
            addx.w  d0,d0
            bra.s   .el
.ed:        rts

emptylist:  dc.w    0

            cnop    0,2
rayend:
