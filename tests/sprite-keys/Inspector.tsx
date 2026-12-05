import * as Eng from './engine';
import { useEngine } from './App';

// Layout only in this step: the property fields come with the keys.
export function Inspector() {
    useEngine();
    const s = Eng.selectedSprite();
    return (
        <aside className="panel inspector">
            <div className="ph">Inspector</div>
            {s ? <div className="head">{s.name} <span className="muted">· sprite</span></div>
               : <div className="hint">Select a sprite.</div>}
        </aside>
    );
}
