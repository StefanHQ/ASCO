// PAL timing. Unit: colour clock (cc) = 2 lowres pixels = 2 CPU cycles' worth of bus time.
export const LINES = 312;
export const LINE_CC = 227;
export const FRAME_CC = LINES * LINE_CC; // 70,824 cc per PAL frame

// Visible window the presenter shows, in beam coordinates.
export const FB_W = 384; // lowres pixels
export const FB_H = 272; // lines
export const H0 = 0x61; // first visible beam h (lowres px)
export const V0 = 0x24; // first visible beam line

// Memory
export const CHIP_MAX = 8 << 20; // god mode: 8 MB virtual chip RAM
export const A500_CHIP = 512 * 1024; // stock A500
export const A500_CHIP_1MB = 1024 * 1024; // 1 MB Agnus

// Fixed DMA slots per line used by refresh, disk and audio.
export const SYS_PER_LINE = 11;

// Real copper: about this many instructions fit in one line at 1x speed.
export const COPPER_MAX_PER_LINE = 56;
