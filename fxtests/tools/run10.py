"""
Headless run of the maze-live test page (test 10): boots the emulator, runs Verify (24 poses at each ray
distance: hardware vs model, sparse vs 320-ray ground truth, cost in % of the frame) and saves the
picture of a few poses 1:1 (320 x 180).

  python3 -I fxtests/tools/run10.py outprefix

Saves outprefix-1.png, outprefix-2.png, ...
Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import sys
import time
from PIL import Image
from playwright.sync_api import sync_playwright

W, H = 320, 180
GREY = {0: (0, 0, 0), 1: (153, 153, 153), 2: (187, 187, 187), 3: (221, 221, 221), 4: (255, 255, 255)}
prefix = sys.argv[1] if len(sys.argv) > 1 else 'maze-live'
POSES = [(2.2, 1.47, 0.0), (5.5, 1.5, 0.35), (7.5, 7.5, 5.5), (10.55, 4.7, 4.27)]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True,
                          args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.on('console', lambda m: print('console:', m.type, m.text[:200]) if m.type == 'error' and 'svg' not in m.text and 'db' not in m.text and '404' not in m.text else None)
    pg.on('pageerror', lambda e: print('pageerror:', str(e)[:300]))
    pg.goto('http://127.0.0.1:5173/10-maze-live.html')
    t0 = time.time()
    while time.time() - t0 < 120:
        t = pg.inner_text('#log')
        if t.startswith('running') or t.startswith('ERROR'):
            break
        time.sleep(1)
    print('log:', pg.inner_text('#log'))
    time.sleep(3)
    print('status:', pg.inner_text('#status'))
    pg.evaluate('window.mazeLive.startVerify()')
    t0 = time.time()
    while time.time() - t0 < 300:
        out = pg.inner_text('#out')
        if out and not out.startswith('verifying'):
            break
        time.sleep(1)
    print(pg.inner_text('#out'))
    for i, (x, y, yaw) in enumerate(POSES, 1):
        pg.evaluate('window.mazeLive.setPose(%f, %f, %f)' % (x, y, yaw))
        time.sleep(1.5)
        cls = pg.evaluate('window.mazeLive.classes()')
        img = Image.new('RGB', (W, H))
        img.putdata([GREY[c] for c in cls])
        img.save('%s-%d.png' % (prefix, i))
        print('saved %s-%d.png' % (prefix, i), pg.inner_text('#status'))
    b.close()
