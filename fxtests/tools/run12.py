"""
Maze roll (test 12): headless Verify, plus pictures at 1:1 at a few rolls.
  python3 -I fxtests/tools/run12.py [outdir] [shots] [asm] [half]
Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import sys, time, struct, zlib, os
from playwright.sync_api import sync_playwright

args = [a for a in sys.argv[1:] if a not in ('shots', 'asm', 'half')]    # shots: only the pictures; asm: CPU asm; half: half-height mask
out = args[0] if args else '/tmp/roll12'
os.makedirs(out, exist_ok=True)

def png(path, w, h, rgba):
    raw = b''.join(b'\x00' + bytes(rgba[y * w * 4:(y + 1) * w * 4]) for y in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))

def wait(pg, js, secs):
    t0 = time.time()
    while time.time() - t0 < secs:
        if pg.evaluate(js): return True
        time.sleep(0.2)
    return False

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.on('pageerror', lambda e: print('pageerror:', str(e)[:300]))
    pg.goto('http://127.0.0.1:5173/12-maze-roll.html')
    wait(pg, "document.getElementById('log').textContent.startsWith('running')", 120)
    time.sleep(1)
    if 'half' in sys.argv:
        pg.evaluate('window.mazeRoll.setScale(2)')
    if 'asm' in sys.argv:
        pg.evaluate("window.mazeRoll.setCpu('asm')")
        time.sleep(2)
    for m in (0, 1) if 'shots' not in sys.argv else ():
        pg.evaluate('window.mazeRoll.setMap(%d)' % m)
        pg.evaluate('window.mazeRoll.startVerify()')
        wait(pg, '!window.mazeRoll.busy()', 300)
        print('\n=== map %s ===' % ['corridors', 'open'][m])
        print(pg.evaluate('window.mazeRoll.out()'))
    # each map's start pose: rolls 0, 12, 24 with the flat floor, and 24 with test 10's bands
    for m in (0, 1):
        pg.evaluate('window.mazeRoll.setMap(%d)' % m)
        for deg, floor in ((0, 'flat'), (12, 'flat'), (24, 'flat'), (24, 'bands')):
            pg.evaluate("window.mazeRoll.setFloor('%s')" % floor)
            pg.evaluate('window.mazeRoll.setRoll(%d)' % deg)
            time.sleep(0.5)
            png('%s/%s-roll%d-%s.png' % (out, ['corridors', 'open'][m], deg, floor), 320, 180, pg.evaluate('window.mazeRoll.rgba()'))
    pg.evaluate("window.mazeRoll.setFloor('flat')")
    b.close()
print('pictures in', out)
