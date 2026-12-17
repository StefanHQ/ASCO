import sys, time, json
from playwright.sync_api import sync_playwright

# maskrun.py verify|sweep [shot.png] [timeout_s]
# maskrun.py tiles file.tvq|file.json|file.vpk [shot.png]: plays the file in both feeder modes and prints cost samples;
#   a tile stream is also checked: the shown plane against the player's model
task = sys.argv[1] if len(sys.argv) > 1 else 'verify'
tvq = sys.argv[2] if task == 'tiles' else None
shot = sys.argv[3 if task == 'tiles' else 2] if len(sys.argv) > (3 if task == 'tiles' else 2) else None
timeout_s = int(sys.argv[3]) if task != 'tiles' and len(sys.argv) > 3 else 120

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True,
                          args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1100, 'height': 700})
    pg.on('console', lambda m: print('console:', m.type, m.text[:200]) if m.type in ('error',) else None)
    pg.goto('http://127.0.0.1:5173/08-mask-fill.html')
    t0 = time.time()
    while time.time() - t0 < 90:
        t = pg.inner_text('#log')
        if t.startswith('running') or t.startswith('ERROR'):
            break
        time.sleep(1)
    print('log:', pg.inner_text('#log'))
    time.sleep(3)
    if task in ('verify', 'sweep'):
        pg.evaluate('window.maskTest.start' + task.capitalize() + '()')
        t0 = time.time()
        while time.time() - t0 < timeout_s:
            out = pg.inner_text('#out')
            if not out.startswith('verifying') and not out.startswith('sweeping') and out:
                break
            time.sleep(1)
        print(pg.inner_text('#out'))
    if task == 'tiles':
        pg.set_input_files('#load', tvq)
        time.sleep(2)
        print(pg.inner_text('#out'))
        for mode in ('copper', 'cpu'):
            pg.select_option('#mode', mode)
            time.sleep(2)
            res = []
            for k in range(6 if tvq.endswith('.tvq') else 0):
                pg.evaluate('window.maskTest.tileCheck()')
                time.sleep(1.5)
                res.append(pg.evaluate('window.maskTest.tileResult()'))
            costs = []
            for k in range(5):
                time.sleep(0.7)
                costs.append(pg.inner_text('#cost'))
            print(mode, 'check:', ' | '.join(res))
            print(mode, 'cost samples:', *costs, sep='\n  ')
    if shot:
        pg.screenshot(path=shot)
    print('cost:', pg.inner_text('#cost'))
    b.close()
