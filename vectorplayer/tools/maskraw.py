import time
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width':1100,'height':700})
    pg.goto('http://127.0.0.1:5173/08-mask-fill.html')
    t0=time.time()
    while time.time()-t0<90 and not pg.inner_text('#log').startswith('running'): time.sleep(1)
    time.sleep(3)
    def setv(i,v):
        pg.evaluate("([i,v])=>{const e=document.getElementById(i);e.value=v;e.dispatchEvent(new Event('change'))}",[i,v])
    def setc(i,v):
        pg.evaluate("([i,v])=>{const e=document.getElementById(i);e.checked=v;e.dispatchEvent(new Event('change'))}",[i,v])
    setv('mode','cpu')
    for n in ('128','256'):
        setv('n',n)
        for fill in (False, True):
            setc('fill', fill)
            time.sleep(1.5)
            rows=[]
            for k in range(8):
                st=pg.evaluate("window.maskTest.status()")
                rows.append((st['frame'],st['start'],st['end']))
                time.sleep(0.06)
            print('n',n,'fill',fill,rows)
    b.close()
