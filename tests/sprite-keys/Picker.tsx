// Colour picker, ported from CopperForge: hue ring + saturation/brightness square,
// R/G/B sliders (0-F) and H/S/B sliders. Every colour snaps to the Amiga's 4096.
import { useEffect, useRef, useState } from 'react';

const PW = 184, PC = 92, RO = 90, RI = 72, SQ = Math.floor(RI * Math.SQRT2) - 6, SX = PC - (SQ >> 1);
export const hex3 = (c: number): string => c.toString(16).toUpperCase().padStart(3, '0');
export const css12 = (c: number): string => '#' + [(c >> 8) & 15, (c >> 4) & 15, c & 15].map(v => (v * 17).toString(16).padStart(2, '0')).join('');
const LUT = new Uint32Array(4096);
for (let c = 0; c < 4096; c++) { const r = (c >> 8 & 15) * 17, g = (c >> 4 & 15) * 17, b = (c & 15) * 17; LUT[c] = (0xFF000000 | (b << 16) | (g << 8) | r) >>> 0; }

function hsv12(h: number, s: number, v: number): number {
    const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    const q = (x: number) => Math.round(x * 15);
    return q(f(5)) << 8 | q(f(3)) << 4 | q(f(1));
}
function toHsv(c: number) {
    const r = ((c >> 8) & 15) / 15, g = ((c >> 4) & 15) / 15, b = (c & 15) / 15, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) { if (mx === r) h = 60 * (((g - b) / d) % 6); else if (mx === g) h = 60 * ((b - r) / d + 2); else h = 60 * ((r - g) / d + 4); }
    return { h: (h + 360) % 360, s: mx ? d / mx : 0, v: mx };
}

interface Props { value: number; anchor: DOMRect; title: string; onChange: (c: number) => void; onClose: () => void; }

export function Picker({ value, anchor, title, onChange, onClose }: Props) {
    const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
    // HSB moves keep their exact values; the colour is their nearest Amiga colour
    const [hsv, setHsv] = useState(() => toHsv(value));
    const last = useRef(value);
    useEffect(() => {                                   // follow outside changes (scrubbing, hex field)
        if (value !== last.current) { const t = toHsv(value); setHsv(o => ({ h: t.s ? t.h : o.h, s: t.s, v: t.v })); last.current = value; }
    }, [value]);
    const setFromHsv = (n: { h: number; s: number; v: number }) => { setHsv(n); const c = hsv12(n.h, n.s, n.v); last.current = c; onChange(c); };
    const setFromRgb = (c: number) => { const t = toHsv(c); setHsv(o => ({ h: t.s ? t.h : o.h, s: t.s, v: t.v })); last.current = c; onChange(c); };

    useEffect(() => {                                   // draw ring, square and markers
        const ctx = cv.current!.getContext('2d')!;
        const ring = ctx.createImageData(PW, PW), d = new Uint32Array(ring.data.buffer);
        for (let y = 0; y < PW; y++) for (let x = 0; x < PW; x++) {
            const dx = x + .5 - PC, dy = y + .5 - PC, r = Math.hypot(dx, dy);
            if (r >= RI && r <= RO) d[y * PW + x] = LUT[hsv12((Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360, 1, 1)];
        }
        ctx.putImageData(ring, 0, 0);
        const sq = ctx.createImageData(SQ, SQ), q = new Uint32Array(sq.data.buffer);
        for (let y = 0; y < SQ; y++) for (let x = 0; x < SQ; x++) q[y * SQ + x] = LUT[hsv12(hsv.h, x / (SQ - 1), 1 - y / (SQ - 1))];
        ctx.putImageData(sq, SX, SX);
        const mark = (x: number, y: number) => {
            ctx.lineWidth = 2; ctx.strokeStyle = '#000'; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.stroke();
            ctx.lineWidth = 1; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.stroke();
        };
        const a = hsv.h * Math.PI / 180, rm = (RO + RI) / 2;
        mark(PC + Math.cos(a) * rm, PC - Math.sin(a) * rm);
        mark(SX + hsv.s * (SQ - 1), SX + (1 - hsv.v) * (SQ - 1));
    }, [hsv]);

    useEffect(() => {                                   // a click outside or Esc closes it
        const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key);
        return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key); };
    }, [onClose]);

    const drag = useRef<'ring' | 'sq' | null>(null);
    const at = (e: React.PointerEvent, start: boolean) => {
        const rc = cv.current!.getBoundingClientRect(), x = (e.clientX - rc.left) * PW / rc.width, y = (e.clientY - rc.top) * PW / rc.height;
        if (start) { const r = Math.hypot(x - PC, y - PC); drag.current = r >= RI - 4 && r <= RO + 6 ? 'ring' : (x >= SX - 4 && x <= SX + SQ + 4 && y >= SX - 4 && y <= SX + SQ + 4 ? 'sq' : null); }
        if (drag.current === 'ring') setFromHsv({ ...hsv, h: (Math.atan2(PC - y, x - PC) * 180 / Math.PI + 360) % 360 });
        else if (drag.current === 'sq') setFromHsv({ ...hsv, s: Math.max(0, Math.min(1, (x - SX) / (SQ - 1))), v: Math.max(0, Math.min(1, 1 - (y - SX) / (SQ - 1))) });
    };

    const c = value, ch = [(c >> 8) & 15, (c >> 4) & 15, c & 15];
    const left = Math.max(8, Math.min(window.innerWidth - 290, anchor.right - 280));
    const top = Math.max(8, Math.min(window.innerHeight - 330, anchor.bottom + 6));
    const rgb = (i: number, v: number) => { const n = [...ch]; n[i] = v; setFromRgb(n[0] << 8 | n[1] << 4 | n[2]); };
    return (
        <div className="picker" ref={box} style={{ left, top }}>
            <div className="pk-top">
                <canvas ref={cv} width={PW} height={PW} className="pk-wheel"
                    onPointerDown={e => { at(e, true); if (drag.current) (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
                    onPointerMove={e => { if (drag.current) at(e, false); }}
                    onPointerUp={() => { drag.current = null; }} />
                <div className="pk-side">
                    <span>{title}</span>
                    <div className="pk-prev" style={{ background: css12(c) }} />
                    <span className="mono">#{hex3(c)}</span>
                    <button className="btn" onClick={onClose}>Done</button>
                </div>
            </div>
            <div className="pk-sl">
                {(['R', 'G', 'B'] as const).map((n, i) => (
                    <Row key={n} label={n} min={0} max={15} value={ch[i]} text={ch[i].toString(16).toUpperCase()} onChange={v => rgb(i, v)} />
                ))}
                <div className="gap" />
                <Row label="H" min={0} max={359} value={Math.round(hsv.h) % 360} text={String(Math.round(hsv.h) % 360)} onChange={v => setFromHsv({ ...hsv, h: v })} />
                <Row label="S" min={0} max={100} value={Math.round(hsv.s * 100)} text={String(Math.round(hsv.s * 100))} onChange={v => setFromHsv({ ...hsv, s: v / 100 })} />
                <Row label="B" min={0} max={100} value={Math.round(hsv.v * 100)} text={String(Math.round(hsv.v * 100))} onChange={v => setFromHsv({ ...hsv, v: v / 100 })} />
            </div>
        </div>
    );
}

function Row({ label, min, max, value, text, onChange }: { label: string; min: number; max: number; value: number; text: string; onChange: (v: number) => void }) {
    return <>
        <label>{label}</label>
        <input type="range" min={min} max={max} value={value} onChange={e => onChange(+e.target.value)} />
        <span className="mono">{text}</span>
    </>;
}
