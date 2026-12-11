import { useEffect, useRef } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import { stepSegmentSpring } from './liquidSegmentedMotion';

interface HeaderActionProps {
  label: string;
  title: string;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  reducedMotion?: boolean;
}

export function HeaderAction({ label, title, onClick, children, className, reducedMotion }: HeaderActionProps) {
  const button = useRef<HTMLButtonElement>(null);
  const frame = useRef<number | null>(null);
  const position = useRef({ x: 0, y: 0, vx: 0, vy: 0 });
  const drag = useRef<{ id: number; x: number; y: number; originX: number; originY: number; time: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  function paint() {
    const { x, y } = position.current;
    if (button.current) button.current.style.transform = x || y ? `translate(${x}px, ${y}px)` : '';
  }

  function settle() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      position.current = { x: 0, y: 0, vx: 0, vy: 0 };
      paint();
      frame.current = null;
      return;
    }
    let time = performance.now();
    const tick = (now: number) => {
      const state = position.current;
      const dt = Math.min((now - time) / 1000, 0.05);
      time = now;
      const x = stepSegmentSpring({ position: state.x, velocity: state.vx }, 0, dt);
      const y = stepSegmentSpring({ position: state.y, velocity: state.vy }, 0, dt);
      position.current = { x: x.position, y: y.position, vx: x.velocity, vy: y.velocity };
      if (Math.hypot(x.position, y.position) < 0.05 && Math.hypot(x.velocity, y.velocity) < 1) {
        position.current = { x: 0, y: 0, vx: 0, vy: 0 };
        frame.current = null;
        paint();
        return;
      }
      paint();
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    suppressClick.current = false;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, originX: position.current.x, originY: position.current.y, time: event.timeStamp, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.x;
    const dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < 5) return;
    active.moved = true;
    if (reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const resistance = (value: number) => 18 * value / (18 + Math.abs(value));
    const x = resistance(dx) + active.originX;
    const y = resistance(dy) + active.originY;
    const dt = Math.max((event.timeStamp - active.time) / 1000, 0.008);
    position.current = { x, y, vx: (x - position.current.x) / dt, vy: (y - position.current.y) / dt };
    active.time = event.timeStamp;
    paint();
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== event.pointerId) return;
    suppressClick.current = event.type === 'pointerup' && drag.current.moved;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    settle();
  }

  return <button ref={button} type="button" className={className} aria-label={label} title={title}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onClick={event => { if (suppressClick.current && event.detail !== 0) { event.preventDefault(); suppressClick.current = false; return; } suppressClick.current = false; onClick(); }}>
    {children}
  </button>;
}
