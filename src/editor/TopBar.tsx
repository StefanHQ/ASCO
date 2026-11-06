import { FPS } from '../project/model';
import { scene, useEditor } from './store';

const pad = (n: number, l: number) => String(n).padStart(l, '0');
const SPEEDS: [number, string][] = [[1, '1× real'], [4, '4×'], [0, 'Instant']];

export function TopBar({ onResetLayout }: { onResetLayout: () => void }) {
  const frame = useEditor((s) => s.frame);
  const playing = useEditor((s) => s.playing);
  const copSpeed = useEditor((s) => s.copSpeed);
  const length = useEditor((s) => scene(s).length);
  const { togglePlay, stepFrames, seek, setCopSpeed } = useEditor.getState();
  const s = Math.floor(frame / FPS);

  return (
    <header className="top">
      <div className="logo">ASCO <small>Amiga Creator Studio</small></div>
      <div className="group">
        <button className="btn icon" onClick={() => seek(0)} title="Go to start (Home)" aria-label="Go to start">
          <svg viewBox="0 0 16 16"><path d="M3 2h2v12H3zM14 2v12L6 8z" /></svg>
        </button>
        <button className="btn icon" onClick={() => stepFrames(-1)} title="Previous frame (←)" aria-label="Previous frame">
          <svg viewBox="0 0 16 16"><path d="M11 2v12L4 8z" /></svg>
        </button>
        <button className="btn icon" onClick={togglePlay} title="Play / pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z" /></svg> : <svg viewBox="0 0 16 16"><path d="M4 2v12l10-6z" /></svg>}
        </button>
        <button className="btn icon" onClick={() => stepFrames(1)} title="Next frame (→)" aria-label="Next frame">
          <svg viewBox="0 0 16 16"><path d="M5 2v12l7-6z" /></svg>
        </button>
        <button className="btn icon" onClick={() => seek(length - 1)} title="Go to end (End)" aria-label="Go to end">
          <svg viewBox="0 0 16 16"><path d="M11 2h2v12h-2zM2 2v12l8-6z" /></svg>
        </button>
        <div className="tc">
          {pad(Math.floor(s / 60), 2)}:{pad(s % 60, 2)}:{pad(frame % FPS, 2)}
          <span>f {pad(frame, 4)} / {pad(length, 4)}</span>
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
