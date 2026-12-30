/** For motion started by hand. CSS motion follows the same two settings on its own. */
export function motionOff(): boolean {
  return document.documentElement.dataset.reducedMotion === 'true' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
