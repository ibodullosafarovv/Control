import type { PointerEvent as ReactPointerEvent } from 'react';
import { DRAG_THRESHOLD_PX } from '../../services/calendarGrid';
import { edgeScroll } from './edgeScroll';

interface CarryOptions {
  /** What is being carried. A small label with its name follows the hand. */
  label: string;
  color?: string;
  onStart: () => void;
  /** True while the pointer is over a place that draws its own preview. The label fades there. */
  onMove: (x: number, y: number) => boolean;
  /** Where it was let go, or null when cancelled, and where the label was at that moment. */
  onEnd: (point: { x: number; y: number } | null, box: DOMRect) => void;
}

/** A copy of an element, floating where the element is. */
export function floatingCopy(element: HTMLElement, box: DOMRect, className: string): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  copy.removeAttribute('data-glide');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copy.classList.add(className);
  Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, opacity: '' });
  (document.querySelector('.control-shell') ?? document.body).appendChild(copy);
  return copy;
}

/**
 * Carry a task from a list to anywhere else. Starts once the pointer really
 * moves, so clicks stay clicks. Returns a function that cancels it.
 */
export function carry(event: ReactPointerEvent, { label, color, onStart, onMove, onEnd }: CarryOptions): () => void {
  const { clientX: startX, clientY: startY, pointerId } = event;
  let tag: HTMLElement | null = null;
  let x = startX;
  let y = startY;
  let frame = 0;

  const show = () => {
    // Beside the pointer, and never past the window's edge.
    tag!.style.translate = `min(${x + 12}px, calc(100vw - 100% - 8px)) ${y - 14}px`;
    tag!.classList.toggle('is-placed', onMove(x, y));
  };
  const scroll = () => {
    if (edgeScroll(document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drag-scroll]'), x, y)) show();
    frame = requestAnimationFrame(scroll);
  };
  const finish = (point: { x: number; y: number } | null) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key, true);
    cancelAnimationFrame(frame);
    if (!tag) return;
    const box = tag.getBoundingClientRect();
    tag.remove();
    tag = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    onEnd(point, box);
  };
  const move = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    x = next.clientX;
    y = next.clientY;
    if (!tag) {
      if (Math.hypot(x - startX, y - startY) < DRAG_THRESHOLD_PX) return;
      tag = document.createElement('div');
      tag.className = 'carry-label';
      tag.appendChild(document.createElement('span')).textContent = label;
      tag.setAttribute('aria-hidden', 'true');
      if (color) tag.style.setProperty('--c', color);
      (document.querySelector('.control-shell') ?? document.body).appendChild(tag);
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';
      onStart();
      frame = requestAnimationFrame(scroll);
    }
    next.preventDefault();
    show();
  };
  const up = (next: PointerEvent) => { if (next.pointerId === pointerId) finish({ x: next.clientX, y: next.clientY }); };
  const cancel = () => finish(null);
  const key = (next: KeyboardEvent) => {
    if (next.key !== 'Escape' || !tag) return;
    next.stopPropagation();
    cancel();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key, true);
  return cancel;
}
