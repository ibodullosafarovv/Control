import { useEffect, useEffectEvent, useRef } from 'react';
import { navigation, type NavTab } from '../components/navigation';
import { motionOff } from './motionOff';

const GESTURE_GAP_MS = 120;
const SWIPE_DISTANCE_PX = 72;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;

/** The page a swipe leads to, or undefined at either end. */
function neighbour(tab: NavTab, direction: number): NavTab | undefined {
  const current = navigation.findIndex(({ id }) => id === (tab === 'launcher' ? 'tasks' : tab));
  if (current < 0) return tab === 'modes' ? 'timer' : 'tasks';
  return navigation[current + direction]?.id;
}

/** Moves the page with the fingers. Where there is nowhere to go it pulls back like rubber. */
function lean(x: number, free: boolean) {
  const page = document.querySelector<HTMLElement>('[data-page-active]');
  if (!page || motionOff()) return;
  page.getAnimations().filter(animation => animation.id === 'lean').forEach(animation => animation.cancel());
  const distance = Math.abs(x);
  page.style.translate = `${-Math.sign(x) * (free ? distance * .9 : 48 * distance / (distance + 96))}px`;
}

function letGo() {
  const page = document.querySelector<HTMLElement>('[data-page-active]');
  const from = page?.style.translate;
  if (!page || !from) return;
  page.style.translate = '';
  page.animate([{ translate: from }, { translate: '0px' }], { id: 'lean', duration: 380, easing: 'cubic-bezier(.16, 1, .3, 1)' });
}

/** Two fingers sideways turn the page. It follows them, and springs back when they stop short. */
export function useSectionSwipe(activeTab: NavTab, onSelectTab: (tab: NavTab, direction: 1 | -1) => void, enabled: boolean) {
  const gesture = useRef({ lastEvent: -Infinity, x: 0, y: 0, locked: false, handled: false, tail: Infinity, tab: activeTab });
  const rest = useRef(0);

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const swipe = gesture.current;
    // Chromium delivers trackpad motion and its momentum as a stream of wheel events.
    const magnitude = Math.abs(event.deltaX);
    const reversed = swipe.handled && Math.sign(event.deltaX) === -Math.sign(swipe.x) && magnitude >= 4;
    const renewed = swipe.handled && swipe.tail <= 2 && magnitude >= 8 && magnitude >= swipe.tail * 3;
    if (event.timeStamp - swipe.lastEvent >= GESTURE_GAP_MS || reversed || renewed) {
      Object.assign(swipe, { x: 0, y: 0, locked: false, handled: false, tail: Infinity, tab: activeTab });
    }
    swipe.lastEvent = event.timeStamp;
    if (swipe.locked) return;

    // An open card holds unsaved changes, so the page stays while it is there.
    if (!enabled || event.buttons || document.querySelector('.control-card') ||
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || event.ctrlKey || event.shiftKey ||
        event.metaKey || event.altKey) {
      swipe.locked = true;
      return;
    }

    // Claim horizontal motion before Chromium can start an overscroll gesture.
    // Keep consuming its momentum after the old section has been replaced.
    if (event.deltaX && Math.abs(event.deltaX) >= Math.abs(event.deltaY) * HORIZONTAL_RATIO) {
      event.preventDefault();
    }
    if (swipe.handled) {
      if (magnitude) swipe.tail = Math.min(swipe.tail, magnitude);
      return;
    }
    if (activeTab !== swipe.tab) return;

    swipe.x += event.deltaX;
    swipe.y += Math.abs(event.deltaY);
    const horizontal = Math.abs(swipe.x) >= swipe.y * HORIZONTAL_RATIO;
    if (!horizontal && swipe.y >= VERTICAL_LOCK_PX) swipe.locked = true;
    const direction = swipe.x < 0 ? -1 : 1;
    const next = neighbour(activeTab, direction);
    window.clearTimeout(rest.current);
    if (!horizontal) { letGo(); return; }
    lean(swipe.x, !!next);
    if (Math.abs(swipe.x) < SWIPE_DISTANCE_PX) {
      rest.current = window.setTimeout(letGo, GESTURE_GAP_MS);
      return;
    }
    swipe.handled = true;
    // The new page takes over from wherever the fingers left this one.
    if (next) onSelectTab(next, direction); else letGo();
  });

  useEffect(() => {
    const onWheel = (event: WheelEvent) => handleWheel(event);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.clearTimeout(rest.current);
      window.removeEventListener('wheel', onWheel, true);
    };
  }, []);
}
