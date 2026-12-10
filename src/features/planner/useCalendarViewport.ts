import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GRID_PX_PER_HOUR } from '../../services/calendarGrid';

const MIN_HOUR_HEIGHT = 36;
const MAX_HOUR_HEIGHT = 220;

export function useCalendarViewport(view: 'day' | 'week') {
  const [hourHeight, setHourHeight] = useState<number>(GRID_PX_PER_HOUR);
  const hourHeightRef = useRef<number>(GRID_PX_PER_HOUR);
  const pendingScrollTopRef = useRef<number | null>(null);
  const [isZooming, setIsZooming] = useState(false);
  // Open near the current hour while keeping the full day scrollable.
  const gridScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (gridScrollRef.current) {
      const currentH = new Date().getHours();
      const targetH = Math.max(0, Math.min(20, currentH - 1));
      const scrollPos = targetH * hourHeightRef.current;
      gridScrollRef.current.scrollTop = scrollPos;
    }
  }, [view]);

  // Zoom the time grid with Cmd/Ctrl + scroll (macOS trackpad pinch also
  // arrives as wheel + ctrlKey). The time under the pointer stays anchored.
  useEffect(() => {
    const el = gridScrollRef.current;
    if (!el) return;

    let restoreTimer: number | undefined;
    const handleZoomWheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      e.preventDefault();

      const oldHeight = hourHeightRef.current;
      const pointerY = e.clientY - el.getBoundingClientRect().top;
      const factor = Math.exp(-e.deltaY * 0.0015);
      const nextHeight = Math.max(
        MIN_HOUR_HEIGHT,
        Math.min(MAX_HOUR_HEIGHT, Math.round(oldHeight * factor)),
      );
      if (nextHeight === oldHeight) return;

      // Disable smooth scrolling while zooming so the anchor stays exact, and
      // silence geometry transitions so nothing eases behind the cursor. Both
      // are restored shortly after the gesture stops.
      setIsZooming(true);
      el.style.scrollBehavior = 'auto';
      window.clearTimeout(restoreTimer);
      restoreTimer = window.setTimeout(() => {
        el.style.scrollBehavior = '';
        setIsZooming(false);
      }, 200);
      // Keep the same time under the pointer as the ruler scales.
      pendingScrollTopRef.current = (el.scrollTop + pointerY) * nextHeight / oldHeight - pointerY;

      hourHeightRef.current = nextHeight;
      setHourHeight(nextHeight);
    };

    el.addEventListener('wheel', handleZoomWheel, { passive: false });
    return () => {
      window.clearTimeout(restoreTimer);
      el.style.scrollBehavior = '';
      el.removeEventListener('wheel', handleZoomWheel);
    };
  }, []);

  // Apply the anchored scroll position in the same frame the zoomed layout is
  // committed (before paint) so there is no one-frame jump.
  useLayoutEffect(() => {
    if (pendingScrollTopRef.current !== null && gridScrollRef.current) {
      gridScrollRef.current.scrollTop = pendingScrollTopRef.current;
      pendingScrollTopRef.current = null;
    }
  }, [hourHeight]);

  return { gridScrollRef, hourHeight, hourHeightRef, isZooming };
}
