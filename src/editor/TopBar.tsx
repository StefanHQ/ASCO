import { useEditor, useFrame } from './store';

const pad = (n: number, l: number) => String(n).padStart(l, '0');
const SPEEDS: [number, string][] = [[1, '1× real'], [4, '4×'], [0, 'Instant']];

export function TopBar({ onResetLayout }: { onResetLayout: () => void }) {
  const r = useFrame();
  const { playing, togglePlay, stepFrame, copSpeed, setCopSpeed } = useEditor();
  const f = Math.max(0, r.m.frame - 1), s = Math.floor(f / 50);

  return (
    <header className="top">
      <div className="logo">ASCO <small>Amiga Creator Studio · V1 simulator</small></div>
      <div className="group">
        <button className="btn icon" onClick={togglePlay} title="Play / pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? (
            <svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z" /></svg>
          ) : (
            <svg viewBox="0 0 16 16"><path d="M4 2v12l10-6z" /></svg>
          )}
        </button>
        <button className="btn icon" onClick={stepFrame} title="Next frame (→)" aria-label="Next frame">
          <svg viewBox="0 0 16 16"><path d="M3 2v12l7-6zM11 2h2v12h-2z" /></svg>
        </button>
        <div className="tc">
          {pad(Math.floor(s / 60), 2)}:{pad(s % 60, 2)}:{pad(f % 50, 2)}
          <span>f {pad(f, 5)}</span>
        </div>
      </div>
      <div className="group">
        <span className="lbl">Copper</span>
        <div className="seg" role="group" aria-label="Copper speed">
          {SPEEDS.map(([v, l]) => (
            <button key={v} aria-pressed={copSpeed === v} onClick={() => setCopSpeed(v)}>{l}</button>
          ))}
        </div>
      </div>
      <div className="spacer" />
      <span className="lbl">PAL · 50 Hz · OCS</span>
      <button className="btn" onClick={onResetLayout}>Reset layout</button>
    </header>
  );
}
