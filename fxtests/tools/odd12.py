"""Test 12, CPU asm: runs the Verify and prints the raw beam stamps (line, h) of runs whose copper part reads over half a frame.
  python3 -I fxtests/tools/odd12.py
"""
import time, json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page()
    pg.goto('http://127.0.0.1:5173/12-maze-roll.html')
    while not pg.evaluate("document.getElementById('log').textContent.startsWith('running')"): time.sleep(0.5)
    pg.evaluate("window.mazeRoll.setCpu('asm')"); time.sleep(2)
    pg.evaluate('window.mazeRoll.startVerify()')
    while pg.evaluate('window.mazeRoll.busy()'): time.sleep(1)
    for o in pg.evaluate('window.mazeRoll.asmInfo()')['odd']: print(json.dumps(o))
    b.close()
