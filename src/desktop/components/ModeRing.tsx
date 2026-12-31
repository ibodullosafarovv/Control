import type { CSSProperties } from 'react';

const SIZE = 240;
const RADIUS = 94;
/** The C opens to the right, like the logo. */
const [FROM, TO] = [48, 312];

function arc(from: number, to: number): string {
  const point = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)].map(value => SIZE / 2 + RADIUS * value).join(' ');
  return `M${point(from)}A${RADIUS} ${RADIUS} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to)}`;
}

interface ModeRingProps {
  items: { id: string; name: string }[];
  color: string;
  label: string;
  /** The piece that is pointed at, here or in the lists. */
  hot: string | null;
  onHot: (id: string | null) => void;
}

/** A mode as the C: one piece for every website and app on its lists. */
export function ModeRing({ items, color, label, hot, onHot }: ModeRingProps) {
  const count = Math.max(items.length, 1);
  const sweep = TO - FROM - 5;
  const gap = Math.min(4, 60 / count);
  const size = (sweep - gap * (count - 1)) / count;
  const named = items.find(item => item.id === hot);
  return (
    <div className="mode-ring" style={{ '--c': color } as CSSProperties} onPointerLeave={() => onHot(null)}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <path className="mode-ring-body" d={arc(FROM, TO)} />
        {items.map((item, index) => (
          <path key={item.id} d={arc(FROM + 2.5, TO - 2.5)} pathLength={sweep} data-hot={hot === item.id || undefined}
            onPointerEnter={() => onHot(item.id)}
            style={{ strokeDasharray: `${size} ${sweep * 2}`, strokeDashoffset: -(size + gap) * index }} />
        ))}
      </svg>
      <p>{named ? <strong>{named.name}</strong> : <><b>{items.length}</b><span>{label}</span></>}</p>
    </div>
  );
}

/** The C on its own, small, in a mode's colour. */
export function MiniC({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={size} height={size} aria-hidden="true" className="mini-c">
      <path d={arc(FROM, TO)} style={{ stroke: color }} />
    </svg>
  );
}
