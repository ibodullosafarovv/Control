import { useEffect, useEffectEvent, useRef } from 'react';
import { navigation, type NavTab } from '../components/navigation';
import { createSwipeSettler } from './swipeSettler';

const GESTURE_GAP_MS = 120;
const SWIPE_DISTANCE_PX = 72;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;

export function useSectionSwipe(activeTab: NavTab, onSelectTab: (tab: NavTab) => void, enabled: boolean) {
  const gesture = useRef({ lastEvent: -Infinity, x: 0, y: 0, locked: false, handled: false, tab: activeTab, next: null as NavTab | null });
  const finishSwipe = useEffectEvent(() => {
    const swipe = gesture.current;
    if (enabled && activeTab === swipe.tab && swipe.next) onSelectTab(swipe.next);
    swipe.next = null;
  });
  const settler = useRef<ReturnType<typeof createSwipeSettler> | null>(null);

  const handleWheel = useEffectEvent((event: WheelEvent) => {
    const swipe = gesture.current;
    // Chromium delivers trackpad motion and its momentum as a stream of wheel events.
    if (event.timeStamp - swipe.lastEvent >= GESTURE_GAP_MS) {
      Object.assign(swipe, { x: 0, y: 0, locked: false, handled: false, tab: activeTab, next: null });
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
      settler.current?.touch();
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
      swipe.next = activeTab === 'modes' ? 'timer' : 'tasks';
    } else {
      swipe.next = navigation[current + Math.sign(swipe.x)]?.id ?? null;
    }
    if (swipe.next) settler.current?.touch();
  });

  useEffect(() => {
    settler.current = createSwipeSettler(GESTURE_GAP_MS, () => finishSwipe());
    const onWheel = (event: WheelEvent) => handleWheel(event);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      settler.current?.cancel();
      window.removeEventListener('wheel', onWheel, true);
    };
  }, []);
}
