import sys, capstone
mem={}
def load(path,base): mem[base]=open(path,'rb').read()
def rd(a,n):
    for b,d in mem.items():
        if b<=a<b+len(d): return d[a-b:a-b+n]
    return b''
load(sys.argv[1],0); load(sys.argv[2],0xc00000)
start=int(sys.argv[3],16); end=int(sys.argv[4],16)
md=capstone.Cs(capstone.CS_ARCH_M68K, capstone.CS_MODE_M68K_000)
md.skipdata=True
for ins in md.disasm(rd(start,end-start), start):
    print(f"{ins.address:06x}: {ins.bytes.hex():<22} {ins.mnemonic} {ins.op_str}")
