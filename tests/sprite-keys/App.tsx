import { useEffect, useRef, useSyncExternalStore } from 'react';
import * as Amigo from '../../amigo/src/amigo';
import * as Eng from './engine';
import { Viewport } from './Viewport';
import { Outliner } from './Outliner';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { ContextMenuHost } from './ContextMenu';

declare const __BUILD_SHA__: string;
declare const __BUILD_DATE__: string;
export const TEST_NAME = '03-sprite-keys';

/** Re-renders the component when the engine reports a change. */
export function useEngine(): number { return useSyncExternalStore(Eng.subscribe, Eng.getVersion); }
/** Re-renders the component every frame time moves (for values shown at time t). */
export function useTick(): number { return useSyncExternalStore(Eng.subscribeTick, Eng.getTick); }

export function App() {
    useEngine();
    const iframe = useRef<HTMLIFrameElement>(null);
    useEffect(() => {
        if (!iframe.current) return;
        Amigo.boot(iframe.current, 'host.adf', Eng.setStatus)
            .then((w) => { Eng.start(w); Eng.setStatus('running'); })
            .catch((e: Error) => { Eng.setStatus('ERROR ' + e.message); console.error(e); });
        // K keys the selected sprite's changes (see Eng.keySelected)
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === 'k' || e.key === 'K') Eng.keySelected();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    return (
        <div className="app">
            <header className="toolbar">
                <span className="logo">ASCO</span>
                <span className="spacer" />
                <span className="build mono">{TEST_NAME} · {__BUILD_SHA__} · {__BUILD_DATE__}</span>
            </header>
            <main className="work">
                <Outliner />
                <Viewport iframe={iframe} />
                <Inspector />
            </main>
            <Timeline />
            <footer className="statusbar">
                <span>click a sprite to select it (again: the one below), drag to move (Shift: 8 px grid), K sets a key · tracks: double-click adds a key, drag retimes, Del deletes, right-click for easing</span>
                <span className="muted">{Eng.ui.status}</span>
            </footer>
            <footer className="infobar mono"><InfoLine /></footer>
            <ContextMenuHost />
        </div>
    );
}

function InfoLine() {
    useEngine(); useTick();
    const n = Eng.scene.sprites.length;
    const m = Eng.mode;
    return <span className="muted">{n} of {Eng.MAX_SPRITES} sprites · {m.asm
        ? <>asm mode · player {m.cost.toFixed(1)}% of the frame{m.compare ? ' · this frame: ' + m.compare : ''}</>
        : 'god mode'}</span>;
}
