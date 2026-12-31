import { useEffect, useEffectEvent, useLayoutEffect, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from '../hooks/useModalFocus';
import { motionOff } from '../hooks/motionOff';
import { placeCard } from './placeCard';
import './Card.css';

export interface CardAnchor {
  /** What was clicked. Found again every frame, so the card follows it. */
  selector: string;
  /** Where it was clicked. Used when there is no room beside it. */
  x?: number;
}

interface CardProps {
  label: string;
  anchor?: CardAnchor;
  /** Pressed Escape: leave without changing anything. */
  onCancel: () => void;
  /** Clicked somewhere else. Return false to stay open. */
  onLeave: () => boolean;
  onSubmit: () => void;
  children: ReactNode;
}

const EASE = 'cubic-bezier(.16, 1, .3, 1)';

const findAnchor = (anchor?: CardAnchor) => [...(anchor ? document.querySelectorAll<HTMLElement>(anchor.selector) : [])]
  .find(element => element.getClientRects().length > 0 && !element.closest('[inert]'));

/** Something that does its own thing when clicked, unlike empty space. */
const CONTROLS = 'button, a, input, select, textarea, summary, label, [role="button"], [data-glide]';

/** A small card for one thing, next to that thing. The page behind it stays usable. */
export function Card({ label, anchor, onCancel, onLeave, onSubmit, children }: CardProps) {
  const ref = useModalFocus(true);

  useLayoutEffect(() => {
    const card = ref.current!;
    let frame = 0;
    let last = '';
    let side: ReturnType<typeof placeCard>['side'] = 'center';
    const follow = () => {
      const target = findAnchor(anchor);
      const place = placeCard(target?.getBoundingClientRect() ?? null, { width: card.offsetWidth, height: card.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight, top: 58 }, anchor?.x);
      const next = `${Math.round(place.x)}px ${Math.round(place.y)}px`;
      // Keep the last place when the thing itself is gone for a moment.
      if (next !== last && (target || !last)) { card.style.left = `${Math.round(place.x)}px`; card.style.top = `${Math.round(place.y)}px`; last = next; }
      side = place.side;
      frame = requestAnimationFrame(follow);
    };
    follow();
    card.style.transformOrigin = { right: '0 24px', left: '100% 24px', over: '0 24px', center: '50% 50%' }[side];
    if (!motionOff()) card.animate([{ opacity: 0, scale: .95 }, { opacity: 1, scale: 1 }], { duration: 190, easing: EASE });
    return () => {
      cancelAnimationFrame(frame);
      if (motionOff()) return;
      // What fades away is a picture, so the real card is gone at once.
      const copy = card.cloneNode(true) as HTMLElement;
      const [from, to] = [card, copy].map(element => element.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea'));
      from.forEach((field, index) => { to[index].value = field.value; });
      copy.inert = true;
      copy.className = 'control-card-leaving';
      copy.removeAttribute('role');
      copy.setAttribute('aria-hidden', 'true');
      (document.querySelector('.control-shell') ?? document.body).append(copy);
      const leaving = copy.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: .98 }], { duration: 120, easing: 'ease-out' });
      leaving.onfinish = leaving.oncancel = () => copy.remove();
    };
    // The card opens for one thing. Another thing is another card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pressOutside = useEffectEvent((event: PointerEvent) => {
    const target = event.target as Element;
    if (ref.current?.contains(target) || !(target instanceof Element)) return;
    const left = onLeave();
    const hit = target.closest(CONTROLS);
    if (left && hit && hit !== findAnchor(anchor)) return;
    // Clicking away only closes the card. It must not also start something new underneath.
    event.preventDefault();
    event.stopPropagation();
    const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.addEventListener('pointerdown', () => window.removeEventListener('click', swallow, true), { capture: true, once: true });
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => pressOutside(event);
    // On window, so a press is seen here before anything under it.
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  return createPortal(
    <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} className="control-card"
      onKeyDown={event => {
        // Shortcuts belong to the card while it is open.
        event.stopPropagation();
        if (event.key === 'Escape') onCancel();
      }}>
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); onSubmit(); }}>{children}</form>
    </div>,
    document.querySelector('.control-shell') ?? document.body,
  );
}

/** One line of a card: its name on the left, its control on the right. */
export function CardRow({ label, children }: { label: string; children: ReactNode }) {
  return <label className="control-card-row"><span>{label}</span>{children}</label>;
}
