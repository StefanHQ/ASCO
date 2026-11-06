// Custom chip register map ($DFF000 + offset). Names follow the Hardware Reference Manual.

export const REG: Record<string, number> = {};
export const REGNAME: Record<number, string> = {};

function def(name: string, off: number) {
  REG[name] = off;
  REGNAME[off] = name;
}

(
  [
    ['DMACONR', 0x002], ['VPOSR', 0x004], ['VHPOSR', 0x006],
    ['BLTCON0', 0x040], ['BLTCON1', 0x042], ['BLTAFWM', 0x044], ['BLTALWM', 0x046],
    ['BLTCPTH', 0x048], ['BLTCPTL', 0x04a], ['BLTBPTH', 0x04c], ['BLTBPTL', 0x04e],
    ['BLTAPTH', 0x050], ['BLTAPTL', 0x052], ['BLTDPTH', 0x054], ['BLTDPTL', 0x056],
    ['BLTSIZE', 0x058], ['BLTCMOD', 0x060], ['BLTBMOD', 0x062], ['BLTAMOD', 0x064], ['BLTDMOD', 0x066],
    ['BLTCDAT', 0x070], ['BLTBDAT', 0x072], ['BLTADAT', 0x074],
    ['COP1LCH', 0x080], ['COP1LCL', 0x082], ['COP2LCH', 0x084], ['COP2LCL', 0x086],
    ['COPJMP1', 0x088], ['COPJMP2', 0x08a],
    ['DIWSTRT', 0x08e], ['DIWSTOP', 0x090], ['DDFSTRT', 0x092], ['DDFSTOP', 0x094],
    ['DMACON', 0x096], ['INTENA', 0x09a], ['INTREQ', 0x09c],
    ['BPLCON0', 0x100], ['BPLCON1', 0x102], ['BPLCON2', 0x104],
    ['BPL1MOD', 0x108], ['BPL2MOD', 0x10a],
    ['NOOP', 0x1fe],
  ] as const
).forEach(([n, o]) => def(n, o));

for (let i = 0; i < 6; i++) {
  def(`BPL${i + 1}PTH`, 0xe0 + i * 4);
  def(`BPL${i + 1}PTL`, 0xe2 + i * 4);
  def(`BPL${i + 1}DAT`, 0x110 + i * 2);
}
for (let i = 0; i < 8; i++) {
  def(`SPR${i}PTH`, 0x120 + i * 4);
  def(`SPR${i}PTL`, 0x122 + i * 4);
  def(`SPR${i}POS`, 0x140 + i * 8);
  def(`SPR${i}CTL`, 0x142 + i * 8);
  def(`SPR${i}DATA`, 0x144 + i * 8);
  def(`SPR${i}DATB`, 0x146 + i * 8);
}
for (let i = 0; i < 32; i++) def(`COLOR${String(i).padStart(2, '0')}`, 0x180 + i * 2);

export type RegRef = string | number;

/** Register name or byte offset → byte offset. Throws on unknown names so typos fail loudly. */
export function regOff(r: RegRef): number {
  if (typeof r === 'number') return r & 0x1fe;
  const o = REG[r];
  if (o === undefined) throw new Error(`Unknown custom register "${r}"`);
  return o;
}

// Word index into the register file (offset / 2), for hot paths.
export const R_ = {
  DMACONR: 0x01,
  BLTCON0: 0x20, BLTCON1: 0x21, BLTAFWM: 0x22, BLTALWM: 0x23,
  BLTSIZE: 0x2c, BLTCMOD: 0x30, BLTBMOD: 0x31, BLTAMOD: 0x32, BLTDMOD: 0x33,
  BLTCDAT: 0x38, BLTBDAT: 0x39, BLTADAT: 0x3a,
  DIWSTRT: 0x47, DIWSTOP: 0x48, DDFSTRT: 0x49, DDFSTOP: 0x4a,
  BPLCON0: 0x80, BPLCON1: 0x81, BPLCON2: 0x82, BPL1MOD: 0x84, BPL2MOD: 0x85,
  COLOR00: 0xc0,
} as const;

export const s16 = (v: number) => (v & 0x8000 ? v - 0x10000 : v);
export const hex = (v: number, n = 4) => '$' + (v >>> 0).toString(16).toUpperCase().padStart(n, '0');
