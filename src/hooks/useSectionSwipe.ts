import { useEffect, useEffectEvent, useRef } from 'react';
import type { NavTab } from '../components/navigation';
import { createSectionSwipeGesture } from './sectionSwipeGesture';

export function useSectionSwipe(activeTab: NavTab, onSelectTab: (tab: NavTab) => void, enabled: boolean) {
  const select = useEffectEvent((tab: NavTab) => onSelectTab(tab));
  const gesture = useRef<ReturnType<typeof createSectionSwipeGesture> | null>(null);
  const handleWheel = useEffectEvent((event: WheelEvent) => gesture.current?.handle(event, activeTab, enabled));

  useEffect(() => {
    gesture.current = createSectionSwipeGesture((tab) => select(tab));
    const onWheel = (event: WheelEvent) => handleWheel(event);
    // Passive observation lets Chromium finish each native scroll sequence normally.
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener('wheel', onWheel, true);
      gesture.current = null;
    };
  }, []);

  useEffect(() => {
    if (!enabled) gesture.current?.reset();
  }, [enabled]);
}
