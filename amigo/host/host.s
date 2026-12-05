; ---------------------------------------------------------------------------
; Amigo host - floppy boot block (max 1024 bytes)
;
; The ROM boots this from df0. It takes the machine away from the OS, copies
; its resident part to a fixed address and then only does what JS cannot do
; from outside the frame:
;   - run the CPU blit list on the real blitter at the top of every frame
;   - write beam positions to the status block, so JS can show the cost
;   - call a per-frame hook (e.g. the asm player) if JS set one, and time it
;
; Everything else (display setup, copper lists, bitmaps, palette) is written
; by Amigo's JS side through vAmigaHook.
;
; Assembled with vasm (Motorola syntax): vasmm68k_mot -Fbin -m68010
; ---------------------------------------------------------------------------

CUSTOM      equ $dff000
DMACONR     equ $002
VPOSR       equ $004
INTENAR     equ $01c
INTREQR     equ $01e
DMACON      equ $096
INTENA      equ $09a
INTREQ      equ $09c

; Fixed memory map (inside the first 512K of chip RAM, far from where the
; OS loads the boot block). Must match MAP and ST in amigo/src/amigo.ts.
HOST_ADDR   equ $07f000         ; resident host code
STATUS      equ $07f800         ; status block shared with JS
STACK_TOP   equ $07f000         ; supervisor stack grows down from here

; Status block layout
ST_MAGIC    equ 0               ; long  'AMGO' once the host is running
ST_FRAME    equ 4               ; long  frame counter (vertical blanks)
ST_MODE     equ 8               ; word  JS: 1 = run the CPU blit list
ST_LIST     equ 10              ; long  JS: address of the CPU blit list
ST_START    equ 14              ; word  beam line when CPU blits started
ST_END      equ 16              ; word  beam line when CPU blits finished
ST_COPEND   equ 18              ; word  beam line of the copper's done signal
ST_STARTAT  equ 20              ; word  JS: beam line to start CPU blits at
ST_HOOK     equ 22              ; long  JS: per-frame routine to call (0 = none)
ST_HSTART   equ 26              ; long  VPOSR:VHPOSR before the hook
ST_HEND     equ 30              ; long  VPOSR:VHPOSR after the hook

MAGIC       equ $414d474f       ; 'AMGO'

; ---------------------------------------------------------------------------
; Boot block header + entry (a6 = ExecBase)
; ---------------------------------------------------------------------------
            dc.b    'DOS',0
            dc.l    0           ; checksum, filled in by tools/mkadf.mjs
            dc.l    880         ; root block

boot:       lea     takeover(pc),a5
            jsr     -30(a6)     ; exec Supervisor(): runs a5 in supervisor mode

; Supervisor mode from here on; never returns to the OS.
takeover:   move.w  #$2700,sr
            lea     CUSTOM,a4
            move.w  #$7fff,INTENA(a4)
            move.w  #$7fff,INTREQ(a4)
            move.w  #$7fff,INTREQ(a4)
            move.w  #$7fff,DMACON(a4)

            ; 68010 and up: the OS may have moved the vector base; put it
            ; back at 0 so our level 3 vector at $6c is the one used.
            btst    #0,$129(a6) ; AttnFlags: AFB_68010
            beq.s   .novbr
            moveq   #0,d0
            movec   d0,vbr
.novbr:
            ; Copy the resident part to its fixed address. The destination
            ; lies above the boot block buffer, and the copy runs forward.
            lea     resident(pc),a0
            lea     HOST_ADDR,a1
            move.w  #(resident_end-resident)/2-1,d0
.copy:      move.w  (a0)+,(a1)+
            dbf     d0,.copy
            jmp     HOST_ADDR

; ---------------------------------------------------------------------------
; Resident part (position independent, runs at HOST_ADDR)
; ---------------------------------------------------------------------------
            cnop    0,2
resident:   lea     STACK_TOP,sp
            lea     CUSTOM,a4
            lea     STATUS,a3
            clr.l   ST_FRAME(a3)
            clr.w   ST_MODE(a3)
            clr.l   ST_LIST(a3)
            clr.l   ST_START(a3)        ; ST_START + ST_END
            clr.w   ST_COPEND(a3)
            move.w  #2,ST_STARTAT(a3)
            clr.l   ST_HOOK(a3)
            lea     level3(pc),a0
            move.l  a0,$6c.w
            move.w  #$7fff,INTREQ(a4)
            move.w  #$c030,INTENA(a4)   ; master + vertical blank + copper
            move.l  #MAGIC,ST_MAGIC(a3) ; tell JS the host is running
            move.w  #$2000,sr
.idle:      stop    #$2000
            bra.s   .idle

; Level 3 interrupt: vertical blank and copper (blitter interrupt is off)
level3:     movem.l d0-d2/a0-a4,-(sp)
            lea     CUSTOM,a4
            lea     STATUS,a3
            move.w  INTREQR(a4),d0

            btst    #4,d0               ; copper: its blits are done
            beq.s   .notcop
            move.w  #$0010,INTREQ(a4)
            move.w  #$0010,INTREQ(a4)
            bsr.s   beamline
            move.w  d1,ST_COPEND(a3)
.notcop:
            btst    #5,d0               ; vertical blank
            beq.s   .done
            move.w  #$0020,INTREQ(a4)
            move.w  #$0020,INTREQ(a4)
            addq.l  #1,ST_FRAME(a3)
            move.l  ST_HOOK(a3),d1      ; per-frame hook (the routine saves what it uses)
            beq.s   .nohook
            move.l  d1,a0
            move.l  VPOSR(a4),ST_HSTART(a3)
            jsr     (a0)
            move.l  VPOSR(a4),ST_HEND(a3)
.nohook:    tst.w   ST_MODE(a3)
            beq.s   .done
.wait:      bsr.s   beamline            ; start at a fixed line, after JS
            cmp.w   ST_STARTAT(a3),d1   ; has written this frame's data
            blo.s   .wait
            move.w  d1,ST_START(a3)
            move.l  ST_LIST(a3),a0
            bsr.s   runlist
            bsr.s   beamline
            move.w  d1,ST_END(a3)
.done:      movem.l (sp)+,d0-d2/a0-a4
            rte

; d1 = current beam line (0..312)
beamline:   move.l  VPOSR(a4),d1        ; VPOSR:VHPOSR
            lsr.l   #8,d1
            and.w   #$1ff,d1
            rts

; Runs a blit list at a0:
;   word n (number of register writes, 0 = end of list)
;   n x (word register offset, word value)   - the last write starts the blit
; Waits for the blitter before each blit and after the last one.
runlist:    move.w  (a0)+,d1
            beq.s   waitblit
            bsr.s   waitblit
            subq.w  #1,d1
.write:     move.w  (a0)+,d2
            move.w  (a0)+,0(a4,d2.w)
            dbf     d1,.write
            bra.s   runlist

waitblit:   btst    #6,DMACONR(a4)      ; first read: Agnus quirk
.busy:      btst    #6,DMACONR(a4)      ; BBUSY
            bne.s   .busy
            rts

            cnop    0,2
resident_end:
