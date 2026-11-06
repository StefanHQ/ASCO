/* Desktop-style context menu: replaces the browser's right-click menu.
 * Open from anywhere with openMenu(x, y, items). Supports submenus, checkmarks, keyboard. */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';

export interface MenuItem {
  label: string;
  checked?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  submenu?: MenuItem[];
  /** Keyboard shortcut shown on the right, e.g. "⌘C". */
  shortcut?: string;
  separator?: boolean;
}

interface MenuState {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  open(x: number, y: number, items: MenuItem[]): void;
  close(): void;
}

export const useMenu = create<MenuState>((set) => ({
  menu: null,
  open: (x, y, items) => set({ menu: { x, y, items } }),
  close: () => set({ menu: null }),
}));

export const openMenu = (x: number, y: number, items: MenuItem[]) => useMenu.getState().open(x, y, items);

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** Shortcut label in the OS style: shortcut('C') → "⌘C" on Mac, "Ctrl+C" elsewhere. */
export const shortcut = (key: string) => (IS_MAC ? `⌘${key}` : `Ctrl+${key}`);

function MenuList({ items, x, y, onClose, autoFocus, parentWidth = 0 }: { items: MenuItem[]; x: number; y: number; onClose: () => void; autoFocus?: boolean; parentWidth?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sub, setSub] = useState<{ i: number; x: number; y: number; w: number } | null>(null);

  // Keep the menu on screen: flip left/up when it would overflow.
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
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
  };

  return (
    <>
      <div className="ctxmenu" role="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
        {items.map((it, i) =>
          it.separator ? (
            <div key={i} className="ctxsep" role="separator" />
          ) : (
            <button
              key={i}
              role={it.checked !== undefined ? 'menuitemradio' : 'menuitem'}
              aria-checked={it.checked}
              aria-haspopup={it.submenu ? 'menu' : undefined}
              aria-expanded={it.submenu ? sub?.i === i : undefined}
              disabled={it.disabled}
              className={sub?.i === i ? 'open' : ''}
              onPointerEnter={(e) => (it.submenu ? openSub(i, e.currentTarget) : setSub(null))}
              onClick={(e) => {
                if (it.submenu) { openSub(i, e.currentTarget); return; }
                it.onSelect?.();
                useMenu.getState().close();
              }}
              onKeyDown={(e) => onKey(e, i, it)}
            >
              <span className="ck">{it.checked ? '✓' : ''}</span>
              <span className="lb">{it.label}</span>
              <span className="ar">{it.submenu ? '›' : it.shortcut ?? ''}</span>
            </button>
          ),
        )}
      </div>
      {sub && items[sub.i]?.submenu && (
        <MenuList items={items[sub.i].submenu!} x={sub.x} y={sub.y} parentWidth={sub.w} autoFocus onClose={() => setSub(null)} />
      )}
    </>
  );
}

/** Mount once at the app root. */
export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);
  const close = useMenu((s) => s.close);

  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.ctxmenu')) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu, close]);

  if (!menu) return null;
  return <MenuList key={`${menu.x},${menu.y}`} items={menu.items} x={menu.x} y={menu.y} autoFocus onClose={close} />;
}

/** Block the browser's own right-click menu everywhere except in text fields (they keep cut / copy / paste). */
export function blockNativeContextMenu() {
  document.addEventListener('contextmenu', (e) => {
    if (!(e.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) e.preventDefault();
  });
}
