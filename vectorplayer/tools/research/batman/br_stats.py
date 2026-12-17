import struct, sys, collections
sys.path.insert(0,'/home/claude/batman')
from br_model import make
from PIL import Image
def raster(verts, chains, W=320, H=180):
    rows=[bytearray(W) for _ in range(H)]
    def edge(a,b):
        (x1,y1),(x2,y2)=verts[a],verts[b]
        if y1==y2 or (x1==x2==0): return
        if y1>y2: x1,y1,x2,y2=x2,y2,x1,y1
        for y in range(y1,y2):
            xi=int(x1+(x2-x1)*(y-y1)/(y2-y1)+0.5)
            if 0<=y<H and 0<=xi<W: rows[y][xi]^=1
    for closed,idx in chains:
        for k in range(len(idx)-1): edge(idx[k],idx[k+1])
        if closed: edge(idx[-1],idx[0])
    out=[]
    for r in rows:
        acc=0; line=bytearray(W)
        for x in range(W-1,-1,-1):
            acc^=r[x]; line[x]=acc|r[x]
        out.append(line)
    return out
def stats(frames, planes, name):
    S=collections.defaultdict(list)
    for fr in frames:
        size,res=fr
        S['bytes'].append(size)
        if res is None: S['empty'].append(1); continue
        n=len(res['verts']); S['verts'].append(n)
        ch=[c for pl in res['planes'] for c in pl]
        S['chains'].append(len(ch)); S['open'].append(sum(1 for c in ch if not c[0]))
        idx=sum(len(c[1]) for c in ch); S['indices'].append(idx)
        edges=sum(len(c[1])-1+(1 if c[0] else 0) for c in ch); S['edges'].append(edges)
        hor=0
        for c in ch:
            ii=c[1]+([c[1][0]] if c[0] else [])
            hor+=sum(1 for a,b in zip(ii,ii[1:]) if res['verts'][a][1]==res['verts'][b][1])
        S['horiz'].append(hor)
        if res['bbox']: S['bbox_h'].append(res['bbox'][1])
        S['vbytes'].append(2*n)
    av=lambda k: sum(S[k])/max(1,len(S[k]))
    print(f"{name}: frames {len(frames)} empty {len(S['empty'])} | bytes avg {av('bytes'):.0f} max {max(S['bytes'])} | verts avg {av('verts'):.1f} max {max(S['verts'] or [0])} | edges avg {av('edges'):.1f} max {max(S['edges'] or [0])} (horizontal, skipped: {av('horiz'):.1f}) | chains {av('chains'):.1f} (open {av('open'):.1f}) | index bytes {av('indices'):.0f} | vertex bytes {av('vbytes'):.0f}" + (f" | bbox h avg {av('bbox_h'):.0f}" if S['bbox_h'] else ''))
    return S
