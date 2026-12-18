/*
 * Maze core (test 10): the map, the camera, sparse rays and the span list.
 * Pure code, no emulator. Everything here is "god mode" JS (js.*): the display
 * trick of test 9 is fed from it, nothing in here has a 68000 twin yet.
 *
 * A frame = the camera looks at a grid of walls (90 degrees to each other).
 * Rays are cast every few columns; where neighbouring rays hit different wall
 * planes the column of the change is found exactly by bisection. A flat wall
 * plane has a straight top edge on the screen (1/z is linear in x), so one
 * span = columns x0..x1 of one plane, a shade level and the two ends of its top edge.
 * The level becomes a vertical dither pattern in dither.ts; one level per wall, as now.
 */

import { colourAt, fogNorm, maxLevel, snap, type Shade } from './dither';

export const W = 320;                       // screen columns
export const HALF = 90;                     // rows above the horizon (the mask stores these)
export const FOCAL = 228;                   // px: 2 * atan(160 / 228) = 70.1 degrees field of view
export const K = FOCAL / 2;                 // wall half height (0.5 cell) x focal: top edge y = HALF - K / z
export const AMBIENT = 0.15;                // how lit a wall is that faces fully edge on, before fog
export const DRAW_FRACTION = 2 / 3;         // draw distance as a share of the map's width
export const RADIUS = 0.25;                 // the camera stays this far (cells) from a wall

export interface Pose { x: number; y: number; yaw: number }   // cells, cells, radians (0 = east, y grows south)

/** The maps. `corridors`: one-cell corridors, walls one cell thick. `open`: halls with islands of wall
 *  and single-cell pillars - longer sight lines, about 3x the spans and mask edges, and nearly 3x the
 *  grid steps a ray takes. */
export interface MazeMap { name: string; rows: string[]; start: Pose }

export const MAPS: MazeMap[] = [
    {
        name: 'corridors',
        start: { x: 1.5, y: 1.5, yaw: 0 },
        rows: [
            '################',
            '#..............#',
            '#.####.#####.#.#',
            '#.#....#...#.#.#',
            '#.#.####.#.#.#.#',
            '#.#......#...#.#',
            '#.######.#####.#',
            '#..............#',
            '######.###.###.#',
            '#....#...#.#...#',
            '#.##.###.#.#.###',
            '#.#....#.#.#...#',
            '#.#.##.#.#.###.#',
            '#...#..#...#...#',
            '#.###.######.#.#',
            '#..............#',
        ],
    },
    {
        name: 'open',
        start: { x: 7.5, y: 14.5, yaw: -Math.PI / 2 },
        rows: [
            '################',
            '#..............#',
            '#..#....####...#',
            '#.....#........#',
            '#..##.#...##...#',
            '#..##.....##...#',
            '#.........##...#',
            '#..####........#',
            '#......#...#...#',
            '#..#...#.......#',
            '#..#.......###.#',
            '#......##......#',
            '#.##...##......#',
            '#.##.......#...#',
            '#..............#',
            '################',
        ],
    },
];

export let MAP_TEXT = MAPS[0].rows;
export let MAP_W = MAP_TEXT[0].length, MAP_H = MAP_TEXT.length;
let current = 0;

/** Switches map and gives back its start pose. */
export function setMap(i: number): Pose {
    current = i;
    MAP_TEXT = MAPS[i].rows;
    MAP_W = MAP_TEXT[0].length;
    MAP_H = MAP_TEXT.length;
    return { ...MAPS[i].start };
}
export const startPose = (): Pose => ({ ...MAPS[current].start });
export const mapIndex = (): number => current;

/** Draw distance in cells: at and past it everything is the darkest colour, which with the 2-plane
 *  palette is black, so walls fade out before the far side of the map instead of standing there lit. */
export const drawDist = (): number => DRAW_FRACTION * MAP_W;

export function solid(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= MAP_W || cy >= MAP_H) return true;
    return MAP_TEXT[cy][cx] === '#';
}


/** The camera's vectors for one frame: forward f, right r (screen x grows to the right). */
export interface Cam { px: number; py: number; fx: number; fy: number; rx: number; ry: number; }
export function camOf(p: Pose): Cam {
    const fx = Math.cos(p.yaw), fy = Math.sin(p.yaw);
    return { px: p.x, py: p.y, fx, fy, rx: -fy, ry: fx };
}

/** Walks the pose by (forward, strafe) cells and turns it, sliding along walls. Strafe is positive to
 *  the right, along the camera's right vector. */
export function walk(p: Pose, fwd: number, strafe: number, turn: number): Pose {
    const yaw = p.yaw + turn;
    const f = Math.cos(yaw), g = Math.sin(yaw);
    const dx = f * fwd - g * strafe, dy = g * fwd + f * strafe;
    const free = (x: number, y: number): boolean =>
        !solid(Math.floor(x - RADIUS), Math.floor(y - RADIUS)) && !solid(Math.floor(x + RADIUS), Math.floor(y - RADIUS)) &&
        !solid(Math.floor(x - RADIUS), Math.floor(y + RADIUS)) && !solid(Math.floor(x + RADIUS), Math.floor(y + RADIUS));
    let x = p.x, y = p.y;
    if (free(x + dx, y)) x += dx;
    if (free(x, y + dy)) y += dy;
    return { x, y, yaw };
}

export interface Stats { rays: number; steps: number; cells: number; }
export const newStats = (): Stats => ({ rays: 0, steps: 0, cells: 0 });

/** Screen column -> position across the view plane (-1 .. 1). */
export const uOf = (x: number): number => (x + 0.5 - W / 2) / FOCAL;

export interface Hit {
    key: number;                            // the wall plane: same key = same flat plane (coplanar cells share it)
    side: 0 | 1;                            // 0: the plane is x = const, 1: y = const
    plane: number;                          // the plane's coordinate (cell units)
    step: 1 | -1;                           // the way the ray steps into the wall on that axis
    cell: number;                           // where along the plane it hit (the cell's y for side 0, x for side 1)
    z: number;                              // perpendicular distance
}

/** One grid ray (DDA) through screen column x. */
export const cast = (cam: Cam, x: number, st: Stats): Hit => castU(cam, uOf(x), st);

/** One grid ray (DDA) at position u across the view plane (test 12 casts columns of a wider, zoomed buffer). */
export function castU(cam: Cam, u: number, st: Stats): Hit {
    st.rays++;
    const dx = cam.fx + u * cam.rx, dy = cam.fy + u * cam.ry;
    let mx = Math.floor(cam.px), my = Math.floor(cam.py);
    const ddx = dx === 0 ? 1e30 : Math.abs(1 / dx), ddy = dy === 0 ? 1e30 : Math.abs(1 / dy);
    const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    let sdx = (dx < 0 ? cam.px - mx : mx + 1 - cam.px) * ddx;
    let sdy = (dy < 0 ? cam.py - my : my + 1 - cam.py) * ddy;
    let side: 0 | 1 = 0;
    for (;;) {
        st.steps++;
        if (sdx < sdy) { sdx += ddx; mx += sx; side = 0; } else { sdy += ddy; my += sy; side = 1; }
        if (solid(mx, my)) break;
    }
    const z = side === 0 ? sdx - ddx : sdy - ddy;
    const plane = side === 0 ? (sx > 0 ? mx : mx + 1) : (sy > 0 ? my : my + 1);
    const step = side === 0 ? sx : sy;
    return { key: ((side * 64 + plane) * 2) + (step > 0 ? 1 : 0), side, plane, step, cell: side === 0 ? my : mx, z };
}

/** Is the wall unbroken along its plane between the cells two rays hit? Only cells count that show
 *  this very face: solid, with open space on the viewer's side. A gap (a corridor mouth) or a cell
 *  hidden behind a nearer wall fails, and the caller then looks between the two rays.
 *  Two coplanar wall pieces share a key, so without this an opening between them is swallowed. */
export function faceUnbroken(h: Hit, cell: number, st: Stats): boolean {
    const lo = Math.min(h.cell, cell) + 1, hi = Math.max(h.cell, cell);
    const w = h.step > 0 ? h.plane : h.plane - 1;       // the wall cells' coordinate across the plane
    const v = w - h.step;                               // the cell in front of them, on the viewer's side
    for (let c = lo; c < hi; c++) {
        st.cells++;
        if (h.side === 0 ? (!solid(w, c) || solid(v, c)) : (!solid(c, w) || solid(c, v))) return false;
    }
    return true;
}

export interface Span {
    x0: number; x1: number;                 // columns, inclusive
    key: number; side: 0 | 1; plane: number;
    ya: number; yb: number;                 // the top edge (rows above the horizon, real) at the centre of x0 and of x1
    iz0: number; iz1: number;               // 1 / z at x0 and x1: everything after the ray stage works from these
}

/** A run of columns that share one shade level. Fog varies along a wall, so one span becomes several
 *  runs. Runs feed the two line planes only - the mask and its edges come from the spans, unchanged,
 *  so splitting for fog costs nothing on the blitter. */
export interface Run { x0: number; x1: number; level: number; }

/** How lit a wall plane is by its angle alone, 0..1: straight at the camera is 1, edge on is AMBIENT.
 *  Constant along a plane. Two planes at 45 degrees to the camera get the same value: that is what
 *  "relative to the camera" means. Depth fog, which is not constant along a plane, multiplies it. */
export function angleFactor(cam: Cam, side: 0 | 1): number {
    return AMBIENT + (1 - AMBIENT) * Math.abs(side === 0 ? cam.fx : cam.fy);
}

/** 1 / z of a wall plane in column x. Linear in x along one flat plane, which is what lets a span's
 *  fog be stepped with an add per column instead of a divide. */
export function invZ(cam: Cam, side: 0 | 1, plane: number, x: number): number {
    const u = uOf(x);
    return side === 0 ? (cam.fx + u * cam.rx) / (plane - cam.px) : (cam.fy + u * cam.ry) / (plane - cam.py);
}

/** The shade level of one wall column: its angle times the depth fog. */
export function levelAt(cam: Cam, side: 0 | 1, z: number, sh: Shade): number {
    return snap(maxLevel(sh) * angleFactor(cam, side) * fogNorm(z, K, HALF, drawDist()), sh);
}

/** Top edge of a wall plane in column x (real rows above the horizon; < 0 = above the screen). */
export function topEdge(cam: Cam, side: 0 | 1, plane: number, x: number): number {
    const u = uOf(x);
    const inv = side === 0 ? (cam.fx + u * cam.rx) / (plane - cam.px) : (cam.fy + u * cam.ry) / (plane - cam.py);
    return HALF - K * inv;
}

/** Sparse rays every `spacing` columns, then bisection where neighbours hit different planes. */
export function buildSpans(cam: Cam, spacing: number, st: Stats): Span[] {
    const xs: number[] = [];
    for (let x = 0; x < W; x += spacing) xs.push(x);
    if (xs[xs.length - 1] !== W - 1) xs.push(W - 1);
    const hits = xs.map((x) => cast(cam, x, st));
    const starts: { x: number; hit: Hit }[] = [{ x: 0, hit: hits[0] }];
    const refine = (xa: number, ha: Hit, xb: number, hb: Hit): void => {
        if (ha.key === hb.key && faceUnbroken(ha, hb.cell, st)) return;  // one unbroken flat plane between them
                                                                        // (a thin pillar standing clear of it could still hide)
        if (xb - xa === 1) { starts.push({ x: xb, hit: hb }); return; }
        const xm = (xa + xb) >> 1;
        const hm = cast(cam, xm, st);
        refine(xa, ha, xm, hm);
        refine(xm, hm, xb, hb);
    };
    for (let i = 0; i + 1 < xs.length; i++) refine(xs[i], hits[i], xs[i + 1], hits[i + 1]);
    return starts.map((s, i) => {
        const x0 = s.x, x1 = (i + 1 < starts.length ? starts[i + 1].x : W) - 1;
        const iz0 = invZ(cam, s.hit.side, s.hit.plane, x0), iz1 = invZ(cam, s.hit.side, s.hit.plane, x1);
        return {
            x0, x1, key: s.hit.key, side: s.hit.side, plane: s.hit.plane,
            ya: HALF - K * iz0, yb: HALF - K * iz1, iz0, iz1,
        };
    });
}

/** Cuts every span into runs of one shade level. 1 / z steps by a constant along a flat plane, so a
 *  68000 would walk this with one add and one fog-table lookup a column, no divides. */
export function shadeRuns(cam: Cam, spans: Span[], sh: Shade): Run[] {
    const out: Run[] = [];
    for (const s of spans) {
        const u0 = s.iz0, u1 = s.iz1;
        const du = s.x1 === s.x0 ? 0 : (u1 - u0) / (s.x1 - s.x0);
        let u = u0, start = s.x0, lvl = -1;
        for (let x = s.x0; x <= s.x1; x++, u += du) {
            const l = levelAt(cam, s.side, u > 1e-6 ? 1 / u : 1e6, sh);
            if (l !== lvl) {
                if (lvl >= 0) out.push({ x0: start, x1: x - 1, level: lvl });
                start = x; lvl = l;
            }
        }
        out.push({ x0: start, x1: s.x1, level: lvl });
    }
    return out;
}

/** The shade level of every column. */
export function levelColumns(runs: Run[]): Uint8Array {
    const out = new Uint8Array(W);
    for (const r of runs) out.fill(r.level, r.x0, r.x1 + 1);
    return out;
}

/** The colour index (1..3) of every column: the level turned into its vertical dither pattern.
 *  0 would be the background showing through, which never happens inside a run. */
export function wallColours(runs: Run[], sh: Shade): Uint8Array {
    const out = new Uint8Array(W);
    for (const r of runs) for (let x = r.x0; x <= r.x1; x++) out[x] = colourAt(r.level, x, sh);
    return out;
}

/** Rows of ceiling per column for a span list: the rounded top edge, clamped to the stored rows. */
export function ceilingColumns(spans: Span[]): Uint8Array {
    const out = new Uint8Array(W);
    for (const s of spans) {
        const n = s.x1 - s.x0;
        for (let x = s.x0; x <= s.x1; x++) {
            const y = n === 0 ? s.ya : s.ya + (s.yb - s.ya) * (x - s.x0) / n;
            out[x] = Math.min(HALF, Math.max(0, Math.round(y)));
        }
    }
    return out;
}

export interface Truth { key: Int32Array; level: Uint8Array; ceil: Uint8Array; }

/** The ground truth: one ray for every column, each with its own distance. */
export function truth(cam: Cam, sh: Shade): Truth {
    const st = newStats();
    const key = new Int32Array(W), level = new Uint8Array(W), ceil = new Uint8Array(W);
    for (let x = 0; x < W; x++) {
        const h = cast(cam, x, st);
        key[x] = h.key;
        level[x] = levelAt(cam, h.side, h.z, sh);
        ceil[x] = Math.min(HALF, Math.max(0, Math.round(HALF - K / h.z)));
    }
    return { key, level, ceil };
}

/** Colour index per pixel of the 320 x 180 picture (0 black, 1-3 the three greys): the walls' vertical
 *  dither where the mask is clear, the floor and ceiling's horizontal dither where it is set.
 *  `offset`: the copper delays playfield 1 (the walls) by this many pixels on odd lines, breaking the
 *  vertical lines into a two-row pattern. Playfield 2 - the mask, and so the silhouette - never moves.
 *  Measured on the real chipset: the N pixels scrolled in at the left are index 0, not a wrap of the row.
 *  With BPL1MOD = -40 no extra word is fetched, so the shifter has nothing in it. Index 0 in playfield 1
 *  is transparent, so those pixels show the mask where it is set and the background (black) where it is
 *  not. A leading pad word plus DDFSTRT one word earlier would give them real data. */
export function composite(wallCol: Uint8Array, floorCol: Uint8Array, mask: (x: number, y: number) => boolean,
                          offset = 0): Uint8Array {
    const out = new Uint8Array(W * 2 * HALF);
    for (let y = 0; y < 2 * HALF; y++) {
        const my = y < HALF ? y : 2 * HALF - 1 - y;
        const sh = (y & 1) ? offset : 0;
        for (let x = 0; x < W; x++) {
            const wx = x - sh;
            out[y * W + x] = mask(x, my) ? floorCol[my] : (wx >= 0 ? wallCol[wx] : 0);
        }
    }
    return out;
}

/** Poses looking straight down a corridor: the long walls are then seen at a very shallow angle, and a
 *  corridor mouth in one of them is only a few columns wide. The case that hides gaps between rays. */
export function corridorPoses(): Pose[] {
    const out: Pose[] = [];
    for (const [cy, yaw] of [[1, 0], [1, Math.PI], [7, 0], [7, Math.PI], [15, 0], [15, Math.PI]] as [number, number][])
        for (const x of [2.2, 4.7, 7.3, 11.6]) if (!solid(Math.floor(x), cy)) out.push({ x, y: cy + 0.47, yaw });
    for (const [cx, yaw] of [[1, Math.PI / 2], [1, -Math.PI / 2], [13, Math.PI / 2]] as [number, number][])
        for (const y of [2.3, 5.8, 10.4]) if (!solid(cx, Math.floor(y))) out.push({ x: cx + 0.47, y, yaw });
    return out;
}

/** A fixed, repeatable set of poses for the checks: the corridor views first, then open cells with
 *  random offsets and yaws. */
export function testPoses(n: number): Pose[] {
    let s = 12345;
    const rnd = (): number => { s = (s * 1103515245 + 12345) & 0x7FFFFFFF; return s / 0x7FFFFFFF; };
    const out: Pose[] = [startPose(), ...corridorPoses()];
    while (out.length < n) {
        const cx = Math.floor(rnd() * MAP_W), cy = Math.floor(rnd() * MAP_H);
        if (solid(cx, cy)) continue;
        const p = { x: cx + 0.3 + 0.4 * rnd(), y: cy + 0.3 + 0.4 * rnd(), yaw: rnd() * 2 * Math.PI };
        out.push(p);
    }
    return out.slice(0, Math.max(n, 1));
}
