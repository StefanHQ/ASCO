; ---------------------------------------------------------------------------
; Amigo sprite player: the 68000 twin of amigo/src/sprites.ts + tween.ts
;
; Called by the host once per frame in vertical blank (ST_HOOK). Reads the
; scene JS wrote at PDATA (header, ease tables, image words, key tracks),
; advances time like the JS side, runs the tween for every track and writes
; the same sprite words and copper list as writeSpriteFrame(). Stateless:
; frame t depends only on the tables and t.
;
; Assembled with vasm: vasmm68k_mot -Fbin -m68000. Position independent; JS
; loads it at PLAYER ($060000).
; ---------------------------------------------------------------------------

CUSTOM      equ $dff000
DMACON      equ $096
COP1LCH     equ $080
COPJMP1     equ $088
DIWSTRT     equ $08e
DIWSTOP     equ $090
DDFSTRT     equ $092
DDFSTOP     equ $094
BPLCON0     equ $100
BPLCON1     equ $102
BPLCON2     equ $104
BPL1MOD     equ $108
BPL2MOD     equ $10a
BPL1PTH     equ $0e0
SPR0PTH     equ $120
COLOR00     equ $180

; memory map, as MAP in amigo/src/amigo.ts
PF1         equ $010000
SPRITES     equ $030000         ; sprite channel n at SPRITES + n * $200
COPPER_A    equ $07c000
COPPER_B    equ $07d000
PDATA       equ $062000

FIRST_LINE  equ $2c
BG_COLOUR   equ $223
PLANE_BYTES equ 40*256

; scene header at PDATA (written by amigo/src/player.ts)
H_T         equ 0               ; word  frame to show
H_END       equ 2               ; word  last frame
H_FLAGS     equ 4               ; word  bit 0 playing, bit 1 loop, bit 2 set up the screen first
H_NSPR      equ 6               ; word  number of sprites
H_EASE      equ 8               ; long  ease tables: 5 x 256 words, 0..256
H_IMGS      equ 12              ; long  images: 32 words each (16 lines x plane A, plane B)
H_COLS      equ 16              ; 12 words: track offsets of pair colours (pair 0 col 1..3, pair 1 ..)
H_SPR       equ 40              ; per sprite 4 words: channel, x track, y track, image track
; a track (offset from PDATA): word n, then n keys of word t, word value, word ease

; ---------------------------------------------------------------------------
player:     movem.l d0-d7/a0-a6,-(sp)
            lea     CUSTOM,a6
            lea     PDATA,a5
            btst    #2,H_FLAGS+1(a5)
            beq.s   .noinit
            bclr    #2,H_FLAGS+1(a5)
            bsr     setup
.noinit:
            ; time, as in the JS frame loop: t++ while playing; at the end loop or stop
            btst    #0,H_FLAGS+1(a5)
            beq.s   .still
            move.w  H_T(a5),d0
            cmp.w   H_END(a5),d0
            bhs.s   .atend
            addq.w  #1,d0
            move.w  d0,H_T(a5)
            bra.s   .still
.atend:     btst    #1,H_FLAGS+1(a5)
            beq.s   .stop
            clr.w   H_T(a5)
            bra.s   .still
.stop:      bclr    #0,H_FLAGS+1(a5)
.still:
            move.w  H_T(a5),d7          ; d7 = t
            move.l  H_EASE(a5),a4       ; a4 = ease tables
            moveq   #0,d6               ; d6 = channels in use (bits)

            ; sprites: data words and positions
            lea     H_SPR(a5),a3
            move.w  H_NSPR(a5),d5
            bra.s   .sprnext
.sprloop:   move.w  (a3)+,d4            ; channel
            bset    d4,d6
            move.w  (a3)+,d0
            lea     0(a5,d0.w),a0
            bsr     tween_num
            move.w  d0,-(sp)            ; x
            move.w  (a3)+,d0
            lea     0(a5,d0.w),a0
            bsr     tween_num
            move.w  d0,-(sp)            ; y
            move.w  (a3)+,d0
            lea     0(a5,d0.w),a0
            bsr     tween_step          ; d0 = image index
            move.w  (sp)+,d3            ; y
            move.w  (sp)+,d2            ; x
            lea     SPRITES,a1
            move.w  d4,d1
            lsl.w   #8,d1
            add.w   d1,d1               ; channel * $200
            add.w   d1,a1
            bsr     posctl
            move.l  H_IMGS(a5),a0
            lsl.w   #6,d0               ; 64 bytes per image
            add.w   d0,a0
            moveq   #31,d1
.img:       move.w  (a0)+,(a1)+
            dbf     d1,.img
            clr.l   (a1)                ; end of sprite
.sprnext:   dbf     d5,.sprloop

            ; channels not in use: empty sprite
            lea     SPRITES,a1
            moveq   #0,d4
.unused:    btst    d4,d6
            bne.s   .used
            clr.l   (a1)
.used:      lea     $200(a1),a1
            addq.w  #1,d4
            cmp.w   #8,d4
            blo.s   .unused

            ; copper list: bitplane and sprite pointers, pair colours (a2 = write pointer)
            move.l  back(pc),a2
            move.w  #BPL1PTH,(a2)+
            move.w  #PF1>>16,(a2)+
            move.w  #BPL1PTH+2,(a2)+
            move.w  #PF1&$ffff,(a2)+
            move.l  #SPRITES,d0
            move.w  #SPR0PTH,d1
            moveq   #7,d2
.sptr:      move.w  d1,(a2)+
            swap    d0
            move.w  d0,(a2)+
            swap    d0
            addq.w  #2,d1
            move.w  d1,(a2)+
            move.w  d0,(a2)+
            addq.w  #2,d1
            add.l   #$200,d0
            dbf     d2,.sptr
            lea     H_COLS(a5),a3
            move.w  #COLOR00+17*2,d4    ; pair p colour k: COLOR(17 + 4p + k)
            moveq   #3,d5
.pair:      moveq   #2,d3
.col:       move.w  (a3)+,d0
            lea     0(a5,d0.w),a0
            move.w  d3,-(sp)
            bsr     tween_col           ; (keeps d4, d5, a2, a3)
            move.w  (sp)+,d3
            move.w  d4,(a2)+
            move.w  d0,(a2)+
            addq.w  #2,d4
            dbf     d3,.col
            addq.w  #2,d4               ; skip COLOR(20 + 4p)
            dbf     d5,.pair
            move.l  #$fffffffe,(a2)+    ; end
            lea     back(pc),a0
            move.l  (a0),d0
            move.l  d0,COP1LCH(a6)      ; COP1LCH + COP1LCL
            move.w  d0,COPJMP1(a6)      ; strobe: restart the copper there
            cmp.l   #COPPER_A,d0
            beq.s   .tob
            move.l  #COPPER_A,(a0)
            bra.s   .flipped
.tob:       move.l  #COPPER_B,(a0)
.flipped:
            movem.l (sp)+,d0-d7/a0-a6
            rts

back:       dc.l    COPPER_A            ; copper list to write next (double buffered)

; ---------------------------------------------------------------------------
; posctl: d2 = x, d3 = y, a1 = sprite data -> writes SPRxPOS, SPRxCTL (a1 += 4)
; Same bits as spritePosCtl() in amigo/src/sprites.ts. Uses d1-d3, keeps d0.
posctl:     move.w  d0,-(sp)
            move.w  d3,d1
            add.w   #FIRST_LINE,d1      ; d1 = vstart
            move.w  d2,d0
            add.w   #$80,d0             ; d0 = hstart
            move.w  d1,d2
            lsl.w   #8,d2               ; (vstart & $ff) << 8
            move.w  d0,d3
            asr.w   #1,d3
            and.w   #$ff,d3
            or.w    d3,d2
            move.w  d2,(a1)+            ; SPRxPOS
            move.w  d1,d2
            add.w   #16,d2              ; d2 = vstop
            move.w  d2,d3
            lsl.w   #8,d3               ; (vstop & $ff) << 8
            asr.w   #8,d2
            and.w   #1,d2
            add.w   d2,d2
            or.w    d2,d3               ; vstop bit 8 << 1
            asr.w   #8,d1
            and.w   #1,d1
            lsl.w   #2,d1
            or.w    d1,d3               ; vstart bit 8 << 2
            and.w   #1,d0
            or.w    d0,d3               ; hstart bit 0
            move.w  d3,(a1)+            ; SPRxCTL
            move.w  (sp)+,d0
            rts

; ---------------------------------------------------------------------------
; Tween (twin of amigo/src/tween.ts). a0 = track, d7 = t, a4 = ease tables.
; Result in d0. Uses d0-d3, a0-a1.

; seg: a1 = left key of the segment around t; d1 = 0 inside a segment,
; 1 before the first key (a1 = first) or after the last (a1 = last)
seg:        move.w  (a0)+,d1            ; n
            move.l  a0,a1
            cmp.w   (a1),d7
            ble.s   .flat               ; t <= first key
            subq.w  #2,d1
            bmi.s   .flat               ; one key: hold it
.find:      cmp.w   6(a1),d7
            blt.s   .inside             ; t < next key
            addq.l  #6,a1
            dbf     d1,.find
.flat:      moveq   #1,d1               ; a1 = first or last key
            rts
.inside:    moveq   #0,d1
            rts

; factor: d2 = ease[ease][p], p = ((t - t0) << 8) / (t1 - t0)
factor:     moveq   #0,d2
            move.w  d7,d2
            sub.w   (a1),d2
            lsl.l   #8,d2
            move.w  6(a1),d3
            sub.w   (a1),d3
            divu    d3,d2               ; p in the low word (0..255)
            move.w  4(a1),d3            ; ease id
            lsl.w   #8,d3
            add.w   d2,d3
            add.w   d3,d3
            move.w  0(a4,d3.w),d2       ; 0..256
            rts

tween_num:  bsr.s   seg
            move.w  2(a1),d0            ; v0
            tst.w   d1
            bne.s   .done
            bsr.s   factor
            move.w  8(a1),d1            ; v1
            sub.w   d0,d1
            muls    d2,d1
            add.l   #128,d1
            asr.l   #8,d1
            add.w   d1,d0               ; v0 + (((v1 - v0) * e + 128) >> 8)
.done:      rts

tween_step: bsr.s   seg
            move.w  2(a1),d0            ; hold the key's value
            rts

; colour: each 4-bit channel of $RGB blends like tween_num
tween_col:  bsr.s   seg
            move.w  2(a1),d0
            tst.w   d1
            bne.s   .done
            bsr.s   factor              ; d2 = e
            movem.l d4-d5,-(sp)
            moveq   #0,d0
            moveq   #8,d3               ; channel shift: 8, 4, 0
.ch:        move.w  2(a1),d4
            lsr.w   d3,d4
            and.w   #15,d4              ; a
            move.w  8(a1),d5
            lsr.w   d3,d5
            and.w   #15,d5              ; b
            sub.w   d4,d5
            muls    d2,d5
            add.l   #128,d5
            asr.l   #8,d5
            add.w   d5,d4               ; a + (((b - a) * e + 128) >> 8)
            lsl.w   d3,d4
            or.w    d4,d0
            subq.w  #4,d3
            bpl.s   .ch
            movem.l (sp)+,d4-d5
.done:      rts

; ---------------------------------------------------------------------------
; setup: the sprite screen, as setupSpriteScreen() + startSpriteScreen()
setup:      lea     PF1,a0
            move.w  #PLANE_BYTES/4-1,d0
.clr:       clr.l   (a0)+
            dbf     d0,.clr
            lea     SPRITES,a0
            moveq   #7,d1
.sclr:      moveq   #72/4-1,d0
            move.l  a0,a1
.sclr2:     clr.l   (a1)+
            dbf     d0,.sclr2
            lea     $200(a0),a0
            dbf     d1,.sclr
            move.w  #$7fff,DMACON(a6)
            move.w  #$1200,BPLCON0(a6)  ; 1 lores plane, colour on
            move.w  #$0000,BPLCON1(a6)
            move.w  #$0024,BPLCON2(a6)  ; sprites in front
            move.w  #$2c81,DIWSTRT(a6)
            move.w  #$2cc1,DIWSTOP(a6)
            move.w  #$0038,DDFSTRT(a6)
            move.w  #$00d0,DDFSTOP(a6)
            move.w  #0,BPL1MOD(a6)
            move.w  #0,BPL2MOD(a6)
            move.w  #BG_COLOUR,COLOR00(a6)
            move.w  #BG_COLOUR,COLOR00+2(a6)
            move.w  #$83a0,DMACON(a6)   ; DMA on: bitplanes, copper, sprites
            rts
