/*
 * Chip RAM layout of the 68000 maze stage (fxtests/asm/mazeray.s). The asm has the same numbers as
 * equates; MAGIC and VERSION are checked by the page, so a stale binary is caught rather than misread.
 * Everything sits below $80000 (the 512 KB of a stock A500's chip RAM). Buffers are sized for the worst
 * case, not the usual one: spans and runs tile the 320 columns, so neither can pass 320.
 */
export const RAY = {
    CODE:   0x060000,   // mazeray.bin (run as the host's per-frame hook)
    CTL:    0x064000,   // control block, below
    OUT0:   0x020000,   // output buffer 0 (OUT below). The stage writes one while JS reads the other (CTL READY)
    OUT1:   0x022000,   // output buffer 1
    PROF:   0x024000,   // per-ray profile: count word, then column.w, steps.w, VPOS start.l, VPOS end.l (<= 320)
    SIN:    0x025000,   // 1280 words, 2.14: sin, cos = SIN[a + 256]
    UTAB:   0x025A00,   // 320 words, 2.14: u of each column
    RECIP:  0x026000,   // 4096 words, 4.12: 1 / distance, indexed by the 8.8 distance
    MAP:    0x028000,   // 18 rows of 32 bytes: the 16 x 16 map inside a one-cell frame of wall
    KEY:    0x028400,   // 320 words: key of the ray cast at each column (scratch)
    CELL:   0x028680,   // 320 bytes: cell of the ray cast at each column (scratch)
    STARTS: 0x028800,   // 320 words: span start columns (scratch)
    XS:     0x028B00,   // 42 words: the sparse columns (scratch)
    PAT:    0x029000,   // 128 levels x 4 words: each level's dither pattern, one word per playfield-1 plane
    TH:     0x02A000,   // 65 rows x 128 words: 1/z thresholds of each shade level, per wall angle (fixed.ts)
} as const;

/** Output buffer offsets (bytes). Stamps are VPOSR:VHPOSR longs read at the end of each part. */
export const OUT = {
    EPX: 0, EPY: 2, EANG: 4, ESPACING: 6,   // the inputs this run used
    RAYS: 8, STEPS: 10, CELLS: 12,          // work counts
    EPLANES: 14,                            // playfield-1 planes this run drew (2, 3)
    T_START: 16, T_SPANS: 20, T_RUNS: 24, T_PLANES: 28,
    COUNT: 0x40, SPANS: 0x42,               // span count, then 6 words a span (fixed.ts SpanRec)
    NRUNS: 0x1000, RUNS: 0x1002,            // run count, then 3 words a run: x0, x1, level
    PLANES: 0x1800,                         // the line planes: 40 bytes each, plane 1, 3 (, 5)
} as const;

/** Control block offsets. In: written by JS. Out: written by the asm. */
export const RC = {
    MAGIC: 0,       // out .l 'MZRY' once running
    VERSION: 4,     // out .w layout version
    ON: 6,          // in  .w 1 = run every frame
    PX: 8,          // in  .w 8.8
    PY: 10,         // in  .w 8.8
    ANG: 12,        // in  .w 0..1023
    SPACING: 14,    // in  .w 8, 16 or 32
    PROF: 16,       // in  .w 1 = time every ray into the profile
    FRAME: 18,      // out .l count of runs finished; bumped after READY
    READY: 22,      // out .w which output buffer holds the last finished run (0, 1)
    PLANES: 32,     // in  .w playfield-1 planes: 2 or 3
} as const;
export const RAY_MAGIC = 0x4D5A5259;    // 'MZRY'
export const RAY_VERSION = 3;
