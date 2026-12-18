"""
Maze live (test 10), asm mode: per-ray cost of the 68000 ray stage. Turns the stage's profile on, collects
(grid steps, colour clocks) for every ray at a set of poses on both maps, and fits cost = fixed + per_step
* steps. Then, with the profile off, reads the whole hook's cost per frame and splits it into ray setup,
grid steps and the rest (bisection bookkeeping, face checks, the span list). All in % of a PAL frame
(313 lines x 227 colour clocks).

  python3 -I fxtests/tools/prof10.py

Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import time, json
from playwright.sync_api import sync_playwright

FRAME = 313 * 227
POSES = {0: [(1.5, 1.5, 0.0), (2.2, 1.47, 0.0), (11.47, 7.47, 2.88), (7.5, 7.5, 5.5), (3.5, 1.47, 0.785), (5.5, 1.5, 0.35),
             (1.47, 5.8, 1.5708), (7.3, 15.47, 3.1416)],
         1: [(7.5, 14.5, -1.5708), (7.5, 2.5, 1.571), (14.5, 8.5, 3.142), (8.5, 4.5, 1.178), (2.5, 7.5, 0.4), (12.5, 5.5, 2.4),
             (9.5, 9.5, -1.5708), (4.5, 12.5, 0.8)]}

def wait_frames(pg, n):
    f0 = pg.evaluate('window.mazeLive.asmInfo().checked')
    t0 = time.time()
    while pg.evaluate('window.mazeLive.asmInfo().checked') < f0 + n and time.time() - t0 < 20: time.sleep(0.05)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.goto('http://127.0.0.1:5173/10-maze-live.html')
    t0 = time.time()
    while time.time() - t0 < 120 and not pg.inner_text('#log').startswith(('running', 'ERROR')): time.sleep(1)
    time.sleep(2)
    pg.evaluate("window.mazeLive.setCpu('asm')"); time.sleep(2)
    rays, frames = [], []
    for m, poses in POSES.items():
        pg.evaluate('window.mazeLive.setMap(%d)' % m); time.sleep(0.5)
        for (x, y, yaw) in poses:
            pg.evaluate('window.mazeLive.setPose(%f,%f,%f)' % (x, y, yaw))
            pg.evaluate('window.mazeLive.setProf(false)'); wait_frames(pg, 4)
            info = pg.evaluate('window.mazeLive.asmInfo()')
            frames.append((m, info['hook'], info['last']['stats']))
            pg.evaluate('window.mazeLive.setProf(true)'); wait_frames(pg, 3)
            pr = pg.evaluate('window.mazeLive.prof()')
            rays += [(s, cc) for (_, s, cc) in pr if 0 < cc < 20000]
    pg.evaluate('window.mazeLive.setProf(false)')
    info = pg.evaluate('window.mazeLive.asmInfo()')
    b.close()

# least squares: cc = a + b * steps
n = len(rays); sx = sum(s for s, _ in rays); sy = sum(c for _, c in rays)
sxx = sum(s * s for s, _ in rays); sxy = sum(s * c for s, c in rays)
bb = (n * sxy - sx * sy) / (n * sxx - sx * sx); aa = (sy - bb * sx) / n
res = max(abs(c - (aa + bb * s)) for s, c in rays)
pc = lambda cc: cc / FRAME * 100
print('rays profiled: %d   per ray = %.0f + %.1f x steps colour clocks  (= %.0f + %.0f x steps CPU cycles), worst residual %d cc'
      % (n, aa, bb, aa * 2, bb * 2, res))
print('one ray: setup %.3f%% of a frame, each grid step %.4f%%' % (pc(aa), pc(bb)))
print('by length:   steps |  cost, %% of a frame')
for s in (1, 2, 4, 8, 12, 16, 24):
    print('             %5d |  %.3f' % (s, pc(aa + bb * s)))
print()
print('map pose | hook %% | rays steps cells | ray setup %% | grid steps %% | rest %%')
for i, (m, hook, st) in enumerate(frames):
    setup, steps = pc(aa * st['rays']), pc(bb * st['steps'])
    print('%3d %4d | %6.1f | %4d %5d %5d | %11.1f | %12.1f | %6.1f' % (m, i, hook, st['rays'], st['steps'], st['cells'], setup, steps, hook - setup - steps))
print('\nasm = twin, all frames this run: %d of %d' % (info['checked'] - info['bad'], info['checked']), info['firstBad'] or '')
