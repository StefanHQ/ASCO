import sys, time, json
from playwright.sync_api import sync_playwright

task = sys.argv[1] if len(sys.argv) > 1 else 'verify'
shot = sys.argv[2] if len(sys.argv) > 2 else None
timeout_s = int(sys.argv[3]) if len(sys.argv) > 3 else 120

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
    if shot:
        pg.screenshot(path=shot)
    print('cost:', pg.inner_text('#cost'))
    b.close()
