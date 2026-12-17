import struct
def make(slow, base=0xc00000):
    R=lambda a: slow[a-base]
    def dec(p, planes=3, hdr=2, bbox=True):
        n=R(p); p+=1
        if n==0: return p, None
        h=None
        if hdr==2: h=R(p); p+=1
        x=0; vs=[]
        for i in range(n): x+=R(p); vs.append((x,R(p+1))); p+=2
        bb=None
        if bbox: bb=(R(p),R(p+1)); p+=2
        pls=[]
        for pl in range(planes):
            c=R(p); p+=1; ch=[]
            for j in range(c):
                v=R(p); p+=1; closed=True
                if v==0: v=R(p); p+=1; closed=False
                ch.append((closed,[R(p+q) for q in range(v+2)])); p+=v+2
            pls.append(ch)
        return p,dict(h=h,verts=vs,bbox=bb,planes=pls)
    return dec
