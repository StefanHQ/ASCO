"""
Cost split of the maze-live blitter list (test 10), in % of the 313-line frame: clear only, clear + lines, everything.
A few poses, each held for a second; the host's start/end beam lines are read from the status block.

  python3 -I fxtests/tools/cost10.py

Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import time
from playwright.sync_api import sync_playwright

LINES = 313
POSES = [(1.5, 1.5, 0.0), (5.5, 1.5, 0.35), (7.5, 7.5, 5.5), (10.55, 4.7, 4.27), (3.5, 5.5, 2.0)]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True,
                          args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.goto('http://127.0.0.1:5173/10-maze-live.html')
    t0 = time.time()
    while time.time() - t0 < 120 and not pg.inner_text('#log').startswith(('running', 'ERROR')):
        time.sleep(1)
    time.sleep(2)
    res = {}
    for parts in ('clear', 'lines', 'full'):
        pg.evaluate("window.mazeLive.setParts('%s')" % parts)
        for i, (x, y, yaw) in enumerate(POSES):
            pg.evaluate('window.mazeLive.setPose(%f, %f, %f)' % (x, y, yaw))
            time.sleep(1.0)
            st = pg.evaluate('window.mazeLive.status()')
            d = st['end'] - st['start']
            if d < 0:
                d += LINES
            res[(parts, i)] = d
    print('blitter list cost, %% of the frame (%d lines), CPU fed' % LINES)
    print('pose | clear | +lines | +fill (full) | lines part | fill part')
    for i in range(len(POSES)):
        c, l, f = res[('clear', i)], res[('lines', i)], res[('full', i)]
        print('%4d | %5.1f | %6.1f | %12.1f | %10.1f | %9.1f' % (i + 1, c / LINES * 100, l / LINES * 100, f / LINES * 100, (l - c) / LINES * 100, (f - l) / LINES * 100))
    b.close()
