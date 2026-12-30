const EDGE = 48;
const MAX_STEP = 14;

/** Scroll a list or calendar while something is held near its top or bottom. True when it moved. */
export function edgeScroll(scroller: HTMLElement | null | undefined, x: number, y: number): boolean {
  if (!scroller) return false;
  const box = scroller.getBoundingClientRect();
  if (x < box.left || x > box.right) return false;
  const past = y < box.top + EDGE ? y - box.top - EDGE : y > box.bottom - EDGE ? y - box.bottom + EDGE : 0;
  if (!past) return false;
  const before = scroller.scrollTop;
  scroller.scrollTop += Math.sign(past) * Math.min(MAX_STEP, Math.ceil(Math.abs(past) / 4));
  return scroller.scrollTop !== before;
}
