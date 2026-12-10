import { useCallback, useEffect, useRef, useState } from 'react';
import * as Eng from './engine';
import { SceneSection, PicturePanel } from './ScenePanels';
import { useEngine, useTick } from './App';
import { IMG_NAMES, type ImgName } from './images';
import type { Pos, Track } from './keys';
import { Picker, css12, hex3 } from './Picker';
import { SongPanel } from './SongPanel';

/*
 * Each keyable property: a field outline (yellow = keyed, red = hot: changed but
 * not recorded) and a diamond on the right (filled = key on this frame).
 */
const stateClass = (tr: Track<unknown>): string =>
    Eng.isHot(tr) ? ' hot' : tr.keys.length ? ' keyed' : '';

function Diamond({ tr }: { tr: Track<unknown> }) {
    const here = Eng.hasKeyHere(tr) && !Eng.isHot(tr);
    return <button disabled={Eng.mode.asm} className={'diamond' + (here ? ' here' : '') + (tr.keys.length ? ' keyed' : '')}
        title={here ? 'Delete the key on this frame' : 'Set a key on this frame (K)'}
        onClick={() => Eng.toggleKey(tr)}>{here ? '◆' : '◇'}</button>;
}

/** Drag a label left / right to change a value: steps of 4, Shift 8, Alt 1. */
function ScrubLabel({ text, onStep }: { text: string; onStep: (d: number) => void }) {
    const drag = useRef<{ x: number } | null>(null);
    if (Eng.mode.asm) return <span className="lbl-ro">{text}</span>;
    return <span className="scrub-label"
        onPointerDown={e => { drag.current = { x: e.clientX }; (e.target as HTMLElement).setPointerCapture(e.pointerId); e.preventDefault(); }}
        onPointerMove={e => {
            if (!drag.current) return;
            const px = e.clientX - drag.current.x, n = Math.trunc(px / 3);           // one step per 3 screen pixels
            if (!n) return;
            drag.current.x += n * 3;
            onStep(n * (e.altKey ? 1 : e.shiftKey ? 8 : 4));
        }}
        onPointerUp={() => { drag.current = null; }}>{text}</span>;
}

/** A text field that shows the value, and commits what is typed on Enter or leaving it. */
function Field({ value, cls, width, parse, onCommit }: { value: string; cls: string; width: number; parse: (s: string) => boolean; onCommit: (s: string) => void }) {
    const [text, setText] = useState(value), [focus, setFocus] = useState(false);
    useEffect(() => { if (!focus) setText(value); }, [value, focus]);
    const commit = () => { if (parse(text)) onCommit(text); else setText(value); };
    return <input className={'field mono' + cls} style={{ width }} value={focus ? text : value} readOnly={Eng.mode.asm}
        onFocus={() => { setFocus(true); setText(value); }}
        onBlur={() => { setFocus(false); commit(); }}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />;
}

export function Inspector() {
    useEngine(); useTick();
    const s = Eng.selectedSprite();
    const [picker, setPicker] = useState<{ pair: number; k: number; anchor: DOMRect } | null>(null);
    const closePicker = useCallback(() => setPicker(null), []);
    if (Eng.ui.songSel) return <SongPanel />;
    if (Eng.ui.picSel) return <PicturePanel />;
    if (!s) return <aside className="panel inspector"><div className="ph">Inspector</div><SceneSection /></aside>;

    const pos = Eng.shown(s.pos), cols = Eng.scene.pairColours[s.pair];
    const posT = s.pos as Track<unknown>, imgT = s.img as Track<unknown>;
    const setPos = (p: Pos) => Eng.edit(s.pos, p);
    const others = (p: number) => Eng.spritesOnPair(p).filter(o => o !== s);
    const isInt = (t: string) => /^-?\d+$/.test(t.trim());
    const isHex = (t: string) => /^#?[0-9a-f]{3}$/i.test(t.trim());

    return (
        <aside className={'panel inspector' + (Eng.mode.asm ? ' ro' : '')}>
            <div className="ph">Inspector{Eng.mode.asm ? ' · asm: read only' : ''}</div>
            <div className="head">{s.name} <span className="muted">· sprite · spr{Eng.channelOf(s)}</span></div>

            <div className="sec">Pair</div>
            <div className="pairs">
                {[0, 1, 2, 3].map(p => (
                    <button key={p} className={'btn' + (p === s.pair ? ' on' : '')} disabled={Eng.mode.asm || (p !== s.pair && others(p).length >= 2)}
                        onClick={() => Eng.setPair(s, p)}>{p + 1}</button>
                ))}
            </div>
            <div className="pair-info muted">
                {others(s.pair).length ? <div>Shares pair {s.pair + 1} with {others(s.pair)[0].name}</div> : <div>Pair {s.pair + 1}: no other sprite</div>}
                {[0, 1, 2, 3].filter(p => p !== s.pair && others(p).length >= 2).map(p =>
                    <div key={p}>Pair {p + 1} full: {others(p).map(o => o.name).join(', ')}</div>)}
            </div>

            <div className="sec">Position</div>
            <div className="prop">
                <ScrubLabel text="X:" onStep={d => setPos({ x: pos.x + d, y: pos.y })} />
                <Field value={String(pos.x)} cls={stateClass(posT)} width={52} parse={isInt} onCommit={t => setPos({ x: parseInt(t), y: pos.y })} />
                <ScrubLabel text="Y:" onStep={d => setPos({ x: pos.x, y: pos.y + d })} />
                <Field value={String(pos.y)} cls={stateClass(posT)} width={52} parse={isInt} onCommit={t => setPos({ x: pos.x, y: parseInt(t) })} />
                <span className="spacer" />
                <Diamond tr={posT} />
            </div>

            <div className="sec">Colours <span className="muted">(pair {s.pair + 1})</span></div>
            {cols.map((tr, k) => {
                const c = Eng.shown(tr);
                return (
                    <div className="prop" key={k}>
                        <span className="lbl mono">Col{Eng.pairColourReg(s.pair, k)}</span>
                        <span className="hash">#</span>
                        <Field value={hex3(c)} cls={stateClass(tr as Track<unknown>)} width={46} parse={isHex}
                            onCommit={t => Eng.edit(tr, parseInt(t.trim().replace('#', ''), 16))} />
                        <button className="swatch" disabled={Eng.mode.asm} style={{ background: css12(c) }} title="Colour picker"
                            onClick={e => setPicker({ pair: s.pair, k, anchor: (e.target as HTMLElement).getBoundingClientRect() })} />
                        <span className="spacer" />
                        <Diamond tr={tr as Track<unknown>} />
                    </div>
                );
            })}

            <div className="sec">Image</div>
            <div className="prop">
                <span className="lbl">img</span>
                <select className={'field' + stateClass(imgT)} disabled={Eng.mode.asm} value={Eng.shown(s.img)} onChange={e => Eng.edit(s.img, e.target.value as ImgName)}>
                    {IMG_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <span className="spacer" />
                <Diamond tr={imgT} />
            </div>

            <div className="sec">AI <span className="muted">(all tracks above)</span></div>
            <textarea className="field ai-prompt" rows={4} readOnly={Eng.locked()} value={s.prompt}
                placeholder="Describe the motion, e.g. a slow bubbly motion with pulsating colours"
                onChange={e => Eng.setPrompt(s, e.target.value)} onKeyDown={e => e.stopPropagation()} />
            <div className="prop ai-actions">
                <button className="btn" disabled={Eng.locked() || !s.prompt.trim()} title="One shot: replaces all keys of this sprite and its pair's colours"
                    onClick={() => void Eng.aiRun(s)}>Run</button>
                <button className="btn" disabled={Eng.locked() || Eng.ai.revert?.id !== s.id} title="Put back the keys from before the last run"
                    onClick={() => Eng.aiRevert()}>Revert AI</button>
            </div>

            {picker && picker.pair === s.pair && (() => {
                const tr = Eng.scene.pairColours[picker.pair][picker.k];
                return <Picker value={Eng.shown(tr)} anchor={picker.anchor} title={'Col' + Eng.pairColourReg(picker.pair, picker.k)}
                    onChange={c => Eng.edit(tr, c)} onClose={closePicker} />;
            })()}
        </aside>
    );
}
