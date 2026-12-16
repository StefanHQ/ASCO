// glTF (.glb) animated scene -> per-frame line list (JSON "mask-lines" v1).
// What: projects the meshes through the file's camera, merges the front faces into one outline per frame,
//       clips it to the frame and writes its edges. Why: exact 2D outlines from 3D, no raster tracing.
// How:  cd vectorplayer/tools && npm install && node glb2lines.mjs in.glb out.json
// Supports: top-level nodes (no parents), static scale, animated translation / rotation (LINEAR), one perspective camera
// (static or animated). One frame per animation sample. The camera frame (its aspect) is fitted into the 320x180 region.
// Anything else stops with a message.
import { readFileSync, writeFileSync } from 'node:fs';
import polygonClipping from 'polygon-clipping';

const RX0 = 0, RY0 = 38, RW = 320, RH = 180;
const [inFile, outFile] = process.argv.slice(2);
if (!inFile || !outFile) { console.error('usage: node glb2lines.mjs in.glb out.json'); process.exit(1); }

// --- read the glb ------------------------------------------------------------------------
const buf = readFileSync(inFile);
if (buf.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a .glb file');
let js, bin;
for (let o = 12; o < buf.length;) {
    const len = buf.readUInt32LE(o), type = buf.toString('latin1', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len); o += 8 + len;
    if (type === 'JSON') js = JSON.parse(data.toString('utf8')); else if (type.startsWith('BIN')) bin = data;
}
const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function accessor(i) {
    const a = js.accessors[i], bv = js.bufferViews[a.bufferView];
    const [T, sz] = COMP[a.componentType], n = NCOMP[a.type];
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = bv.byteStride ?? sz * n;
    const out = [];
    for (let k = 0; k < a.count; k++) {
        const row = [];
        for (let c = 0; c < n; c++) row.push(new T(bin.buffer.slice(bin.byteOffset + off + k * stride + c * sz, bin.byteOffset + off + k * stride + (c + 1) * sz))[0]);
        out.push(row);
    }
    return out;
}

// --- small vector / quaternion helpers ------------------------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function rotate(q, v) {                                   // q = [x,y,z,w]
    const [x, y, z, w] = q, t = cross([x, y, z], v).map((a) => 2 * a);
    const c = cross([x, y, z], t);
    return [v[0] + w * t[0] + c[0], v[1] + w * t[1] + c[1], v[2] + w * t[2] + c[2]];
}
const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
function slerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    if (d < 0) { b = b.map((v) => -v); d = -d; }
    if (d > 0.9995) { const r = a.map((v, i) => v + t * (b[i] - v)); const l = Math.hypot(...r); return r.map((v) => v / l); }
    const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
    return a.map((v, i) => v * wa + b[i] * wb);
}

// --- scene: nodes, tracks -----------------------------------------------------------------------
const sceneNodes = js.scenes[js.scene ?? 0].nodes;
for (const i of sceneNodes) if (js.nodes[i].children) throw new Error('node ' + js.nodes[i].name + ' has children: parent transforms are not supported');
const tracks = {};                                          // node -> { translation:[...], rotation:[...] }
let nFrames = 1;
for (const an of js.animations ?? []) for (const ch of an.channels) {
    const s = an.samplers[ch.sampler];
    if ((s.interpolation ?? 'LINEAR') !== 'LINEAR') throw new Error('animation interpolation ' + s.interpolation + ' is not supported (bake to linear)');
    if (!['translation', 'rotation'].includes(ch.target.path)) throw new Error('animated ' + ch.target.path + ' is not supported');
    (tracks[ch.target.node] ??= {})[ch.target.path] = accessor(s.output);
    nFrames = Math.max(nFrames, accessor(s.output).length);
}
const nodeAt = (i, f) => {
    const n = js.nodes[i], tr = tracks[i] ?? {};
    const pick = (arr, dflt) => (arr ? arr[Math.min(f, arr.length - 1)] : dflt);
    return { t: pick(tr.translation, n.translation ?? [0, 0, 0]), r: pick(tr.rotation, n.rotation ?? [0, 0, 0, 1]), s: n.scale ?? [1, 1, 1] };
};
const camNodeIdx = sceneNodes.find((i) => js.nodes[i].camera !== undefined);
if (camNodeIdx === undefined) throw new Error('no camera in the file: export with Cameras ticked');
const cam = js.cameras[js.nodes[camNodeIdx].camera];
if (cam.type !== 'perspective') throw new Error('only a perspective camera is supported');
const tanY = Math.tan(cam.perspective.yfov / 2), aspect = cam.perspective.aspectRatio, znear = cam.perspective.znear;
const meshNodes = sceneNodes.filter((i) => js.nodes[i].mesh !== undefined);
const meshes = meshNodes.map((i) => {
    const prim = js.meshes[js.nodes[i].mesh].primitives[0];
    if (prim.mode !== undefined && prim.mode !== 4) throw new Error('only triangle meshes are supported');
    const pos = accessor(prim.attributes.POSITION);
    const idx = prim.indices !== undefined ? accessor(prim.indices).map((a) => a[0]) : pos.map((_, k) => k);
    return { node: i, pos, idx };
});

// --- projection: camera frame fitted into the region ---------------------------------------------------
const k = Math.min(RW / aspect > RH ? RH * aspect : RW, RW);   // width in pixels of the camera frame inside the region
const fw = k, fh = k / aspect;                                 // frame size in pixels (320 x 180 for 16:9)
const fx0 = RX0 + (RW - fw) / 2, fy0 = RY0 + (RH - fh) / 2;
// NDC [-1,1] -> pixel centres fx0 .. fx0+fw-1, so the border lines stay inside the plane
const toPix = (ndcx, ndcy) => [fx0 + (ndcx + 1) / 2 * (fw - 1), fy0 + (1 - ndcy) / 2 * (fh - 1)];
const project = (c) => toPix(c[0] / -c[2] / (tanY * aspect), c[1] / -c[2] / tanY);

function clipNear(poly) {                                      // Sutherland-Hodgman on z = -znear, camera space
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ain = a[2] <= -znear, bin_ = b[2] <= -znear;
        if (ain) out.push(a);
        if (ain !== bin_) { const t = (-znear - a[2]) / (b[2] - a[2]); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), -znear]); }
    }
    return out;
}
function hull(pts) {                                           // convex hull (monotone chain)
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
}

const frames = [];
const rect = [[[fx0, fy0], [fx0 + fw - 1, fy0], [fx0 + fw - 1, fy0 + fh - 1], [fx0, fy0 + fh - 1], [fx0, fy0]]];
for (let f = 0; f < nFrames; f++) {
    const cn = nodeAt(camNodeIdx, f), qi = conj(cn.r);
    const toCam = (w) => rotate(qi, sub(w, cn.t));
    const faces = [], ref = [];
    for (const m of meshes) {
        const n = nodeAt(m.node, f);
        const cp = m.pos.map((v) => toCam(rotate(n.r, v.map((c, a) => c * n.s[a])).map((c, a) => c + n.t[a])));
        for (let t = 0; t + 2 < m.idx.length; t += 3) {
            const a = cp[m.idx[t]], b = cp[m.idx[t + 1]], c = cp[m.idx[t + 2]];
            if (dot(cross(sub(b, a), sub(c, a)), a) >= 0) continue;           // back face (normal away from the eye)
            const poly = clipNear([a, b, c]);
            if (poly.length < 3) continue;
            const pp = poly.map(project);
            faces.push([[...pp, pp[0]]]);
        }
        if (cp.every((c) => c[2] <= -znear)) {                                 // reference: the cube's own silhouette (convex hull)
            ref.push({ closed: true, pts: hull(cp.map(project)).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]) });
        }
    }
    let lines = [];
    if (faces.length) {
        const merged = polygonClipping.union(...faces);
        const clipped = polygonClipping.intersection(merged, rect);
        for (const poly of clipped) for (const ring of poly) {
            const q = ring.map(([x, y]) => [Math.round(x), Math.round(y)]).filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
            for (let i = 0; i + 1 < q.length; i++) if (q[i][0] !== q[i + 1][0] || q[i][1] !== q[i + 1][1]) lines.push([q[i][0], q[i][1], q[i + 1][0], q[i + 1][1]]);
        }
    }
    frames.push({ lines, ref });
}
writeFileSync(outFile, JSON.stringify({ format: 'mask-lines', version: 1, plane: [320, 256], refFill: 'nonzero', frames }) + '\n');
const counts = frames.map((fr) => fr.lines.length);
console.log('wrote', outFile, '|', frames.length, 'frames | frame', fw.toFixed(0) + 'x' + fh.toFixed(0), '| lines per frame min', Math.min(...counts), 'max', Math.max(...counts), '| empty frames', counts.filter((c) => c === 0).length);
