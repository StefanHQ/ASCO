# Runs tests/check-scroller.html (dev server on port 5199, public/emu + public/scrollbench.bin in place)
# and prints its result: asm.scroll_frame vs the TS level, word for word, and its cost in % of a frame.
import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:5199/check-scroller.html')
    t0 = time.time()
    while time.time() - t0 < 300:
        r = pg.evaluate('window.result || null')
        if r: break
        time.sleep(2)
    print(r); print('log:', pg.inner_text('#log')[-300:]); print('errors', errs[:3]); b.close()
