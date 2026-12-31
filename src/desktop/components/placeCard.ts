const GAP = 10;
const EDGE = 12;

/** Beside what was clicked, on whichever side has room; over it at the pointer when neither has. */
export function placeCard(box: { left: number; right: number; top: number; bottom: number } | null, card: { width: number; height: number },
  view: { width: number; height: number; top: number }, pointer?: number) {
  const keep = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  if (!box) return { x: (view.width - card.width) / 2, y: keep((view.height - card.height) / 2, view.top, view.height), side: 'center' as const };
  const y = keep(box.top - 6, view.top, view.height - card.height - EDGE);
  if (box.right + GAP + card.width + EDGE <= view.width) return { x: box.right + GAP, y, side: 'right' as const };
  if (box.left - GAP - card.width >= EDGE) return { x: box.left - GAP - card.width, y, side: 'left' as const };
  return { x: keep(pointer === undefined ? box.right - card.width - GAP : pointer + GAP * 2, EDGE, view.width - card.width - EDGE), y, side: 'over' as const };
}
