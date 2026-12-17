# Headless runs of the vector asm page (tests/11-vector-asm.html) against a local dev server.
# What: verify / sweep / check-shown / look, printed as text. Why: the numbers in the reports come from here.
# How:  npm run dev  (port 5173), then
#   python3 vp_headless.py verify  <data.json|data|cubes> 0,1,4        edge modes to verify
#   python3 vp_headless.py sweep   <data.json> "[[2,0],[3,1]]" [hold]  [slots, cpumax] pairs; hold 1 = 50 fps
#   python3 vp_headless.py check   <data.json>                         pipelined frames on screen vs the model
#   python3 vp_headless.py look    <data.json>                         counters + screenshot vp_look.png
# Needs playwright and google-chrome.
import sys, time, json
from playwright.sync_api import sync_playwright

task, arg = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else ''
URL = 'http://127.0.0.1:5173/11-vector-asm.html'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1200, 'height': 700})
    pg.goto(URL)
    t0 = time.time()
    while time.time() - t0 < 90 and not (pg.inner_text('#log').startswith('running') or pg.inner_text('#log').startswith('ERROR')):
        time.sleep(1)
    print('log:', pg.inner_text('#log'))
    def setv(i, v): pg.evaluate("([i,v])=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('change'))}", [i, v])
    if arg.endswith('.json'): pg.set_input_files('#load', arg); time.sleep(3)
    elif arg: setv('data', arg); time.sleep(2)
    if task == 'look':
        time.sleep(4)
        print(pg.inner_text('#cost')); print(pg.inner_text('#out')); pg.screenshot(path='vp_look.png')
    elif task == 'verify':
        for e in sys.argv[3].split(','):
            setv('edges', e); time.sleep(2); print(pg.evaluate('window.vpTest.startVerify()'))
    elif task == 'sweep':
        cfg = sys.argv[3] if len(sys.argv) > 3 else 'undefined'
        hold = sys.argv[4] if len(sys.argv) > 4 else 'undefined'
        print(pg.evaluate('window.vpTest.startSweep(' + cfg + ',' + hold + ')'))
    elif task == 'check':
        for slots, e in [(2, '0'), (3, '1'), (4, '4'), (3, '8')]:
            setv('slots', str(slots)); time.sleep(1); setv('edges', e); time.sleep(3)
            res = []
            for k in range(12):
                res.append(pg.evaluate('window.vpTest.checkShown()')); time.sleep(0.37)
            got = [r for r in res if r]
            print('slots', slots, 'edges', e, 'frames checked', len(got), 'mismatches', [r for r in got if r['diff']][:3])
    b.close()
