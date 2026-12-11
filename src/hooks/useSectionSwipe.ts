import { useEffect, useEffectEvent, useRef } from 'react';
import { navigation, type NavTab } from '../components/navigation';

const GESTURE_GAP_MS = 120;
const SWIPE_DISTANCE_PX = 72;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;

export function useSectionSwipe(activeTab: NavTab, onSelectTab: (tab: NavTab) => void, enabled: boolean) {
  const gesture = useRef({ lastEvent: -Infinity, x: 0, y: 0, locked: false, handled: false, tail: Infinity, tab: activeTab });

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

    if (!enabled || event.buttons ||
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
    if (!horizontal || Math.abs(swipe.x) < SWIPE_DISTANCE_PX) return;

    swipe.handled = true;
    const current = navigation.findIndex(({ id }) => id === (activeTab === 'launcher' ? 'tasks' : activeTab));
    if (current < 0) {
      onSelectTab(activeTab === 'modes' ? 'timer' : 'tasks');
      return;
    }
    const next = navigation[current + Math.sign(swipe.x)];
    if (next) onSelectTab(next.id);
  });

  useEffect(() => {
    const onWheel = (event: WheelEvent) => handleWheel(event);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => window.removeEventListener('wheel', onWheel, true);
  }, []);
}
