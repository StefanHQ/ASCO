"""
Headless run of the maze-line test page: boots the emulator, compares the picture with the model
(the mirror rule applied to the data) and with the source reference image, saves the picture 1:1.

  python3 -I fxtests/tools/run.py out.png [diff.png]

diff.png: pixels that differ from reference.png in red, the rest dark (320 x 180, 1:1).
Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import os
import sys
import time
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.join(HERE, '..', 'data', 'reference.png')
W, H = 320, 180
REF_R = {157: 1, 185: 2, 228: 3, 255: 4}     # reference greys / white -> colour class

out_png = sys.argv[1] if len(sys.argv) > 1 else 'maze-line.png'
diff_png = sys.argv[2] if len(sys.argv) > 2 else None

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True,
                          args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1100, 'height': 700})
    pg.on('console', lambda m: print('console:', m.type, m.text[:200]) if m.type == 'error' else None)
    pg.goto('http://127.0.0.1:5173/09-maze-line.html')
    t0 = time.time()
    while time.time() - t0 < 120:
        t = pg.inner_text('#log')
        if t.startswith('running') or t.startswith('ERROR'):
            break
        time.sleep(1)
    print('log:', pg.inner_text('#log'))
    time.sleep(4)                                   # a few frames after the setup
    model = pg.evaluate('window.mazeTest.compare()')
    print('vs model:', pg.inner_text('#result'), model)
    classes = pg.evaluate('window.mazeTest.classes()')
    rgba = bytes(pg.evaluate('window.mazeTest.rgba()'))
    Image.frombytes('RGBA', (W, H), rgba).convert('RGB').save(out_png)
    b.close()

ref = Image.open(REF).convert('RGB')
bad = []
diff = Image.new('RGB', (W, H), (24, 24, 24))
for y in range(H):
    for x in range(W):
        want = REF_R[min(REF_R, key=lambda g: abs(g - ref.getpixel((x, y))[0]))]
        if classes[y * W + x] != want:
            bad.append((x, y))
            diff.putpixel((x, y), (255, 0, 0))
rows = sorted({y for _, y in bad})
print('vs reference.png: %d of %d px differ' % (len(bad), W * H), ('(rows %d-%d, %d rows)' % (rows[0], rows[-1], len(rows))) if rows else '')
if diff_png:
    diff.save(diff_png)
print('picture saved:', out_png)
