import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { segmentBlend, segmentPosition, stepSegmentSpring } from './liquidSegmentedMotion';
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
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const drag = useRef<{ id: number; clientX: number; time: number } | null>(null);
  const motion = useRef({
    position: Math.max(0, selected),
    velocity: 0,
    target: selected,
    stretch: 0,
    frame: null as number | null,
    time: 0,
  });

  const paint = useCallback(() => {
    const element = blob.current;
    if (!element || !count) return;
    const { position, stretch } = motion.current;
    const { left, right, mix } = segmentBlend(position, count);
    // Position and all accent treatments are painted from the same frame.
    element.style.setProperty('--liquid-offset', `${position * 100}%`);
    element.style.setProperty('--liquid-stretch', String(reduceMotion ? 0 : stretch));
    element.style.setProperty('--liquid-from', segments[left].color);
    element.style.setProperty('--liquid-to', segments[right].color);
    element.style.setProperty('--liquid-mix', `${mix * 100}%`);
  }, [count, reduceMotion, segments]);

  const animate = useCallback(() => {
    const state = motion.current;
    if (state.target < 0 && !drag.current) {
      if (state.frame !== null) cancelAnimationFrame(state.frame);
      state.frame = null;
      state.stretch = 0;
      return;
    }
    if (reduceMotion) {
      if (!drag.current) state.position = state.target;
      state.velocity = 0;
      state.stretch = 0;
      paint();
      return;
    }
    if (state.frame !== null) return;
    if (state.velocity === 0 && state.stretch === 0 && (drag.current || state.position === state.target)) return;

    function tick(time: number) {
      const seconds = Math.max(0, (time - state.time) / 1000);
      state.time = time;
      if (!drag.current) {
        const next = stepSegmentSpring(state, state.target, seconds);
        state.position = next.position;
        state.velocity = next.velocity;
        if (Math.abs(state.position - state.target) < 0.001 && Math.abs(state.velocity) < 0.02) {
          state.position = state.target;
          state.velocity = 0;
        }
      }

      const stretchTarget = Math.min(Math.abs(state.velocity) * 0.009, 0.11);
      state.stretch = stretchTarget + (state.stretch - stretchTarget) * Math.exp(-seconds * 20);
      if (drag.current) state.velocity *= Math.exp(-seconds * 17);
      if (Math.abs(state.velocity) < 0.02 && state.stretch < 0.001) {
        state.velocity = 0;
        state.stretch = 0;
      }
      paint();

      const moving = state.velocity !== 0 || state.stretch !== 0
        || (!drag.current && state.position !== state.target);
      state.frame = moving ? requestAnimationFrame(tick) : null;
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
    const syncToPointer = () => {
      if (!drag.current) return;
      const position = positionAtPointer(element, drag.current.clientX, count);
      if (position === null) return;
      motion.current.position = position;
      paint();
    };
    const observer = new ResizeObserver(syncToPointer);
    observer.observe(element);
    window.addEventListener('resize', syncToPointer);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncToPointer);
    };
  }, [count, paint]);

  function commit(index: number) {
    buttons.current[index]?.focus({ preventScroll: true });
    const next = segments[index].value;
    if (next !== value) onChange(next);
  }

  function finishDrag(element: HTMLElement, pointerId: number) {
    drag.current = null;
    delete element.dataset.dragging;
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    motion.current.velocity = 0;
    animate();
  }

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current || !track.current) return;
    const position = positionAtPointer(track.current, event.clientX, count);
    if (position === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.dragging = 'true';
    drag.current = { id: event.pointerId, clientX: event.clientX, time: event.timeStamp };
    motion.current.position = position;
    motion.current.velocity = 0;
    buttons.current[selected < 0 ? Math.round(position) : selected]?.focus({ preventScroll: true });
    paint();
  }

  function handlePointerMove(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId || !track.current) return;
    const position = positionAtPointer(track.current, event.clientX, count);
    if (position === null) return;
    const state = motion.current;
    if (position !== state.position) {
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
    if (drag.current?.id !== event.pointerId) return;
    const position = track.current && positionAtPointer(track.current, event.clientX, count);
    if (position !== null) motion.current.position = position;
    finishDrag(event.currentTarget, event.pointerId);
    if (position !== null) commit(Math.round(position));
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
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
    >
      <div ref={track} className="liquid-segmented__track" style={{ '--liquid-count': count } as CSSProperties}>
        <div className="liquid-segmented__tints" aria-hidden="true">
          {segments.map(segment => (
            <span key={segment.value} style={{ '--liquid-tint': segment.color } as CSSProperties} />
          ))}
        </div>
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
    </Container>
  );
}
