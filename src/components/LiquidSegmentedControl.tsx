import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { positionAtTabCenters, segmentBlend, segmentPosition, stepSegmentSpring, tabIndexAtX } from './liquidSegmentedMotion';
import './LiquidSegmentedControl.css';

export interface LiquidSegment<Value extends string | number> {
  readonly value: Value;
  readonly label: string;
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

function positionAtPointer(element: Element, clientX: number, count: number) {
  const { left, width } = element.getBoundingClientRect();
  if (!width) return null;
  const fraction = (clientX - left) / width;
  return segmentPosition(isRtl(element) ? 1 - fraction : fraction, count);
}

export function LiquidSegmentedControl<Value extends string | number>({
  segments,
  value,
  onChange,
  'aria-label': label,
  reducedMotion = false,
  className,
  navigation = false,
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
    time: number;
    started: boolean;
    pressedIndex: number;
  } | null>(null);
  const motion = useRef({
    position: Math.max(0, selected),
    velocity: 0,
    target: selected,
    stretch: 0,
    frame: null as number | null,
    time: 0,
  });

  const positionAtX = useCallback((clientX: number) => {
    const element = track.current;
    if (!element) return null;
    if (!navigation) return positionAtPointer(element, clientX, count);
    return positionAtTabCenters(clientX - element.getBoundingClientRect().left, tabLayout.current.centers);
  }, [count, navigation]);

  const dropIndexAtX = useCallback((clientX: number) => {
    const element = track.current;
    if (!element) return null;
    const { centers, widths } = tabLayout.current;
    return tabIndexAtX(clientX - element.getBoundingClientRect().left, centers, widths);
  }, []);

  const paint = useCallback(() => {
    const element = blob.current;
    if (!element || !count) return;
    const { position, stretch } = motion.current;
    const { left, right, mix } = segmentBlend(position, count);
    // Position and all accent treatments are painted from the same frame.
    if (navigation) {
      const { centers, widths } = tabLayout.current;
      if (centers.length !== count) return;
      const center = centers[left] + (centers[right] - centers[left]) * mix;
      const width = widths[left] + (widths[right] - widths[left]) * mix;
      element.style.setProperty('--liquid-offset', `${center - width / 2}px`);
      element.style.setProperty('--liquid-width', `${width}px`);
    } else {
      element.style.setProperty('--liquid-offset', `${position * 100}%`);
      element.style.setProperty('--liquid-stretch', String(reduceMotion ? 0 : stretch));
    }
    element.style.setProperty('--liquid-from', segments[left].color);
    element.style.setProperty('--liquid-to', segments[right].color);
    element.style.setProperty('--liquid-mix', `${mix * 100}%`);
  }, [count, navigation, reduceMotion, segments]);

  const animate = useCallback(() => {
    const state = motion.current;
    if (state.target < 0 && !drag.current?.started) {
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      state.frame = null;
      state.stretch = 0;
      return;
    }
    if (reduceMotion) {
      if (!drag.current?.started) state.position = state.target;
      state.velocity = 0;
      state.stretch = 0;
      paint();
      return;
    }
    if (state.frame !== null) return;
    if (state.velocity === 0 && state.stretch === 0 && (drag.current?.started || state.position === state.target)) return;

    function tick(time: number) {
      const seconds = Math.max(0, (time - state.time) / 1000);
      state.time = time;
      if (!drag.current?.started) {
        const next = stepSegmentSpring(state, state.target, seconds);
        state.position = next.position;
        state.velocity = next.velocity;
        if (Math.abs(state.position - state.target) < 0.001 && Math.abs(state.velocity) < 0.02) {
          state.position = state.target;
          state.velocity = 0;
        }
      }

      const stretchTarget = navigation ? 0 : Math.min(Math.abs(state.velocity) * 0.009, 0.11);
      state.stretch = stretchTarget + (state.stretch - stretchTarget) * Math.exp(-seconds * 20);
      if (drag.current?.started) state.velocity *= Math.exp(-seconds * 17);
      if (Math.abs(state.velocity) < 0.02 && state.stretch < 0.001) {
        state.velocity = 0;
        state.stretch = 0;
      }
      paint();

      const moving = state.velocity !== 0 || state.stretch !== 0
        || (!drag.current?.started && state.position !== state.target);
      state.frame = moving ? requestAnimationFrame(tick) : null;
    }

    state.time = performance.now();
    state.frame = requestAnimationFrame(tick);
  }, [navigation, paint, reduceMotion]);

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
      if (navigation) {
        const tabs = buttons.current.slice(0, count);
        tabLayout.current = {
          centers: tabs.map(button => button ? button.offsetLeft + button.offsetWidth / 2 : 0),
          widths: tabs.map(button => button?.offsetWidth ?? 0),
        };
      }
      if (drag.current?.started) {
        const position = positionAtX(drag.current.clientX);
        if (position !== null) {
          motion.current.position = reduceMotion && navigation
            ? dropIndexAtX(drag.current.clientX) ?? selected
            : position;
        }
      }
      paint();
    };
    syncLayout();
    const observer = new ResizeObserver(syncLayout);
    observer.observe(element);
    if (navigation) {
      buttons.current.slice(0, count).forEach(button => { if (button) observer.observe(button); });
    }
    window.addEventListener('resize', syncLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncLayout);
    };
  }, [count, dropIndexAtX, navigation, paint, positionAtX, reduceMotion, selected]);

  useLayoutEffect(() => {
    if (reduceMotion) releaseHop.current?.cancel();
    return () => releaseHop.current?.cancel();
  }, [reduceMotion]);

  function commit(index: number) {
    buttons.current[index]?.focus({ preventScroll: true });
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
    const position = positionAtX(event.clientX);
    if (position === null) return;
    const option = (event.target as Element).closest('button');
    const pressedIndex = option ? buttons.current.indexOf(option) : -1;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      time: event.timeStamp,
      started: !navigation,
      pressedIndex,
    };
    if (navigation) {
      releaseHop.current?.cancel();
      if (pressedIndex >= 0) buttons.current[pressedIndex]?.focus({ preventScroll: true });
      return;
    }
    event.currentTarget.dataset.dragging = 'true';
    motion.current.position = position;
    motion.current.velocity = 0;
    buttons.current[selected < 0 ? Math.round(position) : selected]?.focus({ preventScroll: true });
    paint();
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const position = positionAtX(event.clientX);
    if (position === null) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    if (!active.started) {
      if (Math.hypot(dx, dy) < 5) return;
      active.started = true;
      event.currentTarget.dataset.dragging = 'true';
    }

    const state = motion.current;
    if (navigation) {
      const lift = reduceMotion ? 0 : 12 * dy / (24 + Math.abs(dy));
      event.currentTarget.style.setProperty('--liquid-lift', `${lift}px`);
      event.currentTarget.style.setProperty('--liquid-travel', String(Math.abs(lift) / 12));
      state.position = reduceMotion ? dropIndexAtX(event.clientX) ?? selected : position;
      state.velocity = 0;
      paint();
    } else if (position !== state.position) {
      const seconds = Math.max(0.008, (event.timeStamp - active.time) / 1000);
      const speed = Math.min(Math.abs(position - state.position) / seconds, 18);
      state.velocity = state.velocity * 0.3 + speed * 0.7;
      state.position = position;
    }
    active.clientX = event.clientX;
    active.time = event.timeStamp;
    animate();
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    const moved = active.started || Math.hypot(dx, dy) >= 5;
    const position = positionAtX(event.clientX);
    const dropIndex = navigation
      ? dropIndexAtX(event.clientX)
      : position === null ? null : Math.round(position);
    if (moved && position !== null && !reduceMotion) {
      motion.current.position = position;
      paint();
    }
    finishDrag(event.currentTarget, event.pointerId);

    if (!moved) {
      if (active.pressedIndex >= 0 && active.pressedIndex === dropIndex) commit(active.pressedIndex);
      return;
    }
    if (dropIndex === null) return;
    commit(dropIndex);
    if (navigation && !reduceMotion) {
      const vertical = Math.abs(dy) > Math.abs(dx);
      const element = vertical ? surface.current : blob.current;
      releaseHop.current = element?.animate([
        { translate: '0 0', offset: 0 },
        { translate: '0 -9px', offset: 0.32 },
        { translate: '0 2px', offset: 0.71 },
        { translate: '0 0', offset: 1 },
      ], { duration: 370, easing: 'ease-in-out' }) ?? null;
    }
  }

  function handlePointerCancel(event: PointerEvent<HTMLElement>) {
    if (drag.current?.id === event.pointerId) finishDrag(event.currentTarget, event.pointerId);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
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
          {!navigation && <div className="liquid-segmented__tints" aria-hidden="true">
            {segments.map(segment => (
              <span key={segment.value} style={{ '--liquid-tint': segment.color } as CSSProperties} />
            ))}
          </div>}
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
              title={navigation ? segment.label : undefined}
              aria-description={segment.description}
              tabIndex={navigation || index === Math.max(0, selected) ? 0 : -1}
              style={{ '--liquid-tint': segment.color } as CSSProperties}
              onKeyDown={event => handleKeyDown(event, index)}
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
