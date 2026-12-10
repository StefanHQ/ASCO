/*
 * The sketch overlay: a paint document laid over the demo as a picture, at the demo's
 * time. The scene links it (a file in proto/); with no link, or when the linked file
 * is the one open in PAINT, the live document is used, so edits show at once.
 * The sketch starts with the scene; past its own end it holds its last frame.
 * It is only a picture: nothing of it goes into the demo.
 */
import * as P from './pstore';
import * as D from './pdoc';
import * as Pr from './project';
import { parse } from './pfile';

let cv: HTMLCanvasElement | null = null, key = '';
/** The linked document read from the project (when it is not the one open in PAINT). */
let linked: { file: string; doc: D.Doc | null; ver: number; error: string } | null = null, loads = 0;

let pfile: string | null = null;
function linkedDoc(): D.Doc | null {
    const file = P.st.overlay.file;
    if (P.st.file !== pfile) { pfile = P.st.file; linked = null; }        // PAINT opened another document: read the file again
    if (!file || file === P.st.file) return P.st.doc;
    if (!linked || linked.file !== file) {
        linked = { file, doc: null, ver: ++loads, error: '' };
        const mine = linked;
        if (Pr.proj.dir) Pr.readText(file).then(t => { mine.doc = parse(t); mine.ver = ++loads; P.changed(); })
            .catch(e => { mine.error = (e as Error).message; P.changed(); });
    }
    return linked.doc;
}
/** Reads the linked file again (after it was saved from PAINT, or the project opened). */
export function reloadLinked(): void { linked = null; P.changed(); }
Pr.whenOpened(reloadLinked);

/** The sketch at demo frame t, as a 320 x 256 canvas (undrawn pixels are clear); null while the linked file is not there. */
export function sketchAt(t: number): HTMLCanvasElement | null {
    const doc = linkedDoc();
    if (!doc) return null;
    const f = Math.max(0, Math.min(doc.length - 1, t)), k = (doc === P.st.doc ? 'live:' + P.getVersion() : 'file:' + linked!.ver) + ':' + f;
    if (!cv) { cv = document.createElement('canvas'); cv.width = D.DOC_W; cv.height = D.DOC_H; }
    if (k !== key) {
        key = k;
        const ctx = cv.getContext('2d')!, img = ctx.createImageData(D.DOC_W, D.DOC_H);
        D.composite(D.atTime(doc, f), new Uint32Array(img.data.buffer), true);
        ctx.putImageData(img, 0, 0);
    }
    return cv;
}
