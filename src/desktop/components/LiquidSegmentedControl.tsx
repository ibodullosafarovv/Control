import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { positionAtTabCenters, segmentBlend, stepSegmentSpring, tabIndexAtX } from './liquidSegmentedMotion';
import './LiquidSegmentedControl.css';

export interface LiquidSegment<Value extends string | number> {
  readonly value: Value;
  readonly label: string;
  readonly title?: string;
  /** A CSS color, including custom properties. */
  readonly color: string;
  readonly icon?: ReactNode;
  readonly description?: string;
}

interface LiquidSegmentedControlProps<Value extends string | number> {
  segments: readonly LiquidSegment<Value>[];
  value: Value | null;
  onChange: (value: Value) => void;
  'aria-label': string;
  reducedMotion?: boolean;
  className?: string;
  navigation?: boolean;
  onPlacementDrag?: (value: Value, phase: 'move' | 'end' | 'cancel', x: number, y: number) => void;
}

const motionQuery = '(prefers-reduced-motion: reduce)';

function subscribeToMotion(listener: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

function prefersReducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

function isRtl(element: Element) {
  return getComputedStyle(element).direction === 'rtl';
}

export function LiquidSegmentedControl<Value extends string | number>({
  segments,
  value,
  onChange,
  'aria-label': label,
  reducedMotion = false,
  className,
  navigation = false,
  onPlacementDrag,
}: LiquidSegmentedControlProps<Value>) {
  const systemReducedMotion = useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false);
  const reduceMotion = reducedMotion || systemReducedMotion;
  const count = segments.length;
  const selected = value === null ? -1 : Math.max(0, segments.findIndex(segment => segment.value === value));
  const Container = navigation ? 'nav' : 'div';
  const group = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const blob = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const tabLayout = useRef<{ centers: number[]; widths: number[] }>({ centers: [], widths: [] });
  const releaseHop = useRef<Animation | null>(null);
  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    clientX: number;
    started: boolean;
    pressedIndex: number;
    placement: boolean;
  } | null>(null);
  const motion = useRef({
    position: Math.max(0, selected),
    velocity: 0,
    target: selected,
    frame: null as number | null,
    time: 0,
  });

  const positionAtX = useCallback((clientX: number) => {
    const element = track.current;
    if (!element) return null;
    return positionAtTabCenters(clientX - element.getBoundingClientRect().left, tabLayout.current.centers);
  }, []);

  const dropIndexAtX = useCallback((clientX: number) => {
    const element = track.current;
    if (!element) return null;
    const { centers, widths } = tabLayout.current;
    return tabIndexAtX(clientX - element.getBoundingClientRect().left, centers, widths);
  }, []);

  const paint = useCallback(() => {
    const element = blob.current;
    if (!element || !count) return;
    const { centers, widths } = tabLayout.current;
    if (centers.length !== count) return;
    const { left, right, mix } = segmentBlend(motion.current.position, count);
    const center = centers[left] + (centers[right] - centers[left]) * mix;
    const width = widths[left] + (widths[right] - widths[left]) * mix;
    // Position, width, and tint are painted from the same frame.
    element.style.setProperty('--liquid-offset', `${center - width / 2}px`);
    element.style.setProperty('--liquid-width', `${width}px`);
    element.style.setProperty('--liquid-from', segments[left].color);
    element.style.setProperty('--liquid-to', segments[right].color);
    element.style.setProperty('--liquid-mix', `${mix * 100}%`);
  }, [count, segments]);

  const animate = useCallback(() => {
    const state = motion.current;
    if (drag.current?.started || state.target < 0) return;
    if (reduceMotion) {
      state.position = state.target;
      state.velocity = 0;
      paint();
      return;
    }
    if (state.frame !== null || (state.velocity === 0 && state.position === state.target)) return;

    function tick(time: number) {
      if (drag.current?.started) {
        state.frame = null;
        return;
      }

      const next = stepSegmentSpring(state, state.target, Math.max(0, (time - state.time) / 1000));
      state.time = time;
      const settled = Math.abs(next.position - state.target) < 0.001 && Math.abs(next.velocity) < 0.02;
      state.position = settled ? state.target : next.position;
      state.velocity = settled ? 0 : next.velocity;
      paint();
      state.frame = settled ? null : requestAnimationFrame(tick);
    }

    state.time = performance.now();
    state.frame = requestAnimationFrame(tick);
  }, [paint, reduceMotion]);

  useLayoutEffect(() => {
    const state = motion.current;
    state.target = selected;
    // A new set of options can leave the previous position outside the track.
    state.position = Math.max(0, Math.min(count - 1, state.position));
    paint();
    animate();
    return () => {
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      state.frame = null;
    };
  }, [animate, count, paint, selected]);

  useLayoutEffect(() => {
    const element = track.current;
    if (!element) return;
    const syncLayout = () => {
      const tabs = buttons.current.slice(0, count);
      tabLayout.current = {
        centers: tabs.map(button => button ? button.offsetLeft + button.offsetWidth / 2 : 0),
        widths: tabs.map(button => button?.offsetWidth ?? 0),
      };
      if (drag.current?.started) {
        const { clientX } = drag.current;
        const position = positionAtX(clientX);
        if (position !== null) motion.current.position = reduceMotion ? dropIndexAtX(clientX) ?? selected : position;
      }
      paint();
    };
    syncLayout();
    const observer = new ResizeObserver(syncLayout);
    observer.observe(element);
    buttons.current.slice(0, count).forEach(button => { if (button) observer.observe(button); });
    window.addEventListener('resize', syncLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncLayout);
    };
  }, [count, dropIndexAtX, paint, positionAtX, reduceMotion, selected]);

  useLayoutEffect(() => {
    if (reduceMotion) releaseHop.current?.cancel();
    return () => releaseHop.current?.cancel();
  }, [reduceMotion]);

  function commit(index: number, fromPointer = false) {
    const button = buttons.current[index];
    if (button) {
      button.toggleAttribute('data-pointer-focus', fromPointer);
      button.focus({ preventScroll: true });
    }
    const next = segments[index].value;
    if (next !== value) onChange(next);
  }

  function finishDrag(element: HTMLElement, pointerId: number) {
    drag.current = null;
    delete element.dataset.dragging;
    element.style.removeProperty('--liquid-travel');
    element.style.removeProperty('--liquid-lift');
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    motion.current.velocity = 0;
    animate();
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current || !track.current) return;
    if (positionAtX(event.clientX) === null) return;
    const option = (event.target as Element).closest('button');
    const pressedIndex = option ? buttons.current.indexOf(option) : -1;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      started: false,
      pressedIndex,
      placement: !!onPlacementDrag && (event.metaKey || event.ctrlKey) && pressedIndex >= 0,
    };
    releaseHop.current?.cancel();
    delete event.currentTarget.dataset.settling;
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    if (active.placement) {
      if (Math.hypot(event.clientX - active.startX, event.clientY - active.startY) >= 5) active.started = true;
      if (active.started) onPlacementDrag?.(segments[active.pressedIndex].value, 'move', event.clientX, event.clientY);
      return;
    }
    const position = positionAtX(event.clientX);
    if (position === null) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    if (!active.started) {
      if (Math.hypot(dx, dy) < 5) return;
      active.started = true;
      event.currentTarget.dataset.dragging = 'true';
    }

    const lift = reduceMotion ? 0 : 12 * dy / (24 + Math.abs(dy));
    event.currentTarget.style.setProperty('--liquid-lift', `${lift}px`);
    event.currentTarget.style.setProperty('--liquid-travel', String(Math.abs(lift) / 12));
    motion.current.position = reduceMotion ? dropIndexAtX(event.clientX) ?? selected : position;
    motion.current.velocity = 0;
    active.clientX = event.clientX;
    paint();
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    if (active.placement) {
      onPlacementDrag?.(segments[active.pressedIndex].value, active.started ? 'end' : 'cancel', event.clientX, event.clientY);
      finishDrag(event.currentTarget, event.pointerId);
      return;
    }
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    const moved = active.started || Math.hypot(dx, dy) >= 5;
    const position = positionAtX(event.clientX);
    const dropIndex = dropIndexAtX(event.clientX);
    if (moved && position !== null && !reduceMotion) {
      motion.current.position = position;
      paint();
    }
    finishDrag(event.currentTarget, event.pointerId);

    if (!moved) {
      if (active.pressedIndex >= 0 && active.pressedIndex === dropIndex) commit(active.pressedIndex, true);
      return;
    }
    if (dropIndex === null) return;
    commit(dropIndex, true);
    if (!reduceMotion) {
      const vertical = Math.abs(dy) > Math.abs(dx);
      const element = vertical ? surface.current : blob.current;
      if (value === null) event.currentTarget.dataset.settling = 'true';
      releaseHop.current = element?.animate([
        { translate: '0 0', offset: 0 },
        { translate: '0 -9px', offset: 0.32 },
        { translate: '0 2px', offset: 0.71 },
        { translate: '0 0', offset: 1 },
      ], { duration: 370, easing: 'ease-in-out' }) ?? null;
      if (value === null && releaseHop.current) {
        const container = event.currentTarget;
        releaseHop.current.onfinish = () => { delete container.dataset.settling; };
      }
    }
  }

  function handlePointerCancel(event: PointerEvent<HTMLElement>) {
    if (drag.current?.id === event.pointerId) {
      if (drag.current.placement) onPlacementDrag?.(segments[drag.current.pressedIndex].value, 'cancel', event.clientX, event.clientY);
      finishDrag(event.currentTarget, event.pointerId);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    event.currentTarget.removeAttribute('data-pointer-focus');
    const direction = isRtl(event.currentTarget) ? -1 : 1;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = index + direction; break;
      case 'ArrowLeft': next = index - direction; break;
      case 'ArrowDown': next = index + 1; break;
      case 'ArrowUp': next = index - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      case 'Escape':
        if (drag.current && group.current) {
          event.preventDefault();
            if (drag.current.placement) onPlacementDrag?.(segments[drag.current.pressedIndex].value, 'cancel', 0, 0);
          finishDrag(group.current, drag.current.id);
        }
        return;
      default: return;
    }
    event.preventDefault();
    if (drag.current && group.current) finishDrag(group.current, drag.current.id);
    commit((next + count) % count);
  }

  if (!count) return null;

  return (
    <Container
      ref={element => { group.current = element; }}
      className={['liquid-segmented', className].filter(Boolean).join(' ')}
      role={navigation ? undefined : 'radiogroup'}
      aria-label={label}
      data-selected={selected >= 0 || undefined}
      data-navigation={navigation || undefined}
      data-motion-reduced={reduceMotion || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
    >
      <div ref={surface} className="liquid-segmented__surface">
        <div ref={track} className="liquid-segmented__track" style={{ '--liquid-count': count } as CSSProperties}>
          <div ref={blob} className="liquid-segmented__blob" aria-hidden="true" />
          {segments.map((segment, index) => (
            <button
              key={segment.value}
              ref={element => { buttons.current[index] = element; }}
              className="liquid-segmented__option"
              type="button"
              role={navigation ? undefined : 'radio'}
              aria-checked={navigation ? undefined : index === selected}
              aria-current={navigation && index === selected ? 'page' : undefined}
              aria-label={segment.label}
              title={navigation ? segment.title ?? segment.label : undefined}
              aria-description={segment.description}
              tabIndex={navigation || index === Math.max(0, selected) ? 0 : -1}
              style={{ '--liquid-tint': segment.color } as CSSProperties}
              onKeyDown={event => handleKeyDown(event, index)}
              onBlur={event => event.currentTarget.removeAttribute('data-pointer-focus')}
              onClick={event => {
                // Pointer selection is handled once, at the end of capture.
                if (event.detail === 0) commit(index);
              }}
            >
              {segment.icon && <span className="liquid-segmented__icon" aria-hidden="true">{segment.icon}</span>}
              <span className="liquid-segmented__label">{segment.label}</span>
            </button>
          ))}
        </div>
      </div>
    </Container>
  );
}
