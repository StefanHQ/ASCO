# Track 3: per-track compressibility map of ADF disk images (packed / dense / raw / empty).
# How: python3 adf_scan.py disk1.adf disk2.adf ...
import sys, zlib
for f in sys.argv[1:]:
    b = open(f,'rb').read(); m = ''
    for t in range(160):
        tr = b[t*5632:(t+1)*5632]
        if not any(tr): m += '.'; continue
        r = len(zlib.compress(tr, 9)) / 5632
        m += '#' if r > 0.95 else '+' if r > 0.6 else '-'
    print(f, 'whole disk zlib %.0f%%' % (100*len(zlib.compress(b,9))/len(b))); print(m[:80]); print(m[80:])
