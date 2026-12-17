import sys, struct
slow=open(sys.argv[1],'rb').read(); base=0xc00000
T=[int(x,16) for x in sys.argv[2:]]
for i in range(0,len(slow)-6,2):
    op=struct.unpack('>H',slow[i:i+2])[0]; a=base+i
    if (op & 0xff00) in (0x6100,0x6000,0x6700,0x6600) or (op&0xf000)==0x6000:
        d8=op&0xff
        if d8==0: t=a+2+struct.unpack('>h',slow[i+2:i+4])[0]
        elif d8==0xff: continue
        else: t=a+2+(d8-256 if d8>127 else d8)
        if t in T: print(f'{a:06x}: {"bsr" if (op&0xff00)==0x6100 else "b?? "+hex(op>>8)} -> {t:06x}')
    if op in (0x4eb9,0x4ef9):
        t=struct.unpack('>I',slow[i+2:i+6])[0]
        if t in T: print(f'{a:06x}: {"jsr" if op==0x4eb9 else "jmp"} {t:06x}')
    if op in (0x4eba,0x4efa):
        t=a+2+struct.unpack('>h',slow[i+2:i+4])[0]
        if t in T: print(f'{a:06x}: {"jsr" if op==0x4eba else "jmp"} (pc) {t:06x}')
