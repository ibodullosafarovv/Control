import { useRef, type WheelEvent } from 'react';
import { navigation, type NavTab } from '../components/navigation';

const GESTURE_GAP_MS = 200;
const SWIPE_DISTANCE_PX = 72;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;

export function useSectionSwipe(activeTab: NavTab, onSelectTab: (tab: NavTab) => void, enabled: boolean) {
  const gesture = useRef({ lastEvent: -Infinity, x: 0, y: 0, locked: false, tab: activeTab });

  return (event: WheelEvent<HTMLElement>) => {
    const swipe = gesture.current;
    // Chromium delivers trackpad motion and its momentum as a stream of wheel events.
    if (event.timeStamp - swipe.lastEvent >= GESTURE_GAP_MS) {
      Object.assign(swipe, { x: 0, y: 0, locked: false, tab: activeTab });
    }
    swipe.lastEvent = event.timeStamp;
    if (swipe.locked) return;

    if (!enabled || activeTab !== swipe.tab || event.defaultPrevented || event.buttons ||
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || event.ctrlKey || event.shiftKey ||
        event.metaKey || event.altKey || document.querySelector('[aria-modal="true"]')) {
      swipe.locked = true;
      return;
    }

    swipe.x += event.deltaX;
    swipe.y += Math.abs(event.deltaY);
    const horizontal = Math.abs(swipe.x) >= swipe.y * HORIZONTAL_RATIO;
    if (!horizontal && swipe.y >= VERTICAL_LOCK_PX) swipe.locked = true;
    if (!horizontal || Math.abs(swipe.x) < SWIPE_DISTANCE_PX) return;

    swipe.locked = true;
    for (let node: EventTarget | null = event.target; node instanceof Element && node !== event.currentTarget; node = node.parentElement) {
      if (node.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])') ||
          (node.scrollWidth > node.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(node).overflowX))) {
        return;
      }
    }

    const current = navigation.findIndex(({ id }) => id === (activeTab === 'launcher' ? 'tasks' : activeTab));
    const next = navigation[current + Math.sign(swipe.x)];
    if (current >= 0 && next) onSelectTab(next.id);
  };
}
