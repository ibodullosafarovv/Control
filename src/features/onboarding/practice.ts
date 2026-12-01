export function isCalendarRangeDrag(startY: number, endY: number): boolean {
  return Math.abs(endY - startY) >= 35;
}

export function isTaskDrop(x: number, y: number, target: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'> | null): boolean {
  return !!target && x >= target.left && x <= target.right && y >= target.top && y <= target.bottom;
}

export function isNextSectionSwipe(x: number, verticalDistance: number): boolean {
  return x >= 72 && x > verticalDistance * 1.5;
}
