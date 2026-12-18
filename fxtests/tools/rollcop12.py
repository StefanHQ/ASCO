"""
Maze roll (test 12), CPU asm: the copper list rebuild while the roll keeps changing, full and half height.
  python3 -I fxtests/tools/rollcop12.py
Sweeps the roll -24..24 about every frame for 4 s, then holds it 2 s: prints the copper part (% of a frame)
of the last 50 runs, CPU busy and fps. Needs: npm run emu, public/host.adf, npm run dev (port 5173).
"""
import time, json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.goto('http://127.0.0.1:5173/12-maze-roll.html')
    t0=time.time()
    while time.time()-t0<120:
        if pg.evaluate("document.getElementById('log').textContent.startsWith('running')"): break
        time.sleep(0.5)
    pg.evaluate("window.mazeRoll.setCpu('asm')"); time.sleep(2)
    for scale in (1, 2):
        pg.evaluate('window.mazeRoll.setScale(%d)' % scale); time.sleep(1)
        # roll changing all the time
        t0 = time.time(); deg = -24; d = 1
        while time.time() - t0 < 4:
            pg.evaluate('window.mazeRoll.setRoll(%d)' % deg); deg += d
            if deg >= 24 or deg <= -24: d = -d
            time.sleep(0.02)
        a = pg.evaluate('window.mazeRoll.asmInfo()')
        cs = sorted(round(x['copper'], 1) for x in a['parts'])
        bz = [round(x['busy'], 1) for x in a['parts']]
        print('scale', scale, 'rolling: copper', cs[:5], '...', cs[-8:], 'median', cs[len(cs)//2], 'busy avg', round(sum(bz)/len(bz),1), 'fps', round(a['fps'],1), 'bad', a['bad'], a['badList'][:2], flush=True)
        time.sleep(2)
        a = pg.evaluate('window.mazeRoll.asmInfo()')
        bz = [round(x['busy'], 1) for x in a['parts']]
        print('scale', scale, 'held: busy avg', round(sum(bz)/len(bz),1), 'max', max(bz), 'fps', round(a['fps'],1), flush=True)
    b.close()
