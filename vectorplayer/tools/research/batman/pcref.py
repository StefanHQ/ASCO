import sys, struct
slow=open(sys.argv[1],'rb').read(); base=0xc00000
targets=[int(x,16) for x in sys.argv[2:]]
for i in range(0,len(slow)-4,2):
    op=struct.unpack('>H',slow[i:i+2])[0]
    if (op & 0xf1ff)==0x41fa:   # lea d16(pc),an
        disp=struct.unpack('>h',slow[i+2:i+4])[0]; t=base+i+2+disp
        for T in targets:
            if T-0x40<=t<=T+0x280: print(f'{base+i:06x}: lea {t:06x}(pc),a{(op>>9)&7}   (target {T:06x}{t-T:+#x})')
