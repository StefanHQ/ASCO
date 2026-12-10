import { useEffect, useRef, useSyncExternalStore } from 'react';
import * as Amigo from '../../amigo/src/amigo';
import { LEVELS, type Declaration, type Level } from '../../amigo/src/decl';
import { describe } from '../../amigo/src/layout';
import * as Eng from './engine';

declare const __BUILD_SHA__: string;
declare const __BUILD_DATE__: string;
export const TEST_NAME = '06-code-levels';

const LEVEL_NAME: Record<Level, string> = { ts: 'TS', c: 'C', asm: 'asm' };
const STATE_NAME = { empty: 'empty', ai: 'AI-made', hand: 'hand-made' } as const;
const hex4 = (v: number) => '$' + (v & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
const EASES = ['linear', 'in', 'out', 'inOut', 'hold'];

export function App() {
    useSyncExternalStore(Eng.subscribe, Eng.getVersion);
    const iframe = useRef<HTMLIFrameElement>(null);
    useEffect(() => {
        if (!iframe.current) return;
        Amigo.boot(iframe.current, 'host.adf', Eng.setStatus)
            .then(w => Eng.start(w))
            .catch((e: Error) => { Eng.setStatus('ERROR ' + e.message); console.error(e); });
    }, []);
    const d = Eng.selected();
    return (
        <div className="app">
            <header className="toolbar">
                <span className="logo">ASCO</span>
                <span className="spacer" />
                <span className="build mono">{TEST_NAME} · {__BUILD_SHA__} · {__BUILD_DATE__}</span>
            </header>
            <main className="work">
                <aside className="panel outliner">
                    <div className="ph">Functions</div>
                    <div className="list">
                        {Eng.decls.map(x => (
                            <div key={x.name} className={'row' + (x.base ? ' var' : '') + (x.name === Eng.ui.selected ? ' sel' : '')}
                                onClick={() => Eng.select(x.name)} title={x.summary}>
                                <span className="mono">{x.variant ? '· ' + x.variant : x.name}</span>
                                <span className="muted">{x.base ? accuracyText(x) : x.path + ' path'}</span>
                            </div>
                        ))}
                    </div>
                    <iframe ref={iframe} className="emu" title="vAmigaHook" />
                </aside>
                {d ? <><Function d={d} /><Compare d={d} /></> : <section className="panel fn">No declarations.</section>}
            </main>
            <footer className="statusbar">
                <span>each function with its declaration and its levels · Run compare: the same inputs through the TS twin and, on the Amiga, the asm and the C level</span>
                <span className="muted">emulator: {Eng.ui.status}</span>
            </footer>
        </div>
    );
}

function Badges({ d, level }: { d: Declaration; level: Level }) {
    const info = d.levels[level];
    const st = Eng.status(d, level);
    return <>
        {st === 'owner' && <span className="badge owner">owner</span>}
        <span className={'badge ' + info.state}>{STATE_NAME[info.state]}</span>
        {info.pinned && <span className="badge pin" title="edited by hand: no tool may overwrite it">pinned</span>}
        {st === 'stale' && <span className="badge stale" title="the owner's code changed since this level was verified">stale</span>}
        {st === 'changed' && <span className="badge stale" title="its code changed since it was verified">changed</span>}
        {st === 'unverified' && <span className="badge" title="never verified (no stamp)">unverified</span>}
        {Eng.verified(d, level) && <span className="badge ok" title="the last compare in this page passed">verified</span>}
        {Eng.breaksDecl(d, level) && <span className="badge bad">breaks declaration</span>}
    </>;
}

/** What the stamp says: when this level was verified, and against which code. */
function StampLine({ d, level }: { d: Declaration; level: Level }) {
    const st = Eng.status(d, level), stamp = d.levels[level].verified, cmd = Eng.stampCommand(d, level);
    const hash = (h: string) => <span className="mono">#{h}</span>;
    const line = st === 'owner' ? <>the owner: the other levels are verified against this code ({hash(Eng.hashOf(d, level))})</>
        : st === 'empty' ? <>empty: nothing to verify</>
        : !stamp ? <>never verified (no stamp)</>
        : st === 'changed' ? <>verified {stamp.date} as {hash(stamp.self)}, but its code is now {hash(Eng.hashOf(d, level))}: compare again</>
        : st === 'stale' ? <>verified {stamp.date} against {LEVEL_NAME[d.owner]} {hash(stamp.owner)}, but {LEVEL_NAME[d.owner]} is now {hash(Eng.hashOf(d, d.owner))}: derive it again, then compare</>
        : <>verified {stamp.date} against {LEVEL_NAME[d.owner]} {hash(stamp.owner)}: current</>;
    return <div className={'codenote stamp ' + st}>
        <span className="muted">stamp: </span>{line}
        {d.levels[level].pinned && st === 'stale' && <span className="muted"> · pinned: no tool overwrites it, you decide</span>}
        {cmd && <div className="sel-text">passed the compare: record it with <span className="mono">{cmd}</span></div>}
    </div>;
}

/** The declaration and the code of one level. */
function Function({ d }: { d: Declaration }) {
    const level = Eng.ui.level, info = d.levels[level];
    return (
        <section className="panel fn">
            <div className="head mono">{d.name}</div>
            <div className="muted">{d.summary}</div>

            <div className="ph sec">Declaration <span className="muted file mono">amigo/decl/{d.name}.json</span></div>
            <table className="decl">
                <tbody>
                    {d.inputs.map(p => (
                        <tr key={p.name}><th>in</th><td className="mono">{p.name}</td><td className="mono">{p.reg}</td><td className="mono">{p.type}</td>
                            <td>{p.layout && <>layout <span className="mono">{p.layout}</span> · </>}{p.note}</td></tr>
                    ))}
                    <tr><th>out</th><td /><td className="mono">{d.output.reg}</td><td className="mono">{d.output.type}</td><td>{d.output.note}</td></tr>
                    <tr><th>changes</th><td colSpan={4} className="mono">{d.changes.join(' ') || 'nothing'}</td></tr>
                    <tr><th>reads</th><td colSpan={4} className="mono">{d.reads.join(', ') || 'nothing'}</td></tr>
                    <tr><th>writes</th><td colSpan={4} className="mono">{d.writes.join(', ') || 'nothing'}</td></tr>
                    {Object.entries(d.layouts ?? {}).map(([n, l]) => (
                        <tr key={'l' + n}><th>layout</th><td className="mono">{n}</td><td colSpan={3}>{describe(l)}
                            <div className="muted">{[...(l.head ?? []), ...l.item].map(f => `${f.name}: ${f.note ?? f.type}`).join(' · ')}</div></td></tr>
                    ))}
                    {d.limits.map((l, i) => <tr key={i}><th>{i ? '' : 'limits'}</th><td colSpan={4}>{l}</td></tr>)}
                    {d.base && <tr><th>variant of</th><td colSpan={4} className="mono">{d.base}</td></tr>}
                    {d.accuracy && <tr><th>accuracy</th><td colSpan={4} title={d.accuracy.note}>{accuracyText(d)}</td></tr>}
                    {d.needs?.map((n, i) => (
                        <tr key={'n' + i}><th>{i ? '' : 'needs'}</th><td colSpan={4} title={n.note}>{needText(n)}</td></tr>
                    ))}
                    {d.variants && <tr><th>variants</th><td colSpan={4} className="mono">{Object.keys(d.variants).join(', ')}</td></tr>}
                    <tr><th>owner</th><td colSpan={4}>{LEVEL_NAME[d.owner]} · the other levels are derived from it</td></tr>
                    <tr><th>path</th><td colSpan={4}>{d.path === 'fast' ? 'fast: TS → asm' : 'logic: TS → C → asm (gcc)'}</td></tr>
                </tbody>
            </table>

            <div className="tabs">
                {LEVELS.map(l => (
                    <button key={l} className={'tab' + (l === level ? ' on' : '')} onClick={() => Eng.setLevel(l)}>
                        <span className="tabname">{LEVEL_NAME[l]}</span><Badges d={d} level={l} />
                    </button>
                ))}
            </div>
            <div className="codehead">
                <span className="mono">{info.file}</span>
                <span className="muted"> · {info.scope.join(', ')} · read only</span>
            </div>
            {info.binding && <div className="codenote"><span className="muted">binding: </span>{info.binding.kind}
                {info.binding.file && <span className="mono"> {info.binding.file}</span>}<span className="muted"> · {info.binding.note}</span></div>}
            <StampLine d={d} level={level} />
            {info.note && <div className="muted codenote">{info.note}</div>}
            <pre className="code mono">{Eng.code(d, level)}</pre>
        </section>
    );
}

const pct = (v: number) => v.toFixed(3) + '%';
const accuracyText = (d: Declaration) => !d.accuracy ? 'exact'
    : d.accuracy.max === 0 ? 'identical' : `±${d.accuracy.max}${d.accuracy.per ? ' per ' + d.accuracy.per : ''}`;
const needText = (n: NonNullable<Declaration['needs']>[number]) =>
    `${n.name}: ${n.bytes !== undefined ? n.bytes + ' bytes' : n.per ?? ''}${n.shared ? ' (shared)' : ''}`;

/** A variant against the exact function. */
function VsExactLine({ v }: { v: Eng.VsExact }) {
    const lim = v.limit === 0 ? 'identical' : `±${v.limit}${v.per ? ' per ' + v.per : ''}`;
    return <table className="declcheck sel-text"><tbody>
        <Check ok={v.ok} label="vs exact" text={<span title={`declared: ${lim}`}>
            {v.differ === 0 ? `identical in ${v.compared} cases` : `${v.differ} of ${v.compared} differ, by at most ${v.maxErr}${v.per ? ' per ' + v.per : ''}`}
            <span className="muted"> · limit {lim}</span></span>} />
    </tbody></table>;
}

/** The function and its variants side by side: cost, accuracy, memory. */
function Variants({ d }: { d: Declaration }) {
    const vs = Eng.variantsOf(d);
    const r = Eng.ui.results[d.name];
    if (!vs.length || !r?.levels.asm) return null;
    const cols = [d, ...vs].map(u => ({ u, r: Eng.ui.results[u.name]?.levels.asm }));
    const name = (u: Declaration) => u.variant ?? 'exact';
    return <>
        <div className="ph sec">Variants (asm)</div>
        <table className="costs variants sel-text">
            <thead><tr><th />{cols.map(c => <th key={c.u.name} title={c.u.summary}>{name(c.u)}</th>)}</tr></thead>
            <tbody>
                {r.costNames.map((n, i) => (
                    <tr key={n}><td>{n}</td>{cols.map(c => <td key={c.u.name} className="mono">{c.r ? pct(c.r.costs[i]) : '–'}</td>)}</tr>
                ))}
                <tr><td>average</td>{cols.map(c => <td key={c.u.name} className="mono">{c.r ? pct(c.r.avgPct) : '–'}</td>)}</tr>
                <tr><td>vs exact</td>{cols.map(c => {
                    const v = c.r?.vsExact;
                    return <td key={c.u.name} className={v && !v.ok ? 'bad' : ''} title={v ? `${v.differ} of ${v.compared} differ` : ''}>
                        {!c.u.base ? '' : !v ? '–' : v.maxErr === 0 ? 'identical' : `±${v.maxErr}`}</td>;
                })}</tr>
                <tr><td>skipped</td>{cols.map(c => <td key={c.u.name} className="mono" title="cases outside the variant's limits">{c.r ? c.r.skipped || '' : '–'}</td>)}</tr>
                <tr><td>needs</td>{cols.map(c => (
                    <td key={c.u.name} title={c.u.needs?.map(n => `${needText(n)} · ${n.note ?? ''}`).join('\n')}>{c.u.needs?.map(n => n.short ?? n.name).join(', ') ?? ''}</td>
                ))}</tr>
            </tbody>
        </table>
    </>;
}
const hex6 = (v: number) => '$' + v.toString(16).toUpperCase().padStart(6, '0');

function Check({ ok, label, text }: { ok: boolean; label: string; text: React.ReactNode }) {
    return <tr className={ok ? '' : 'bad'}><th>{label}</th><td className="mark">{ok ? '✓' : '✗'}</td><td>{text}</td></tr>;
}

/** One level's result: identical or not, the first differences, the declaration check. */
function LevelBlock({ level, r }: { level: Level; r: Eng.LevelResult }) {
    const name = LEVEL_NAME[level];
    return <div className="levelres" data-level={level}>
        <div className={'res sel-text ' + (r.equal === r.total ? 'ok' : 'bad')}>
            <span className="lv">{name}</span>
            {r.equal === r.total ? `identical results: ${r.equal} of ${r.total} cases` : `${r.total - r.equal} of ${r.total} cases differ`}
            {r.skipped > 0 && <span className="muted" title="outside this function's limits: not run"> · {r.skipped} skipped</span>}
        </div>
        {r.vsExact && <VsExactLine v={r.vsExact} />}
        {r.diffs.length > 0 && <>
            <div className="ph sec">First differences ({name})</div>
            <table className="diffs mono sel-text">
                <thead><tr><th>case</th><th>t</th><th>TS</th><th>{name}</th><th>keys (t, value, ease)</th></tr></thead>
                <tbody>
                    {r.diffs.map(x => (
                        <tr key={x.n}><td>{x.n}</td><td>{x.c.t}</td><td>{x.ts} {hex4(x.ts)}</td><td>{x.got} {hex4(x.got)}</td>
                            <td>{x.c.keys.map(k => `(${k.t}, ${k.v}, ${EASES[k.ease]})`).join(' ')}</td></tr>
                    ))}
                </tbody>
            </table>
        </>}
        <table className="declcheck sel-text">
            <tbody>
                <Check ok={!r.decl.undeclared.length} label="registers"
                    text={r.decl.undeclared.length
                        ? <>changes <b className="mono">{r.decl.undeclared.join(' ')}</b>: not in the declaration</>
                        : <>changes <span className="mono">{r.decl.changed.join(' ') || 'nothing'}</span>: all declared</>} />
                {r.decl.unused.length > 0 && <Check ok label=""
                    text={<span className="muted">declared but never changed: <span className="mono">{r.decl.unused.join(' ')}</span></span>} />}
                <Check ok={!r.decl.inputDiffs} label="inputs"
                    text={r.decl.inputDiffs
                        ? `${r.decl.inputDiffs} results change with the other registers: it reads a register that is not an input`
                        : 'same results with a pattern in every other register'} />
                <Check ok={!r.decl.writes.length} label="memory"
                    text={r.decl.writes.length
                        ? <>writes chip RAM it did not declare: <span className="mono">{r.decl.writes.map(w => `${hex6(w.addr)} (${w.len} byte${w.len > 1 ? 's' : ''})`).join(', ')}</span></>
                        : 'no chip RAM written besides the results'} />
            </tbody>
        </table>
    </div>;
}

/** Run compare, the results per level and the cost. */
function Compare({ d }: { d: Declaration }) {
    const r = Eng.ui.results[d.name] ?? null;
    const can = Eng.canCompare(d);
    const ran = r ? Eng.AMIGA_LEVELS.filter(l => r.levels[l]) : [];
    const asm = r?.levels.asm, c = r?.levels.c;
    const times = (i: number | 'avg') => {
        if (!asm || !c) return null;
        const a = i === 'avg' ? asm.avgPct : asm.costs[i], b = i === 'avg' ? c.avgPct : c.costs[i];
        return <td className="mono muted">× {(b / a).toFixed(2)}</td>;
    };
    return (
        <aside className="panel compare">
            <div className="ph">Compare · <span className="mono fname">{d.name}</span> · asm and C against {LEVEL_NAME[d.owner]}</div>
            <div className="prop">
                <button className="btn run" disabled={!Eng.ui.ready || Eng.ui.running || !can} onClick={() => Eng.runCompare()}>
                    {Eng.ui.running ? 'Running…' : 'Run compare'}
                </button>
                <label className="muted seed">seed <input className="field mono" type="number" min={0} value={Eng.ui.seed}
                    onChange={e => Eng.setSeed(e.target.valueAsNumber)} /></label>
            </div>
            <div className="hint">Fixed edge cases, then {Eng.RANDOM_CASES} random cases from the seed (1–8 keys, every ease, frames before, on, between and after the keys), run on the Amiga at each level that has code.</div>
            {!can && <div className="hint">No test runner for this function yet.</div>}
            {Eng.ui.error && <div className="res bad sel-text">ERROR {Eng.ui.error}</div>}
            {r && <>
                <div className="ph sec">Results and declaration check <span className="muted file">seed {r.seed}</span></div>
                {ran.map(l => <LevelBlock key={l} level={l} r={r.levels[l]!} />)}
                <div className="hint">Declaration check: every case also runs with a pattern in the other registers, and all chip RAM is compared before and after. Not seen yet: a write of the value already there, custom registers, fast RAM.</div>
                <div className="ph sec">Cost of one call</div>
                <table className="costs sel-text">
                    <thead><tr><th />{ran.map(l => <th key={l}>{LEVEL_NAME[l]}</th>)}{asm && c && <th>C / asm</th>}</tr></thead>
                    <tbody>
                        {r.costNames.map((n, i) => (
                            <tr key={n}><td>{n}</td>{ran.map(l => <td key={l} className="mono">{pct(r.levels[l]!.costs[i])}</td>)}{times(i)}</tr>
                        ))}
                        <tr><td>average of the random cases</td>{ran.map(l => <td key={l} className="mono">{pct(r.levels[l]!.avgPct)}</td>)}{times('avg')}</tr>
                    </tbody>
                </table>
                <div className="hint">% of one A500 frame, per call (call and return included; for C also the shim). Measured with all DMA off: the best case.</div>
                <Variants d={d} />
            </>}
        </aside>
    );
}
