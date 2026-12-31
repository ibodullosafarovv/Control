/** Bring an event into view once the Planner has drawn its day. An all-day event is always in view. */
export function revealBlock(blockId: string) {
  const until = performance.now() + 1500;
  const look = () => {
    const block = document.querySelector<HTMLElement>(`[data-page="planner"][data-page-active] [data-glide="${CSS.escape(blockId)}"]`);
    if (!block) {
      if (performance.now() < until) requestAnimationFrame(look);
      return;
    }
    block.scrollIntoView({ block: 'center' });
    block.querySelector('button')?.focus({ preventScroll: true });
  };
  requestAnimationFrame(look);
}
