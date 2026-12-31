import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './Menu.css';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  /** A dot in this colour, for modes. */
  color?: string;
  checked?: boolean;
  danger?: boolean;
  /** The key that does the same. */
  hint?: string;
  onSelect: () => void;
}
/** Groups are separated by a thin line. A group can have a name. */
export interface MenuGroup { name?: string; items: MenuItem[] }

interface MenuProps {
  label: string;
  /** The pointer, or the corner of the button that opened it. */
  at: { x: number; y: number };
  groups: MenuGroup[];
  onClose: () => void;
}

/** A small menu at the pointer or under a button. */
export function Menu({ label, at, groups, onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...ref.current!.querySelectorAll<HTMLElement>('[role^="menuitem"]')];

  useLayoutEffect(() => {
    const menu = ref.current!;
    menu.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - menu.offsetHeight - 8))}px`;
  }, [at]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    (items().find(item => item.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus({ preventScroll: true });
    return () => { if (!document.activeElement || document.activeElement === document.body) previous?.focus({ preventScroll: true }); };
  }, []);

  const pressOutside = useEffectEvent((event: PointerEvent) => {
    if (ref.current?.contains(event.target as Node)) return;
    // The press only closes the menu. It must not start something underneath.
    event.preventDefault();
    event.stopPropagation();
    const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.addEventListener('pointerdown', () => window.removeEventListener('click', swallow, true), { capture: true, once: true });
    onClose();
  });
  const close = useEffectEvent(() => onClose());
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => pressOutside(event);
    const onBlur = () => close();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, []);

  return createPortal(
    <div ref={ref} role="menu" aria-label={label} className="control-menu" tabIndex={-1} onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        event.stopPropagation();
        const all = items();
        const index = all.indexOf(document.activeElement as HTMLElement);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 }[event.key];
        if (next !== undefined) { event.preventDefault(); all.at(next % all.length)?.focus(); }
        else if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); }
      }}>
      {groups.filter(group => group.items.length).map((group, index) => (
        <div key={index} role="group" aria-label={group.name}>
          {group.name && <p aria-hidden="true">{group.name}</p>}
          {group.items.map((item, position) => (
            <button key={position} type="button" tabIndex={-1} data-danger={item.danger || undefined}
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked} aria-keyshortcuts={item.hint}
              onPointerEnter={event => event.currentTarget.focus({ preventScroll: true })}
              onClick={() => { onClose(); item.onSelect(); }}>
              {item.color ? <i style={{ background: item.color }} aria-hidden="true" /> : item.icon}
              <span>{item.label}</span>
              {item.hint && <kbd>{item.hint}</kbd>}
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.querySelector('.control-shell') ?? document.body,
  );
}
