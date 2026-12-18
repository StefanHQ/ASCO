"""
Maze live (test 10), asm mode: bit-exact sweep. Drives the page through random poses on both maps at ray
spacings 8, 16 and 32; the page checks every span list the 68000 writes against the integer twin
(maze-live/fixed.ts), word for word and with the work counts. Also collects the ray stage's cost per frame.

  python3 -I fxtests/tools/asm10.py [poses per map and spacing]

Needs: npm run emu, public/host.adf, npm run dev (port 5173), playwright and google-chrome.
"""
import sys, time, random
from playwright.sync_api import sync_playwright

N = int(sys.argv[1]) if len(sys.argv) > 1 else 100
MAPS = {0: ['################', '#..............#', '#.####.#####.#.#', '#.#....#...#.#.#', '#.#.####.#.#.#.#',
            '#.#......#...#.#', '#.######.#####.#', '#..............#', '######.###.###.#', '#....#...#.#...#',
            '#.##.###.#.#.###', '#.#....#.#.#...#', '#.#.##.#.#.###.#', '#...#..#...#...#', '#.###.######.#.#',
            '#..............#'],
        1: ['################', '#..............#', '#..#....####...#', '#.....#........#', '#..##.#...##...#',
            '#..##.....##...#', '#.........##...#', '#..####........#', '#......#...#...#', '#..#...#.......#',
            '#..#.......###.#', '#......##......#', '#.##...##......#', '#.##.......#...#', '#..............#',
            '################']}

def checked(pg): return pg.evaluate('window.mazeLive.asmInfo().checked')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1300, 'height': 700})
    pg.goto('http://127.0.0.1:5173/10-maze-live.html')
    t0 = time.time()
    while time.time() - t0 < 120 and not pg.inner_text('#log').startswith(('running', 'ERROR')): time.sleep(1)
    time.sleep(2)
    pg.evaluate("window.mazeLive.setCpu('asm')"); time.sleep(2)
    rnd = random.Random(1717)
    costs = {}
    for m, rows in MAPS.items():
        pg.evaluate('window.mazeLive.setMap(%d)' % m)
        for sp in (8, 16, 32):
            pg.evaluate("document.getElementById('rays').value='%d'; document.getElementById('rays').dispatchEvent(new Event('change'))" % sp)
            cs = []
            for i in range(N):
                while True:
                    cx, cy = rnd.randrange(16), rnd.randrange(16)
                    if rows[cy][cx] == '.': break
                pg.evaluate('window.mazeLive.setPose(%f,%f,%f)' % (cx + 0.3 + 0.4 * rnd.random(), cy + 0.3 + 0.4 * rnd.random(), rnd.random() * 6.283))
                c0 = checked(pg); t1 = time.time()
                while checked(pg) < c0 + 3 and time.time() - t1 < 10: time.sleep(0.02)
                cs.append(pg.evaluate('window.mazeLive.asmInfo().hook'))
            costs[(m, sp)] = cs
    info = pg.evaluate('window.mazeLive.asmInfo()')
    b.close()

print('frames checked: %d, different from the twin: %d' % (info['checked'], info['bad']))
for line in info['badList'][:10]: print('  ', line)
print('\nray stage on the 68000, %% of a PAL frame, %d random poses each' % N)
print('map        spacing |  avg | median | worst | frames over 75%')
for (m, sp), cs in costs.items():
    s = sorted(cs)
    print('%-10s %7d | %4.1f | %6.1f | %5.1f | %d of %d' % (['corridors', 'open'][m], sp, sum(s) / len(s), s[len(s) // 2], s[-1], sum(1 for c in s if c > 75), len(s)))
