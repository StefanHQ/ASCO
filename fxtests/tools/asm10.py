"""
Maze live (test 10), asm mode: bit-exact sweep and cost. Drives the page through random poses on both maps
at ray spacings 8, 16 and 32; the page checks every run the 68000 makes against the integer twin
(maze-live/fixed.ts): span list, work counts, runs, line planes. Prints the cost first: CPU per part (beam
stamps) and the frame's whole CPU work (busy), % of a frame, and new pictures a second (fps).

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
                a0 = pg.evaluate("(() => { const i = window.mazeLive.asmInfo(); return [i.hooks, i.shows]; })()")
                time.sleep(0.4)                 # the pose held: new pictures per vertical blank
                r = pg.evaluate("""(() => { const i = window.mazeLive.asmInfo();
                    return Object.assign({}, i.last.parts, { hooks: i.hooks, shows: i.shows, nrays: i.last.stats.rays,
                        nsteps: i.last.stats.steps, nedges: i.last.edges, nspans: i.last.spans }); })()""")
                r['fps'] = (r['shows'] - a0[1]) / max(1, r['hooks'] - a0[0]) * 50
                r['busy'] = r['hook']           # the frame's work: its parts + waiting for last frame's blits
                cs.append(r)
            costs[(m, sp)] = cs
    info = pg.evaluate('window.mazeLive.asmInfo()')
    b.close()

print('runs checked: %d, different from the twin: %d, skipped (started late): %d' % (info['checked'], info['bad'], info['skips']))
for line in info['badList'][:10]: print('  ', line)
print('\n%% of a PAL frame, %d random poses each, avg / worst' % N)
print('busy = the frame\'s CPU work: rays, shade, line planes, mask list, and waiting for last frame\'s blits (wait);')
print('the blits themselves run alongside (the CPU feeds them between rays). fps = new pictures a second (50 = every frame)')
keys = ['busy', 'rays', 'shade', 'planes', 'mask', 'drain', 'fps']
print('map        sp | ' + ' | '.join('%11s' % k for k in keys) + ' | busy > 100%')
for (m, sp), cs in costs.items():
    worst = lambda k: min(c[k] for c in cs) if k == 'fps' else max(c[k] for c in cs)   # fps: the lowest is the worst
    cells = ['%4.1f / %4.1f' % (sum(c[k] for c in cs) / len(cs), worst(k)) for k in keys]
    print('%-10s %2d | ' % (['corridors', 'open'][m], sp) + ' | '.join('%11s' % x for x in cells) + ' | %d of %d' % (sum(1 for c in cs if c['busy'] > 100), len(cs)))

# --- single items: least-squares fits over every pose measured above -----------------------------------
def lsq(rows, ys):
    """Solves the normal equations (A'A) x = A'y for a few columns; pure Python, no numpy needed."""
    n = len(rows[0])
    ata = [[sum(r[i] * r[j] for r in rows) for j in range(n)] for i in range(n)]
    aty = [sum(r[i] * y for r, y in zip(rows, ys)) for i in range(n)]
    for c in range(n):                              # Gauss-Jordan
        p = max(range(c, n), key=lambda k: abs(ata[k][c]))
        ata[c], ata[p], aty[c], aty[p] = ata[p], ata[c], aty[p], aty[c]
        for k in range(n):
            if k != c and ata[c][c]:
                f = ata[k][c] / ata[c][c]
                ata[k] = [a - f * b for a, b in zip(ata[k], ata[c])]
                aty[k] -= f * aty[c]
    return [aty[i] / ata[i][i] for i in range(n)]

allc = [c for cs in costs.values() for c in cs]
CYC = 2 * 313 * 227 / 100                           # CPU cycles in 1% of a PAL frame
m0, m1 = lsq([[1, c['nedges']] for c in allc], [c['mask'] for c in allc])
r0, r1, r2 = lsq([[1, c['nrays'], c['nsteps']] for c in allc], [c['rays'] for c in allc])
print('\nsingle items (fit over all %d poses), %% of a frame (CPU cycles):' % len(allc))
print('  mask list: %.2f%% (%d) a frame + %.3f%% (%d) per edge line' % (m0, m0 * CYC, m1, m1 * CYC))
print('  rays:      %.2f%% (%d) a frame + %.3f%% (%d) per ray + %.4f%% (%d) per grid step' % (r0, r0 * CYC, r1, r1 * CYC, r2, r2 * CYC))
