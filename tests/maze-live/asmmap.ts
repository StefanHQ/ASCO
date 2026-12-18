/*
 * Chip RAM layout of the 68000 maze stage (fxtests/asm/mazeray.s). The asm has the same numbers as
 * equates; MAGIC and VERSION are checked by the page, so a stale binary is caught rather than misread.
 * Everything sits below $80000 (the 512 KB of a stock A500's chip RAM). Buffers are sized for the worst
 * case, not the usual one: spans and runs tile the columns (320, or 400 in roll mode), so neither can pass that.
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
    U4:     0x028400,   // roll mode: 400 words, 2.14: u of each buffer column (tests/maze-roll/fixed-roll.ts)
    PAT:    0x029000,   // 128 levels x 4 words: each level's dither pattern, one word per playfield-1 plane
    STARTS: 0x029400,   // 400 words: span start columns (scratch)
    KEY:    0x029800,   // 400 words: key of the ray cast at each column (scratch)
    CELL:   0x029C00,   // 400 bytes: cell of the ray cast at each column (scratch)
    XS:     0x029E00,   // 51 words: the sparse columns (scratch)
    TH:     0x02A000,   // 65 rows x 128 words: 1/z thresholds of each shade level, per wall angle (fixed.ts)
    CEIL:   0x02E200,   // 400 x 2 words: ceiling (roof) rows of each span's ends (scratch)
    FLR:    0x02E900,   // roll mode: 400 x 2 words: floor rows of each span's ends (scratch)
    BL0:    0x048000,   // blit list of buffer 0: 32 KB (worst case 641 lines x 46 bytes + the rest)
    BL1:    0x050000,   // blit list of buffer 1
    BL2:    0x058000,   // blit list of buffer 2
} as const;

/** A run's record (OUT0 / OUT1), offsets in bytes. Stamps are VPOSR:VHPOSR longs: the run's start, then
 *  the end of each part. The line planes and the blit list are written in place (CTL LINE / MASK, BL0 / BL1). */
export const OUT = {
    EPX: 0, EPY: 2, EANG: 4, ESPACING: 6,   // the inputs this run used
    RAYS: 8, STEPS: 10, CELLS: 12,          // work counts
    EPLANES: 14,                            // playfield-1 planes this run drew (2, 3)
    T_START: 16, T_SPANS: 20, T_RUNS: 24, T_PLANES: 28,
    EDRAW: 32,                              // the buffer this run drew (0, 1)
    NEDGES: 34, LO: 36, HI: 38,             // mask edge lines, and the band of rows they live in
    ESCALE: 40, EBAND: 42, EPARTS: 44,      // the mask settings this run used
    T_EDGES: 48,                            // .l stamp after the blit list
    LIST: 52,                               // .l the blit list's address
    T_DRAIN: 56,                            // .l stamp after waiting for last frame's blits to finish
    EMODE: 60,                              // 0 = live (rays cast), 1 = path (spans from the baked path)
    PFRAME: 62,                             // path mode: the path frame this run played
    T_COP: 64,                              // .l stamp after the copper list (roll mode; else right after T_EDGES)
    EROLL: 68,                              // the roll this run drew (roll mode)
    ERMODE: 70,                             // 0 = test 10's layout, 1 = roll (test 12)
    NOLD: 72,                               // roll mode: last frame's lines drawn again first (erase by redraw)
    COUNT: 0x4C, SPANS: 0x4E,               // span count, then 6 words a span (fixed.ts SpanRec): up to 400
    NRUNS: 0x1400, RUNS: 0x1402,            // run count, then 3 words a run: x0, x1, level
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
    SKIPS: 24,      // out .l runs that found no buffer free to draw (they only saw last frame's blits through)
    SHOWS: 28,      // out .l buffers shown (swaps): new pictures
    PLANES: 32,     // in  .w playfield-1 planes: 2 or 3
    SCALE: 34,      // in  .w mask rows: 1 = 90, 2 = 45
    BAND: 36,       // in  .w 1 = clear, draw and fill only the band between the ceilings
    PARTS: 38,      // in  .w 0 = whole blit list, 1 = clears only, 2 = clears and lines
    COP0: 40,       // in  .l copper list of buffer 0; COP1, COP2 at +4, +8
    LINE0: 52,      // in  .l line planes of buffer 0 (planes 64 bytes apart); then 1, 2
    MASK0: 64,      // in  .l mask plane of buffer 0; then 1, 2
    HOOKS: 76,      // out .l times the hook ran (vertical blanks)
    MODE: 80,       // in  .w 0 = live (rays), 1 = path (tests/maze-live/path.ts)
    PATHGEN: 82,    // in  .w bumped by JS: (re)load the path
    PACKER: 84,     // in  .w 0 = none, 1 = LZ4, 2 = LZG
    PLOADED: 86,    // out .w PATHGEN of the path loaded
    PDATA: 88,      // in  .l the packed path
    PLEN: 92,       // in  .l its length in bytes
    PBUF: 96,       // in  .l where the 68000 unpacks it
    UNPCC: 100,     // out .l colour clocks the last load took (it can span frames)
    PFRAMES: 104,   // out .w frames in the loaded path
    RMODE: 106,     // in  .w 0 = test 10's layout, 1 = roll (test 12: 400 columns, full-height mask, the copper shear)
    ROLL: 108,      // in  .w roll mode: the roll, -68..68 (1024 a turn)
    EDGE: 110,      // in  .l roll mode: the edge plane (180 rows of 52 bytes); JS clears it before starting
} as const;
export const CTL_BYTES = 512;           // JS clears this much at start (128 up is the stage's own)
export const RAY_MAGIC = 0x4D5A5259;    // 'MZRY'
export const RAY_VERSION = 7;
