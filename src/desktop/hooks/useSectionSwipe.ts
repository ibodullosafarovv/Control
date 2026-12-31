import { startTransition, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { navigation, type NavTab } from '../components/navigation';
import { motionOff } from './motionOff';
import { rubber, settle, turns } from './swipeStrip';

/** Fingers resting this long have stopped or lifted. */
const REST_MS = 90;
const GESTURE_GAP_MS = 120;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;
/** Without motion there is nothing to follow, so a set distance turns the page. */
const STILL_DISTANCE_PX = 72;

const indexOf = (tab: NavTab) => navigation.findIndex(({ id }) => id === (tab === 'launcher' ? 'tasks' : tab));

/**
 * Two fingers sideways move the pages like one long strip. The strip follows
 * the hand for the whole gesture and settles on a page once it lets go. It can
 * be caught again at any moment, also while it is still settling.
 *
 * Returns the pages lying beside the active one, which have to be on screen.
 */
export function useSectionSwipe(activeTab: NavTab, pageOf: (tab: NavTab) => string, onSelectTab: (tab: NavTab) => void, enabled: boolean): string[] {
  const [beside, setBeside] = useState<string[]>([]);
  const gesture = useRef({ last: -Infinity, x: 0, y: 0, locked: false, claimed: false, released: false, tail: Infinity, peak: 0, slower: 0, velocity: 0 });
  /** Where the strip is. Page n rests at n widths. Null while nothing moves. */
  const strip = useRef<number | null>(null);
  const goal = useRef(indexOf(activeTab));
  const frame = useRef(0);
  const rest = useRef(0);

  const root = () => document.querySelector<HTMLElement>('.control-pages');
  const width = () => root()?.clientWidth || window.innerWidth;

  const paint = useEffectEvent(() => {
    const at = strip.current;
    const pages = root();
    if (at === null || !pages) return;
    const size = pages.clientWidth;
    const end = (navigation.length - 1) * size;
    const shown = at < 0 ? rubber(at) : at > end ? end + rubber(at - end) : at;
    pages.dataset.moving = '';
    navigation.forEach(({ id }, index) => {
      const page = pages.querySelector<HTMLElement>(`:scope > [data-page="${pageOf(id)}"]`);
      if (page) page.style.translate = `${Math.round((index * size - shown) * 2) / 2}px`;
    });
  });

  /** Keep every page that shows on this part of the strip on screen. */
  const cover = useEffectEvent((direction: number) => {
    const at = strip.current! / width();
    const wanted = new Set([Math.floor(at), Math.ceil(at), Math.round(at) + direction]);
    const pages = navigation.filter((_, index) => wanted.has(index)).map(({ id }) => pageOf(id));
    if (pages.some(page => !beside.includes(page))) startTransition(() => setBeside([...new Set([...beside, ...pages])]));
  });

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    window.clearTimeout(rest.current);
    strip.current = null;
    const pages = root();
    if (pages) {
      delete pages.dataset.moving;
      pages.querySelectorAll<HTMLElement>(':scope > [data-page]').forEach(page => { page.style.translate = ''; });
    }
    setBeside(current => current.length ? [] : current);
  }, []);

  const release = useEffectEvent(() => {
    const swipe = gesture.current;
    if (strip.current === null || swipe.released) return;
    window.clearTimeout(rest.current);
    swipe.released = true;
    const size = width();
    const offset = strip.current - goal.current * size;
    const next = goal.current + (turns(offset, swipe.velocity, size) ? Math.sign(offset) : 0);
    if (navigation[next] && next !== goal.current) {
      goal.current = next;
      onSelectTab(navigation[next].id);
    }
    const target = goal.current * size;
    const path = settle(strip.current, target, swipe.velocity);
    // From the frame on screen, so letting go does not cost one.
    const started = Number(document.timeline.currentTime);
    const step = (now: number) => {
      strip.current = path(Math.max(0, now - started));
      if (strip.current === target) return stop();
      paint();
      frame.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(step);
  });

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const swipe = gesture.current;
    // Chromium delivers trackpad motion and its momentum as a stream of wheel events.
    const size = Math.abs(event.deltaX);
    const reversed = swipe.released && Math.sign(event.deltaX) === -Math.sign(swipe.x) && size >= 4;
    const renewed = swipe.released && swipe.tail <= 2 && size >= 8 && size >= swipe.tail * 3;
    const gap = event.timeStamp - swipe.last;
    if (gap >= GESTURE_GAP_MS || reversed || renewed) {
      Object.assign(swipe, { x: 0, y: 0, locked: false, claimed: false, released: false, tail: Infinity, peak: 0, slower: 0, velocity: 0 });
    }
    swipe.last = event.timeStamp;
    if (swipe.locked) return;

    // An open card holds unsaved changes, so the page stays while it is there.
    if (!enabled || event.buttons || document.querySelector('.control-card') ||
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || event.ctrlKey || event.shiftKey ||
        event.metaKey || event.altKey) {
      swipe.locked = true;
      return;
    }

    // Claim horizontal motion before Chromium can start an overscroll gesture.
    // Keep consuming its momentum after the page has been let go.
    if (event.deltaX && (swipe.claimed || size >= Math.abs(event.deltaY) * HORIZONTAL_RATIO)) event.preventDefault();
    if (swipe.released) {
      if (size) swipe.tail = Math.min(swipe.tail, size);
      return;
    }

    swipe.x += event.deltaX;
    swipe.y += Math.abs(event.deltaY);
    if (!swipe.claimed) {
      const horizontal = Math.abs(swipe.x) >= swipe.y * HORIZONTAL_RATIO;
      if (!horizontal && swipe.y >= VERTICAL_LOCK_PX) swipe.locked = true;
      if (!horizontal || Math.abs(swipe.x) < 4) return;
      swipe.claimed = true;
    }

    const index = indexOf(activeTab);
    if (index < 0 || motionOff()) {
      if (Math.abs(swipe.x) < STILL_DISTANCE_PX) return;
      swipe.released = true;
      const next = index < 0 ? (activeTab === 'modes' ? 'timer' : 'tasks') : navigation[index + Math.sign(swipe.x)]?.id;
      if (next) onSelectTab(next);
      return;
    }

    cancelAnimationFrame(frame.current);
    if (strip.current === null) {
      goal.current = index;
      strip.current = index * width();
    }
    // One gesture turns one page.
    const page = goal.current * width();
    strip.current = Math.max(page - width(), Math.min(page + width(), strip.current + event.deltaX));
    const speed = event.deltaX / Math.max(4, Math.min(gap, 32));
    swipe.velocity += (speed - swipe.velocity) * .35;
    swipe.slower = size < swipe.peak * .8 ? swipe.slower + 1 : 0;
    swipe.peak = Math.max(swipe.peak, size);
    cover(Math.sign(event.deltaX));
    frame.current = requestAnimationFrame(() => paint());

    window.clearTimeout(rest.current);
    // Steadily slowing down means the fingers have lifted. Going back is only
    // decided once everything rests, so a slow hand keeps hold of the page.
    if (swipe.slower >= 3 && turns(strip.current - page, swipe.velocity, width())) release();
    else rest.current = window.setTimeout(() => { swipe.velocity = 0; release(); }, REST_MS);
  });

  // A page that just joined goes to its place before it is first drawn.
  useLayoutEffect(() => paint(), [beside]);

  // Another way of changing the page wins over the hand.
  useLayoutEffect(() => {
    if (strip.current !== null && indexOf(activeTab) !== goal.current) stop();
  }, [activeTab, stop]);

  useEffect(() => {
    const onWheel = (event: WheelEvent) => handleWheel(event);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('resize', stop);
    return () => {
      cancelAnimationFrame(frame.current);
      window.clearTimeout(rest.current);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('resize', stop);
    };
  }, [stop]);

  return beside;
}
