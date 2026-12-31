import { motionOff } from '../../hooks/motionOff';
import { floatingCopy } from './carry';

export interface Arrival { blockId: string; from?: DOMRect }

const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const TRAVEL_MS = 380;

/**
 * New blocks travel from their rows to their places in the day, one after
 * another. The real blocks are already there, hidden until their copy lands, so
 * the day can be used at once. Returns a function that stops it.
 */
export function flyIn(arrivals: readonly Arrival[], day: HTMLElement): () => void {
  if (motionOff()) return () => {};
  const view = day.getBoundingClientRect();
  const found = arrivals.flatMap(({ blockId, from }) => {
    const block = day.querySelector<HTMLElement | SVGElement>(`[data-block="${CSS.escape(blockId)}"]`);
    return block && from?.height ? [{ block, from, box: block.getBoundingClientRect() }] : [];
  });
  // A long plan does not take longer to arrive.
  const step = Math.min(60, 480 / found.length);
  const running = found.flatMap(({ block, from, box }, index) => {
    const delay = index * step;
    const onRing = block instanceof SVGElement;
    // Blocks out of sight travel to the edge they are behind and fade there.
    const seen = box.top < view.bottom && box.bottom > view.top;
    const top = Math.max(view.top - box.height, Math.min(view.bottom, box.top));
    // A colour taken from the page means something else outside the day.
    const color = getComputedStyle(block).getPropertyValue('--block');
    let copy: HTMLElement;
    if (onRing) {
      copy = document.createElement('div');
      copy.className = 'day-flying-dot';
      copy.style.background = color;
      copy.style.left = `${box.left + box.width / 2 - 9}px`;
      copy.style.top = `${box.top + box.height / 2 - 9}px`;
      copy.setAttribute('aria-hidden', 'true');
      (document.querySelector('.control-shell') ?? document.body).appendChild(copy);
    } else {
      copy = floatingCopy(block, new DOMRect(box.left, top, box.width, box.height), 'day-flying');
      copy.style.setProperty('--block', color);
    }
    const [left, height] = onRing ? [box.left + box.width / 2 - 9, 18] : [box.left, box.height];
    const start = `${from.left - left}px ${from.top + from.height / 2 - (onRing ? box.top + box.height / 2 : top + height / 2)}px`;
    const flight = copy.animate(
      [{ translate: start, opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .7 }, { translate: '0 0', opacity: seen ? 1 : 0 }],
      { duration: TRAVEL_MS, delay, easing: EASE, fill: 'backwards' },
    );
    flight.onfinish = flight.oncancel = () => copy.remove();
    const wait = delay + TRAVEL_MS;
    const total = wait + (onRing ? 220 : 0);
    const land = block.animate(onRing
      ? [{ opacity: 0, scale: .9 }, { opacity: 0, scale: .9, offset: (wait - 60) / total, easing: EASE }, { opacity: 1, scale: 1 }]
      : [{ opacity: 0 }, { opacity: 0 }], { duration: total });
    return [flight, land];
  });
  return () => running.forEach(animation => animation.cancel());
}
