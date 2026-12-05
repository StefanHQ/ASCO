/* Desktop-style context menu, ported from the v2 editor: submenus, checkmarks, keyboard.
 * Open from anywhere with openMenu(x, y, items); mount <ContextMenuHost /> once. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface MenuItem {
    label: string;
    checked?: boolean;
    disabled?: boolean;
    onSelect?: () => void;
    submenu?: MenuItem[];
    shortcut?: string;
    separator?: boolean;
}

let menu: { x: number; y: number; items: MenuItem[] } | null = null;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };
export const openMenu = (x: number, y: number, items: MenuItem[]) => { menu = { x, y, items }; emit(); };
const closeMenu = () => { if (menu) { menu = null; emit(); } };

function MenuList({ items, x, y, onClose, autoFocus, parentWidth = 0 }: { items: MenuItem[]; x: number; y: number; onClose: () => void; autoFocus?: boolean; parentWidth?: number }) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState({ x, y });
    const [sub, setSub] = useState<{ i: number; x: number; y: number; w: number } | null>(null);

    // keep the menu on screen: flip left / up when it would overflow
    useLayoutEffect(() => {
        const el = ref.current!, r = el.getBoundingClientRect();
        let nx = x, ny = y;
        if (nx + r.width > window.innerWidth - 4) nx = parentWidth ? x - parentWidth - r.width : window.innerWidth - r.width - 4;
        if (ny + r.height > window.innerHeight - 4) ny = Math.max(4, window.innerHeight - r.height - 4);
        setPos({ x: Math.max(4, nx), y: ny });
        if (autoFocus) el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }, [x, y, parentWidth, autoFocus]);

    const openSub = (i: number, target: HTMLElement) => {
        const r = target.getBoundingClientRect();
        setSub({ i, x: r.right + 2, y: r.top - 5, w: r.width + 4 });
    };
    const onKey = (e: React.KeyboardEvent, i: number, it: MenuItem) => {
        const btns = [...ref.current!.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)')];
        const k = btns.indexOf(e.currentTarget as HTMLButtonElement);
        if (e.key === 'ArrowDown') { btns[(k + 1) % btns.length]?.focus(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { btns[(k - 1 + btns.length) % btns.length]?.focus(); e.preventDefault(); }
        else if (e.key === 'ArrowRight' && it.submenu) { openSub(i, e.currentTarget as HTMLElement); e.preventDefault(); }
        else if (e.key === 'ArrowLeft' && parentWidth) { onClose(); e.preventDefault(); }
        e.stopPropagation();
    };

    return (
        <>
            <div className="ctxmenu" role="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onContextMenu={e => e.preventDefault()}>
                {items.map((it, i) => it.separator ? <div key={i} className="ctxsep" role="separator" /> : (
                    <button key={i} role={it.checked !== undefined ? 'menuitemradio' : 'menuitem'} aria-checked={it.checked}
                        aria-haspopup={it.submenu ? 'menu' : undefined} disabled={it.disabled} className={sub?.i === i ? 'open' : ''}
                        onPointerEnter={e => (it.submenu ? openSub(i, e.currentTarget) : setSub(null))}
                        onClick={e => { if (it.submenu) { openSub(i, e.currentTarget); return; } it.onSelect?.(); closeMenu(); }}
                        onKeyDown={e => onKey(e, i, it)}>
                        <span className="ck">{it.checked ? '✓' : ''}</span>
                        <span className="lb">{it.label}</span>
                        <span className="ar">{it.submenu ? '›' : it.shortcut ?? ''}</span>
                    </button>
                ))}
            </div>
            {sub && items[sub.i]?.submenu && (
                <MenuList items={items[sub.i].submenu!} x={sub.x} y={sub.y} parentWidth={sub.w} autoFocus onClose={() => setSub(null)} />
            )}
        </>
    );
}

export function ContextMenuHost() {
    const m = useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, () => menu);
    useEffect(() => {
        if (!m) return;
        const down = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.ctxmenu')) closeMenu(); };
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') closeMenu(); };
        window.addEventListener('pointerdown', down, true);
        window.addEventListener('keydown', key);
        window.addEventListener('blur', closeMenu);
        window.addEventListener('resize', closeMenu);
        return () => {
            window.removeEventListener('pointerdown', down, true);
            window.removeEventListener('keydown', key);
            window.removeEventListener('blur', closeMenu);
            window.removeEventListener('resize', closeMenu);
        };
    }, [m]);
    if (!m) return null;
    return <MenuList key={`${m.x},${m.y}`} items={m.items} x={m.x} y={m.y} autoFocus onClose={closeMenu} />;
}
