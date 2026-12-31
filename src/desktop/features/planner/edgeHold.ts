const FIRST_MS = 550;
const NEXT_MS = 900;
const EDGE = 28;

export type Side = -1 | 0 | 1;

/** Which side edge of the calendar a pointer is held at. */
export function sideAt(box: { left: number; right: number }, x: number): Side {
  if (x < box.left + EDGE) return -1;
  return x > box.right - EDGE ? 1 : 0;
}

/** Something held at a side edge turns the page after a moment, and again while it stays there. */
export function edgeHold(turn: (direction: -1 | 1) => void) {
  let side: Side = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (next: Side) => {
    if (next === side) return;
    clearTimeout(timer);
    side = next;
    if (!next) return;
    const again = () => {
      turn(next);
      timer = setTimeout(again, NEXT_MS);
    };
    timer = setTimeout(again, FIRST_MS);
  };
}
