# Model of Batman Rises' polygon edge stream (simple vertex mode: dx byte + y byte).
import struct, sys
from PIL import Image
slow=open(sys.argv[1],'rb').read()
def rd(a): return slow[a-0xc00000]
def decode_frame(p, planes=2):
    n=rd(p); p+=1
    x=0; verts=[]
    for i in range(n):
        x+=rd(p); y=rd(p+1); p+=2; verts.append((x,y))
    out=[]
    for pl in range(planes):
        chains=[]
        cnt=rd(p); p+=1
        for c in range(cnt):
            v=rd(p); p+=1; closed=True
            if v==0: v=rd(p); p+=1; closed=False
            idx=[rd(p+k) for k in range(v+2)]; p+=v+2
            chains.append((closed,idx))
        out.append(chains)
    return p, verts, out
def raster(verts, chains, W=320, H=200):
    rows=[[0]*W for _ in range(H)]
    def edge(a,b):
        (x1,y1),(x2,y2)=verts[a],verts[b]
        if y1==y2: return
        if x1==x2==0: return
        if y1>y2: x1,y1,x2,y2=x2,y2,x1,y1
        for y in range(y1,y2):
            xx=x1+(x2-x1)*(y-y1)/(y2-y1)
            xi=int(round(xx))
            if 0<=y<H and 0<=xi<W: rows[y][xi]^=1
    for closed,idx in chains:
        for k in range(len(idx)-1): edge(idx[k],idx[k+1])
        if closed: edge(idx[-1],idx[0])
    img=[]
    for r in rows:
        acc=0; line=[0]*W
        for xx in range(W-1,-1,-1):
            acc^=r[xx]; line[xx]=acc|r[xx]
        img.append(line)
    return img
if __name__=='__main__':
    start=int(sys.argv[2],16); nfr=int(sys.argv[3]); planes=int(sys.argv[4]) if len(sys.argv)>4 else 2
    p=start; sizes=[]; stats=[]
    pal=[(0,0,0),(90,90,110),(150,150,170),(220,220,240)]
    for f in range(nfr):
        q,verts,pls=decode_frame(p,planes)
        sizes.append(q-p); stats.append((len(verts),[len(c) for c in pls],[sum(len(i) for _,i in c) for c in pls]))
        if f%10==0 or f<3:
            H=200
            imgs=[raster(verts,c,320,H) for c in pls]
            im=Image.new('RGB',(320,H))
            px=im.load()
            for y in range(H):
                for x in range(320):
                    v=sum(imgs[k][y][x]<<k for k in range(planes)); px[x,y]=pal[v] if v<4 else (255,0,0)
            im.save(f'dec/f{f:03d}.png')
        p=q
    print('end', hex(p), 'avg bytes', sum(sizes)/len(sizes), 'max', max(sizes), 'min', min(sizes))
    for f in (0,1,2,50,99): print(f, sizes[f], stats[f])
