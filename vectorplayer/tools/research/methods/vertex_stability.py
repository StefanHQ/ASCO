# Track 2: how many vertices repeat between frames (mask-lines JSON), and step sizes for packing.
# How: python3 vertex_stability.py frames.json
import json, sys
from collections import Counter
F = json.load(open(sys.argv[1]))['frames']; near = Counter(); prev = None
for f in F:
    v = [(l[0], l[1]) for l in f['lines']]
    if prev: 
        for p in v: near[min(min(max(abs(p[0]-q[0]), abs(p[1]-q[1])) for q in prev), 9)] += 1
    prev = v
t = sum(near.values()); print(' '.join(f'{k}px:{near[k]/t:.0%}' for k in range(10)))
