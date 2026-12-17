# Track 3: data/cost estimates of raster methods on a mask clip (320x180), vs vectors.
# What: changed 16x16 tiles, unique tiles per 128 frames, changed bytes (ANIM op5 style), row crossings (spans), boundary steps (chain code).
# How:  python3 raster_methods.py <video>   (needs ffmpeg, numpy)
import subprocess, sys, numpy as np
raw = subprocess.run(['ffmpeg','-v','error','-i',sys.argv[1],'-vf','scale=320:180:flags=area,format=gray','-f','rawvideo','-pix_fmt','gray','-'], capture_output=True).stdout
F = np.frombuffer(raw, np.uint8).reshape(-1,180,320) > 128; n = len(F)
P = np.zeros((n,192,320), bool); P[:,:180] = F
T = P.reshape(n,12,16,20,16).transpose(0,1,3,2,4).reshape(n,240,256)
print('changed 16x16 tiles/frame avg', np.mean([(T[i]!=T[i-1]).any(1).sum() for i in range(1,n)]))
for c in range(0,n,128): print(' unique tiles in chunk', c, len(set(map(bytes, T[c:c+128].reshape(-1,256)))))
B = np.packbits(F, axis=2)
print('changed bytes/frame avg', np.mean([(B[i]!=B[i-1]).sum() for i in range(1,n)]))
print('row crossings/frame avg', np.mean([np.count_nonzero(np.diff(np.pad(F[i],((0,0),(1,1))).astype(np.int8),axis=1)) for i in range(n)]))
print('boundary steps/frame avg', np.mean([np.count_nonzero(np.diff(np.pad(F[i],1).astype(np.int8),axis=0))+np.count_nonzero(np.diff(np.pad(F[i],1).astype(np.int8),axis=1)) for i in range(n)]))
