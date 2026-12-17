import struct, sys
names={0x7fa68:'edge2list',0x7fa6e:'playlist',0x7fa74:'contab',0x7fa7a:'prepass',0x7fa80:'vtx0',0x7fa86:'vtxB',0x7fa8c:'drawpolys',0x7fa92:'f92',0x7fa98:'f98',0x7fa9e:'f9e',0x7faa4:'cpuclear',0x7faaa:'faaa',0x7fab0:'lineinit',0x7fab6:'linetabs'}
for k in sys.argv[1:]:
    chip=open(f'{k}_chip.bin','rb').read(); slow=open(f'{k}_slow.bin','rb').read()
    cb=struct.unpack('>I',chip[0x7fbe8:0x7fbec])[0]; fr=struct.unpack('>I',chip[0x7fbe4:0x7fbe8])[0]
    print(f'== {k}: vblank cb {cb:06x}, frame {fr}, vec6c {struct.unpack(">I",chip[0x6c:0x70])[0]:06x}', open(f'{k}_dbg.txt').read().replace('\n',' ') if True else '')
    for t,n in names.items():
        for op in (b'\x4e\xb9',):
            p=op+struct.pack('>I',t); i=slow.find(p)
            while i>=0: print(f'   {0xc00000+i:06x}: jsr {n}'); i=slow.find(p,i+1)
