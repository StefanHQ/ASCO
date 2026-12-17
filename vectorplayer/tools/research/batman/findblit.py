import sys, struct, re
def scan(path, base):
    d=open(path,'rb').read()
    hits=[]
    # immediate word values typical for line mode / fill
    for val in (0x0bca,0x0b4a,0x0bfa,0x0b5a,0x0b6a,0x0a4a,0x0aca, 0x09f0, 0x0dfc):
        pat=struct.pack('>H',val)
        for m in re.finditer(re.escape(pat), d):
            a=m.start()
            if a%2: continue
            op=struct.unpack('>H',d[a-2:a])[0] if a>=2 else 0
            # move.w #imm,... opcodes: 0011 xxx xxx 111 100 -> (op & 0xf03f)==0x303c
            if (op & 0xf03f)==0x303c or (op&0xffc0)==0x0c40 or op==0x0c6e:  # move.w #, cmp
                hits.append((base+a-2, f'#{val:04x} op={op:04x}'))
    # octant tables (bytes)
    sets=[{1,0x11,9,0x15,5,0x19,0xd,0x1d},{3,0x13,0xb,0x17,7,0x1b,0xf,0x1f},{0x41,0x51,0x49,0x55,0x45,0x59,0x4d,0x5d}]
    for i in range(len(d)-8):
        s=set(d[i:i+8])
        if len(s)==8 and s in sets: hits.append((base+i,'octant bytes '+d[i:i+8].hex()))
    for i in range(0,len(d)-16,2):
        w=struct.unpack('>8H',d[i:i+16])
        s=set(x&0xff for x in w)
        if len(set(w))==8 and all(x<0x100 or (x&0xff00) in (0x0b00,0x0a00) for x in w) and s in sets: hits.append((base+i,'octant words '+d[i:i+16].hex()))
    # absolute writes to $dff040 / $dff042
    for m in re.finditer(re.escape(bytes.fromhex('00dff040')), d): hits.append((base+m.start(),'abs $dff040 '+d[m.start()-6:m.start()+4].hex()))
    return hits
for path,base in ((sys.argv[1],0),(sys.argv[2],0xc00000)):
    for a,t in scan(path,base): print(f'{a:06x}  {t}')
