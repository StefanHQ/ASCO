"""
Maze live (test 10), asm mode: bit-exact sweep and cost. Drives the page through random poses on both maps
at ray spacings 8, 16 and 32; the page checks every run the 68000 makes against the integer twin
(maze-live/fixed.ts): span list, work counts, runs, line planes. Prints the cost first: CPU per part (beam
stamps), the whole hook, the blitter list, and the two together (busy), % of a frame.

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
                for tries in range(20):         # a frame whose run was skipped (started late) has an empty blit list
                    r = pg.evaluate("""(() => { const i = window.mazeLive.asmInfo(), st = window.mazeLive.status();
                        const lines = (st.end - st.start + 313) % 313;
                        return Object.assign({}, i.last.parts, { blit: lines / 313 * 100 }); })()""")
                    if r['blit'] > 1: break
                    time.sleep(0.02)
                r['busy'] = r['hook'] + r['blit']   # the hook, then the blitter list it feeds: one after the other
                cs.append(r)
            costs[(m, sp)] = cs
    info = pg.evaluate('window.mazeLive.asmInfo()')
    b.close()

print('runs checked: %d, different from the twin: %d, skipped (started late): %d' % (info['checked'], info['bad'], info['skips']))
for line in info['badList'][:10]: print('  ', line)
print('\n%% of a PAL frame, %d random poses each, avg / worst' % N)
print('busy = the 68000 hook, then the blitter list it feeds (one after the other): the frame\'s work')
keys = ['busy', 'hook', 'rays', 'shade', 'planes', 'mask', 'blit']
print('map        sp | ' + ' | '.join('%11s' % k for k in keys) + ' | busy > 100%')
for (m, sp), cs in costs.items():
    cells = ['%4.1f / %4.1f' % (sum(c[k] for c in cs) / len(cs), max(c[k] for c in cs)) for k in keys]
    print('%-10s %2d | ' % (['corridors', 'open'][m], sp) + ' | '.join('%11s' % x for x in cells) + ' | %d of %d' % (sum(1 for c in cs if c['busy'] > 100), len(cs)))
