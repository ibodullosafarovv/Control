import { useEffect, useEffectEvent, useRef } from 'react';
import { navigation, type NavTab } from '../components/navigation';

const GESTURE_GAP_MS = 200;
const SWIPE_DISTANCE_PX = 72;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;

export function useSectionSwipe(activeTab: NavTab, onSelectTab: (tab: NavTab) => void, enabled: boolean) {
  const gesture = useRef({ lastEvent: -Infinity, x: 0, y: 0, locked: false, tab: activeTab });

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const swipe = gesture.current;
    // Chromium delivers trackpad motion and its momentum as a stream of wheel events.
    if (event.timeStamp - swipe.lastEvent >= GESTURE_GAP_MS) {
      Object.assign(swipe, { x: 0, y: 0, locked: false, tab: activeTab });
    }
    swipe.lastEvent = event.timeStamp;
    if (swipe.locked) return;

    if (!enabled || activeTab !== swipe.tab || event.buttons ||
        event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL || event.ctrlKey || event.shiftKey ||
        event.metaKey || event.altKey) {
      swipe.locked = true;
      return;
    }

    swipe.x += event.deltaX;
    swipe.y += Math.abs(event.deltaY);
    const horizontal = Math.abs(swipe.x) >= swipe.y * HORIZONTAL_RATIO;
    if (!horizontal && swipe.y >= VERTICAL_LOCK_PX) swipe.locked = true;
    if (!horizontal || Math.abs(swipe.x) < SWIPE_DISTANCE_PX) return;

    swipe.locked = true;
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
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    return () => window.removeEventListener('wheel', onWheel, true);
  }, []);
}
