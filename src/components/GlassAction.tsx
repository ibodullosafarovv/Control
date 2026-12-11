import { useEffect, useRef } from 'react';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';

interface GlassActionProps {
  label: string;
  title: string;
  color: string;
  onClick: () => void;
  children: ReactNode;
  reducedMotion?: boolean;
  className?: string;
}

type Transform = { x: number; y: number; sx: number; sy: number };
const resting: Transform = { x: 0, y: 0, sx: 1, sy: 1 };

// Telegram's GlassTouchEffect uses a 4 pt press expansion and a 24 pt
// asymptotic offset; translate its aspect-aware stretch to CSS transforms.
function trackingTransform(dx: number, dy: number, width: number, height: number): Transform {
  const aspect = width / height;
  const x = dx / aspect;
  const length = Math.hypot(x, dy);
  const scale = 1 + 4 / Math.max(width, height);
  if (!length) return { x: 0, y: 0, sx: scale, sy: scale };
  const nx = x / length;
  const ny = dy / length;
  const progress = length / (length + height * 5 * aspect);
  const stretch = 1 + 16 / height * progress * Math.abs(Math.abs(nx) - Math.abs(ny));
  return {
    x: nx * 24 * progress,
    y: ny * 24 * progress,
    sx: scale * (Math.abs(nx) > Math.abs(ny) ? stretch : 1 / stretch),
    sy: scale * (Math.abs(nx) > Math.abs(ny) ? 1 / stretch : stretch),
  };
}

export function GlassAction({ label, title, color, onClick, children, reducedMotion, className }: GlassActionProps) {
  const surface = useRef<HTMLSpanElement>(null);
  const position = useRef<Transform>({ ...resting });
  const frame = useRef<number | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number; width: number; height: number } | null>(null);
  const ignoreClick = useRef(false);

  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  function paint(value: Transform) {
    position.current = value;
    if (surface.current) surface.current.style.transform = `translate(${value.x}px, ${value.y}px) scale(${value.sx}, ${value.sy})`;
  }

  function animateTo(target: Transform, mass: number, stiffness: number, damping: number) {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      frame.current = null;
      paint({ ...target });
      return;
    }
    const start = { ...position.current };
    const started = performance.now();
    const decay = damping / (2 * mass);
    const frequency = Math.sqrt(stiffness / mass - decay * decay);
    const tick = (now: number) => {
      const seconds = (now - started) / 1000;
      const remaining = Math.exp(-decay * seconds) * (Math.cos(frequency * seconds) + decay / frequency * Math.sin(frequency * seconds));
      paint({ x: target.x + (start.x - target.x) * remaining, y: target.y + (start.y - target.y) * remaining, sx: target.sx + (start.sx - target.sx) * remaining, sy: target.sy + (start.sy - target.sy) * remaining });
      if (seconds >= 1.1) { frame.current = null; paint({ ...target }); }
      else frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  function down(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || pointer.current) return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    const rect = event.currentTarget.getBoundingClientRect();
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, width: rect.width, height: rect.height };
    ignoreClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!reducedMotion && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) animateTo(trackingTransform(0, 0, rect.width, rect.height), 1.36, 568, 39.7);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = pointer.current;
    if (!active || active.id !== event.pointerId || reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    paint(trackingTransform(event.clientX - active.x, event.clientY - active.y, active.width, active.height));
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    if (pointer.current?.id !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    ignoreClick.current = event.type !== 'pointerup' || event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    pointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    animateTo(resting, 2, 460, 21.8);
  }

  return <button type="button" className={['control-glass-action', className].filter(Boolean).join(' ')}
    aria-label={label} title={title} style={{ '--action-tint': color } as CSSProperties}
    onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onClick={event => { if (ignoreClick.current && event.detail !== 0) { ignoreClick.current = false; return; } ignoreClick.current = false; onClick(); }}>
    <span ref={surface} className="control-glass-action__surface">{children}</span>
  </button>;
}
