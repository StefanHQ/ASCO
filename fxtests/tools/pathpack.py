"""
Maze live (test 10): packs the span-list streams tools/pathpack.ts wrote, bytes per second of path.
  python3 -I fxtests/tools/pathpack.py [dir] [frames]      (needs: pip install lz4)
RLE is PackBits; LZ4 is the block format at its highest setting (fast to unpack on a 68000); deflate (zlib 9)
stands in for the stronger, slower packers (Shrinkler and the like).
"""
import sys, zlib
import lz4.block

DIR = sys.argv[1] if len(sys.argv) > 1 else '/tmp/pk'
SECONDS = (int(sys.argv[2]) if len(sys.argv) > 2 else 1500) / 50

def rle(b):
    out, i, n = bytearray(), 0, len(b)
    while i < n:
        j = i
        while j + 1 < n and b[j + 1] == b[i] and j - i < 127: j += 1
        if j > i: out += bytes([257 - (j - i + 1), b[i]]); i = j + 1; continue
        j = i
        while j + 1 < n and j - i < 127 and not (j + 2 < n and b[j + 1] == b[j + 2]): j += 1
        out += bytes([j - i]) + b[i:j + 1]; i = j + 1
    return bytes(out)

for mi, name in ((0, 'corridors'), (1, 'open')):
    base = len(open('%s/raw%d' % (DIR, mi), 'rb').read())
    print('%s: bytes per second of path, and against the raw records' % name)
    for lay in ('raw', 'compactiz', 'compact'):
        b = open('%s/%s%d' % (DIR, lay, mi), 'rb').read()
        sizes = [len(b), len(rle(b)), len(lz4.block.compress(b, mode='high_compression', compression=12, store_size=False)), len(zlib.compress(b, 9))]
        print('  %-10s ' % lay + ' | '.join('%s %5d (%+4.0f%%)' % (k, s / SECONDS, (s / base - 1) * 100) for k, s in zip(('unpacked', 'RLE', 'LZ4', 'deflate'), sizes)))
