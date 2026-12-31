/** The numbers behind a swipe. Lengths are pixels, times are milliseconds. */

/** How far a flick carries on after the fingers lift. */
const CARRY_MS = 200;
/** Stiffness of the settling spring. Higher arrives sooner. */
const OMEGA = 0.0135;

/** Pulling past the first or last page gives less and less. */
export function rubber(distance: number): number {
  const reach = Math.abs(distance);
  return Math.sign(distance) * 90 * reach / (reach + 180);
}

/** Whether letting go here turns the page, counting the speed it still has. */
export function turns(offset: number, velocity: number, width: number): boolean {
  const landing = offset + velocity * CARRY_MS;
  return Math.sign(landing) === Math.sign(offset) && Math.abs(landing) > Math.min(320, width * .28);
}

/** A spring that starts with the speed of the hand and never swings past its target. */
export function settle(from: number, target: number, velocity: number) {
  const distance = from - target;
  // Faster than this towards the target would overshoot it and show an empty edge.
  const limit = OMEGA * Math.abs(distance);
  const speed = distance > 0 ? Math.max(velocity, -limit) : Math.min(velocity, limit);
  return (time: number) => {
    const position = target + (distance + (speed + OMEGA * distance) * time) * Math.exp(-OMEGA * time);
    return Math.abs(position - target) < .5 && time > 60 ? target : position;
  };
}
