/*
 * The sketch overlay: the paint document as a picture laid over the demo, at the
 * demo's time. The sketch starts with the demo scene; past its own end it holds
 * its last frame. It is only a picture: nothing of it goes into the demo.
 */
import * as P from './pstore';
import * as D from './pdoc';

let cv: HTMLCanvasElement | null = null, key = '';
/** The sketch at demo frame t, as a 320 x 256 canvas (undrawn pixels are clear). Redrawn only when the frame or the document changed. */
export function sketchAt(t: number): HTMLCanvasElement {
    const f = Math.max(0, Math.min(P.st.doc.length - 1, t)), k = P.getVersion() + ':' + f;
    if (!cv) { cv = document.createElement('canvas'); cv.width = D.DOC_W; cv.height = D.DOC_H; }
    if (k !== key) {
        key = k;
        const ctx = cv.getContext('2d')!, img = ctx.createImageData(D.DOC_W, D.DOC_H);
        D.composite(D.atTime(P.st.doc, f), new Uint32Array(img.data.buffer), true);
        ctx.putImageData(img, 0, 0);
    }
    return cv;
}
