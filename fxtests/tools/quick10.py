"""
Maze live (test 10): quick check that asm and path modes still match the integer twin (a few seconds each).
  python3 -I fxtests/tools/quick10.py
"""
import time, json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.on('pageerror', lambda e: print('pageerror:', str(e)[:300]))
    pg.goto('http://127.0.0.1:5173/10-maze-live.html')
    t0=time.time()
    while time.time()-t0<120:
        if pg.evaluate("document.getElementById('log').textContent.startsWith('running')"): break
        time.sleep(0.5)
    for mode in ('asm', 'path'):
        pg.evaluate("window.mazeLive.setCpu('%s')" % mode); time.sleep(6)
        a = pg.evaluate('window.mazeLive.asmInfo()')
        print(mode, 'checked', a['checked'], 'bad', a['bad'], a['badList'][:2], 'fps', round(a['fps'],1), flush=True)
    print(pg.evaluate("document.getElementById('log').textContent")[:200])
    b.close()
