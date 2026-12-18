/*
 * Chip RAM layout of the 68000 ray stage (fxtests/asm/mazeray.s). The asm has the same numbers as
 * equates; MAGIC and VERSION are checked by the page, so a stale binary is caught rather than misread.
 */
export const RAY = {
    CODE:   0x060000,   // mazeray.bin (run as the host's per-frame hook)
    CTL:    0x064000,   // control block, below
    OUT0:   0x064100,   // output buffer 0: header (OUT below), then 6 words a span (fixed.ts SpanRec), up to 320
    OUT1:   0x065100,   // output buffer 1. The stage writes one while JS reads the other (CTL READY)
    PROF:   0x066100,   // per-ray profile: count word, then column.w, steps.w, VPOS start.l, VPOS end.l
    SIN:    0x067100,   // 1280 words, 2.14: sin, cos = SIN[a + 256]
    UTAB:   0x067B00,   // 320 words, 2.14: u of each column
    RECIP:  0x067E00,   // 4096 words, 4.12: 1 / distance, indexed by the 8.8 distance
    MAP:    0x069E00,   // 18 rows of 32 bytes: the 16 x 16 map inside a one-cell frame of wall
    KEY:    0x06A100,   // 320 words: key of the ray cast at each column (scratch)
    CELL:   0x06A380,   // 320 bytes: cell of the ray cast at each column (scratch)
    STARTS: 0x06A500,   // 320 words: span start columns (scratch)
    XS:     0x06A780,   // 42 words: the sparse columns (scratch)
} as const;

/** Output buffer header (word offsets in bytes); the spans follow at SPANS. */
export const OUT = { EPX: 0, EPY: 2, EANG: 4, ESPACING: 6, RAYS: 8, STEPS: 10, CELLS: 12, COUNT: 14, SPANS: 16 } as const;

/** Control block offsets. In: written by JS. Out: written by the asm. */
export const RC = {
    MAGIC: 0,       // out .l 'MZRY' once running
    VERSION: 4,     // out .w layout version
    ON: 6,          // in  .w 1 = cast every frame
    PX: 8,          // in  .w 8.8
    PY: 10,         // in  .w 8.8
    ANG: 12,        // in  .w 0..1023
    SPACING: 14,    // in  .w 8, 16 or 32
    PROF: 16,       // in  .w 1 = time every ray into the profile
    FRAME: 18,      // out .l count of span lists finished; bumped after READY
    READY: 22,      // out .w which output buffer holds the last finished list (0, 1)
} as const;
export const RAY_MAGIC = 0x4D5A5259;    // 'MZRY'
export const RAY_VERSION = 2;
