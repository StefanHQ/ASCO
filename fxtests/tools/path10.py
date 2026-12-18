"""
Maze live (test 10), path playback: cost and size, overall numbers first.
  python3 -I fxtests/tools/path10.py
Per map, on the built-in 30 s walk (rays every 32): the walk in live asm mode (the 68000 casts every frame)
against path mode (the 68000 plays the baked walk), every frame of it; then each packer: bytes per second
of path against the full span records, the 68000's unpack time (once, at load) and whether its unpacked
bytes equal the baked ones. Every run is checked against the integer twin by the page.
Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import time
from playwright.sync_api import sync_playwright

def wait(pg, js, secs):
    t0 = time.time()
    while time.time() - t0 < secs:
        if pg.evaluate(js): return True
        time.sleep(0.2)
    return False

rows = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.goto('http://127.0.0.1:5173/10-maze-live.html')
    wait(pg, "document.getElementById('log').textContent.startsWith('running')", 120)
    time.sleep(2)
    for m in (0, 1):
        pg.evaluate('window.mazeLive.setMap(%d)' % m)
        pg.evaluate("window.mazeLive.setCpu('asm')"); time.sleep(1.5)
        pg.evaluate('window.mazeLive.setLivePath(true)')
        wait(pg, 'window.mazeLive.pathInfo().live.played >= 1450', 90)
        live = pg.evaluate('window.mazeLive.pathInfo().live')
        pg.evaluate('window.mazeLive.setLivePath(false)')
        packs = {}
        for pk in ('none', 'lz4', 'lzg'):
            pg.evaluate("window.mazeLive.setPack('%s')" % pk)
            pg.evaluate("window.mazeLive.setCpu('path')")
            wait(pg, "(() => { const i = window.mazeLive.pathInfo(); return i.loaded && i.packer === '%s'; })()" % pk, 30)
            n = 1450 if pk == 'lz4' else 50                  # the whole walk once; playback is the same for every packer
            wait(pg, 'window.mazeLive.pathInfo().played >= %d' % n, 90)
            packs[pk] = pg.evaluate('window.mazeLive.pathInfo()')
        info = pg.evaluate('window.mazeLive.asmInfo()')
        rows.append((m, live, packs, info))
        pg.evaluate("window.mazeLive.setCpu('asm')"); time.sleep(1)
    b.close()

for m, live, packs, info in rows:
    pl = packs['lz4']
    name = ['corridors', 'open'][m]
    print('\n%s, 30 s walk, rays every 32 - %% of a frame, avg / worst' % name)
    print('  CPU per frame: live %.1f / %.1f  ->  path %.1f / %.1f   (path frames %d, fps %.1f)' %
          (live['avg']['hook'], live['max']['hook'], pl['avg']['hook'], pl['max']['hook'], pl['played'], pl['fps']))
    for k, lab in (('rays', 'rays / unpack spans'), ('shade', 'shade'), ('planes', 'line planes'), ('mask', 'mask list'), ('drain', 'wait for blits')):
        print('    %-20s live %5.1f / %5.1f   path %5.1f / %5.1f' % (lab, live['avg'][k], live['max'][k], pl['avg'][k], pl['max'][k]))
    raw = pl['rawPerSec']
    print('  path data, bytes per second of path (full span records: %d B/s):' % raw)
    for pk in ('none', 'lz4', 'lzg'):
        i = packs[pk]
        print('    %-5s %5d B/s (%+.0f%%)   unpack once: %.0f%% of a frame   unpacked bytes equal the bake: %s' %
              (pk, i['packedPerSec'], (i['packedPerSec'] / raw - 1) * 100, i['unpackPc'], i['unpackOk']))
    print('  runs checked against the twin: %d, different: %d' % (info['checked'], info['bad']))
    for line in info['badList'][:5]: print('    ', line)
