import type { Span } from './placeTask';

/** The C opens to the right. A day runs clockwise from its lower end to its upper one. */
export const FIRST_ANGLE = 45;
export const SWEEP = 270;
export const BAND = 32;
/** From the edge of the drawing to the middle of the band. The hours are written there. */
export const EDGE = 50;

/** The time a point on the screen stands for. Null when it is not near the C. With `anywhere`, only its direction counts. */
export function ringTime(svg: SVGSVGElement | null, x: number, y: number, hours: Span, anywhere = false): number | null {
  const box = svg?.getBoundingClientRect();
  if (!box?.width) return null;
  const [dx, dy] = [x - box.left - box.width / 2, y - box.top - box.height / 2];
  const radius = box.width / 2 - EDGE;
  const distance = Math.hypot(dx, dy);
  if (!anywhere && (distance < radius - BAND || distance > radius + EDGE)) return null;
  const turned = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
  const along = turned < FIRST_ANGLE ? 0 : Math.min(1, (turned - FIRST_ANGLE) / SWEEP);
  return hours.start + along * (hours.end - hours.start);
}
