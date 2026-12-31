import { tr } from '../language';
import {
  useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type Ref, type SVGProps,
} from 'react';
import { motionOff } from '../hooks/motionOff';
import { blockSpan, freeSpans, type Span } from '../features/planner/placeTask';
import { BAND, EDGE, FIRST_ANGLE, ringTime, SWEEP } from '../features/planner/ringTime';
import { formatTime12h, layoutOverlappingBlocks, minutesToHHMM } from '../services/calendarGrid';
import { withoutCycleLabel } from '../services/taskTiming';
import type { ScheduleBlock } from '../types';
import './DayRing.css';

interface DayRingProps {
  ref: Ref<SVGSVGElement>;
  blocks: ScheduleBlock[];
  /** What a held task or block will become. */
  ghosts: ScheduleBlock[];
  /** A new event, while it is drawn. */
  fresh?: ScheduleBlock;
  heldId?: string;
  hours: Span;
  /** Only on today. */
  now?: number;
  label: string;
  colorOf: (block: ScheduleBlock) => string;
  isDone: (block: ScheduleBlock) => boolean;
  blockProps: (block: ScheduleBlock) => SVGProps<SVGGElement>;
  onGrab: (event: PointerEvent, block: ScheduleBlock) => void;
  onDraw: (event: PointerEvent) => void;
  onPick: (minutes: number) => void;
}

const SMALLEST = 236;
/** For tasks without a mode. The accent of the page is too dark on the C. */
const PLAIN = '#38bdf8';

const clock = (minutes: number) => formatTime12h(minutesToHHMM(minutes));
const angleOf = (minutes: number, hours: Span) => FIRST_ANGLE + SWEEP * (minutes - hours.start) / (hours.end - hours.start);

/** Black or white, whichever reads better on a #rrggbb color. */
function inkOn(color: string): string {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color)?.slice(1).map(part => {
    const value = parseInt(part, 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return !parts || .2126 * parts[0] + .7152 * parts[1] + .0722 * parts[2] > .179 ? '#0c0e14' : '#ffffff';
}

/** Digits roll to their new value. Screen readers get the plain sentence instead. */
function Rolling({ value }: { value: number }) {
  const digits = String(value).split('');
  return digits.map((digit, index) => (
    <span className="day-ring-digit" key={digits.length - index}>
      <span style={{ translate: `0 ${-Number(digit) * 10}%` }}>{'0123456789'.split('').map(item => <i key={item}>{item}</i>)}</span>
    </span>
  ));
}

/** Slides along the C to a new time, except when a hand already brought it there. */
function Piece({ angle: from, held, children, ...rest }: { angle: number; held: boolean; children: ReactNode } & Omit<SVGProps<SVGGElement>, 'ref'>) {
  const ref = useRef<SVGGElement>(null);
  const last = useRef({ from, held });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { from, held };
    if (before.held || before.from === from || motionOff()) return;
    ref.current!.animate([{ rotate: `${before.from - from}deg` }, { rotate: '0deg' }], { duration: 260, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  }, [from, held]);
  return <g ref={ref} {...rest}>{children}</g>;
}

/** A day as the big C. Everything the hours can do works here too. */
export function DayRing({ ref, blocks, ghosts, fresh, heldId, hours, now, label, colorOf, isDone, blockProps, onGrab, onDraw, onPick }: DayRingProps) {
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(300);
  const [shown, setShown] = useState<string>();
  // Drawn at its real size, so the names stay readable at any width.
  useLayoutEffect(() => {
    const measure = () => setSize(Math.max(SMALLEST, Math.round(boxRef.current!.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(boxRef.current!);
    return () => observer.disconnect();
  }, []);

  const middle = size / 2;
  const ring = middle - EDGE;
  const point = (angle: number, radius: number): [number, number] => {
    const radians = angle * Math.PI / 180;
    return [middle + radius * Math.cos(radians), middle + radius * Math.sin(radians)];
  };
  const arc = (from: number, to: number, radius: number): string => {
    const [x1, y1] = point(from, radius);
    const [x2, y2] = point(to, radius);
    return `M${x1} ${y1}A${radius} ${radius} 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${x2} ${y2}`;
  };
  /** A piece of the ring. Its outline, drawn in the same color, rounds the corners. */
  const shapeOf = (from: number, to: number, radius: number, band: number) => {
    const length = (to - from) * Math.PI / 180 * radius;
    const round = Math.max(.5, Math.min(6, length / 2 - 1.5, band / 2 - 1));
    const inset = Math.min((to - from) / 2 - .01, (round + .75) / radius * 180 / Math.PI);
    const [a, b, outer, inner] = [from + inset, to - inset, radius + band / 2 - round, radius - band / 2 + round];
    return { d: `${arc(a, b, outer)}L${point(b, inner).join(' ')}${arc(b, a, inner).replace('M', 'L')}Z`, strokeWidth: round * 2, length };
  };

  const angle = (minutes: number) => angleOf(Math.max(hours.start, Math.min(hours.end, minutes)), hours);
  const lanes = layoutOverlappingBlocks(blocks);
  const open = { start: now === undefined ? hours.start : Math.min(hours.end, Math.max(hours.start, now)), end: hours.end };
  const free = freeSpans(blocks.map(blockSpan), open).reduce((sum, span) => sum + span.end - span.start, 0);
  const focused = ghosts[0] ?? fresh ?? blocks.find(block => block.id === shown);

  const draw = (block: ScheduleBlock, ghost = false) => {
    const { start, end } = blockSpan(block);
    const lane = (!ghost && lanes[block.id]) || { left: 0, width: 1 };
    const band = BAND * lane.width;
    const radius = ring + BAND / 2 - BAND * lane.left - band / 2;
    const from = angle(start);
    const to = Math.max(angle(end), from + 2);
    const shape = shapeOf(from, to, radius, band);
    const own = colorOf(block);
    const color = own.startsWith('var(') ? PLAIN : own;
    const name = withoutCycleLabel(block.modeName) || tr("Planned");
    const room = Math.floor((shape.length - 16) / 6.4);
    const text = band < 16 || (name.length > room && room < 6) ? '' : name.length > room ? `${name.slice(0, room - 1).trimEnd()}…` : name;
    // Text on the lower half runs the other way, so it is never upside down.
    const below = (from + to) / 2 < 180;
    const path = `${id}-${ghost ? 'ghost-' : ''}${block.id}`;
    const inside = <>
      <path className="day-ring-focus" d={shape.d} strokeWidth={shape.strokeWidth + 5} />
      <path className="day-ring-fill" d={shape.d} strokeWidth={shape.strokeWidth} />
      {text && <>
        <path id={path} d={below ? arc(to, from, radius) : arc(from, to, radius)} fill="none" />
        <text dy=".34em" aria-hidden="true"><textPath href={`#${path}`} startOffset="50%">{text}</textPath></text>
      </>}
    </>;
    const style = { '--block': color, '--ink': inkOn(color) } as CSSProperties;
    if (ghost) return <g key={path} className="day-ring-ghost" data-calendar-ghost style={style} aria-hidden="true">{inside}</g>;
    return (
      <Piece
        key={block.id} angle={from} held={heldId === block.id} className="day-ring-block" data-block={block.id} style={style}
        data-past={(now !== undefined && end <= now) || isDone(block) || undefined} data-held={heldId === block.id || undefined}
        role="button" tabIndex={0} aria-label={`${name}, ${clock(start)} – ${clock(end)}`}
        onPointerEnter={() => setShown(block.id)} onPointerLeave={() => setShown(undefined)}
        onFocus={() => setShown(block.id)} onBlur={() => setShown(undefined)}
        onPointerDown={event => onGrab(event, block)} {...blockProps(block)}
      >{inside}</Piece>
    );
  };

  const step = hours.end - hours.start > 16 * 60 ? 240 : 180;
  const ticks: number[] = [];
  for (let minutes = Math.ceil(hours.start / step) * step; minutes <= hours.end; minutes += step) ticks.push(minutes);

  return (
    <div ref={boxRef} className="day-ring">
      <svg ref={ref} viewBox={`0 0 ${size} ${size}`} role="group" aria-label={`${label}, ${clock(hours.start)} – ${clock(hours.end)}`}>
        <defs><linearGradient id={`${id}-body`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--ring-top)" /><stop offset="1" stopColor="var(--ring-bottom)" /></linearGradient></defs>
        <path className="day-ring-body" d={arc(FIRST_ANGLE, FIRST_ANGLE + SWEEP, ring)} stroke={`url(#${id}-body)`} strokeWidth={BAND + 12}
          onPointerDown={onDraw} onClick={event => { const minutes = ringTime(event.currentTarget.ownerSVGElement, event.clientX, event.clientY, hours); if (minutes !== null) onPick(minutes); }} />
        {open.start > hours.start && <path className="day-ring-gone" d={arc(FIRST_ANGLE, angle(open.start), ring)} strokeWidth={BAND} />}
        {ticks.map(minutes => {
          const [x, y] = point(angle(minutes), ring + BAND / 2 + 18);
          return <text key={minutes} className="day-ring-hour" x={x} y={y} dy=".35em" aria-hidden="true">{clock(minutes)}</text>;
        })}
        {blocks.map(block => draw(block))}
        {ghosts.map(block => draw(block, true))}
        {fresh && draw(fresh, true)}
        {now !== undefined && now >= hours.start && now <= hours.end && (() => {
          const [x, y] = point(angle(now), ring - BAND / 2 - 13);
          return <circle className="day-ring-now" cx={x} cy={y} r="4.5" role="img" aria-label={`${tr("Now")}, ${clock(now)}`} />;
        })()}
      </svg>
      <div className="day-ring-middle" style={{ width: (ring - BAND) * 1.72 }}>
        {focused ? <>
          <strong>{withoutCycleLabel(focused.modeName) || tr("Planned")}</strong>
          <span>{formatTime12h(focused.startTime)} – {formatTime12h(focused.endTime)}</span>
        </> : <>
          <b aria-hidden="true"><Rolling value={Math.floor(free / 60)} /><small>{tr("h")}</small><Rolling value={free % 60} /><small>{tr("min")}</small></b>
          <span aria-hidden="true">{now === undefined ? tr("free tomorrow") : tr("still free today")}</span>
          <span className="sr-only">{Math.floor(free / 60)} {tr("h")} {free % 60} {tr("min")} {now === undefined ? tr("free tomorrow") : tr("still free today")}</span>
        </>}
      </div>
    </div>
  );
}
