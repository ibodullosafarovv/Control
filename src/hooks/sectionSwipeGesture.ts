import { navigation, type NavTab } from '../components/navigation';

const GAP_MS = 120;
const DISTANCE_PX = 72;
const VERTICAL_LOCK_PX = 18;
const HORIZONTAL_RATIO = 1.5;

export interface SwipeWheel {
  timeStamp: number;
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  buttons: number;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** Group a trackpad's wheel events and select at most one section per stream. */
export function createSectionSwipeGesture(select: (tab: NavTab) => void) {
  let lastEvent = -Infinity;
  let x = 0;
  let y = 0;
  let locked = false;
  let handled = false;
  let startTab: NavTab | null = null;

  function reset() {
    lastEvent = -Infinity;
    x = 0;
    y = 0;
    locked = false;
    handled = false;
    startTab = null;
  }

  return {
    reset,
    handle(event: SwipeWheel, activeTab: NavTab, enabled: boolean) {
      if (!enabled) { reset(); return; }
      if (event.timeStamp - lastEvent >= GAP_MS || event.timeStamp < lastEvent) reset();
      lastEvent = event.timeStamp;
      if (locked) return;
      if (event.buttons || event.deltaMode !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) {
        locked = true;
        return;
      }
      if (handled) return;
      if (startTab !== null && startTab !== activeTab) { reset(); lastEvent = event.timeStamp; }
      startTab = activeTab;
      x += event.deltaX;
      y += Math.abs(event.deltaY);
      const horizontal = Math.abs(x) >= y * HORIZONTAL_RATIO;
      if (!horizontal && y >= VERTICAL_LOCK_PX) locked = true;
      if (!horizontal || Math.abs(x) < DISTANCE_PX) return;
      handled = true;
      const current = navigation.findIndex(({ id }) => id === (activeTab === 'launcher' ? 'tasks' : activeTab));
      const next = current < 0 ? (activeTab === 'modes' ? 'timer' : 'tasks') : navigation[current + Math.sign(x)]?.id;
      if (next) select(next);
    },
  };
}
